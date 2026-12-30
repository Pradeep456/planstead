import { lookup } from 'node:dns/promises'
import { get } from 'node:https'
import { parse } from 'parse5'
import type { DefaultTreeAdapterMap } from 'parse5'
import ipaddr from 'ipaddr.js'
import { maxPdfBytes, type Listing } from '../shared.ts'
import { drawingUrls, elements, listings, pulteCommunity } from './catalog.ts'
import { Problem } from './store.ts'

export function checkPdf(bytes: Buffer) {
  if (!Buffer.isBuffer(bytes) || bytes.length > maxPdfBytes ||
      !bytes.subarray(0, 8).toString('ascii').startsWith('%PDF-') ||
      !bytes.subarray(-4096).includes('%%EOF')) {
    throw new Problem(400, 'Choose a complete PDF up to 40 MB.')
  }
}

export function projectUrl(value: string, base?: URL): URL {
  let url: URL
  try { url = new URL(value, base) }
  catch { throw new Problem(400, 'Enter the full project URL, starting with https://.') }
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !url.hostname.includes('.') || url.href.length > 2000 || ipaddr.isValid(url.hostname)) {
    throw new Problem(400, 'Use a public HTTPS project page or PDF.')
  }
  url.hash = ''
  return url
}

export function discoverLinks(html: string | DefaultTreeAdapterMap['document'], url: URL) {
  const results = new Set<string>()
  for (const node of elements(typeof html === 'string' ? parse(html) : html)) {
    if (results.size === 20) break
    if (!['a','object','iframe','embed'].includes(node.tagName)) continue
    const target = node.attrs.find(a => ['href','data','src'].includes(a.name))
    if (!target) continue
    try {
      const link = projectUrl(target.value, url)
      if (/\.pdf$/i.test(link.pathname)) results.add(link.href)
    } catch {
      // Invalid or non-web links are unrelated to the plan submission.
    }
  }
  return [...results]
}

type Page = { redirect: string } | { bytes: Buffer; pdf: boolean }
type Resource = 'project' | 'design' | 'drawing'
export type ImportedDesign = { listing: Listing; sheets: Buffer[] }

export function publicAddress(address: string) {
  const ip = ipaddr.process(address)
  return ip.range() === 'unicast'
}

async function readPage(url: URL, signal: AbortSignal, kind: Resource = 'project') {
  const addresses = await lookup(url.hostname, { all: true })
  if (!addresses.length || addresses.some(entry => !publicAddress(entry.address))) {
    throw new Problem(400, 'Only publicly accessible project pages are supported.')
  }
  const pinned = addresses.find(entry => entry.family === 4) || addresses[0]
  return new Promise<Page>((resolve, reject) => {
    // Connect to the exact address validated above, preserving TLS verification of the host.
    get(url, {
      agent: false,
      signal,
      family: pinned.family,
      lookup: (_host, _options, callback) => callback(null, pinned.address, pinned.family),
      headers: {
        'User-Agent': 'Planstead/1.0 (builder-submitted project page)',
        Accept: kind === 'drawing' ? 'image/jpeg' : 'text/html, application/pdf',
        'Accept-Encoding': 'identity'
      }
    }, response => {
      const status = response.statusCode || 0
      if (status >= 300 && status < 400 && response.headers.location) {
        response.destroy()
        return resolve({ redirect: response.headers.location })
      }
      const type = response.headers['content-type']?.split(';')[0].trim()
      const pdf = type === 'application/pdf'
      const allowed = kind === 'drawing' ? type === 'image/jpeg' : type === 'text/html' || (kind === 'project' && pdf)
      if (status !== 200 || !allowed) {
        response.destroy()
        return reject(new Problem(422, 'Could not open a project page or PDF here. Upload the PDF directly.'))
      }
      const parts: Buffer[] = []
      const largeHtml = kind === 'design' || pulteCommunity(url)
      const limit = pdf ? maxPdfBytes : largeHtml ? 8_000_000 : 2_000_000
      let size = 0
      response.on('error', reject)
      response.on('data', (part: Buffer) => {
        size += part.length
        if (size > limit) {
          reject(new Problem(413, 'This page is too large. Upload a PDF up to 40 MB.'))
          response.destroy()
          return
        }
        parts.push(part)
      })
      response.on('end', () => resolve({ bytes: Buffer.concat(parts), pdf }))
    }).on('error', reject)
  })
}

async function readDesign(listing: Listing, signal: AbortSignal): Promise<ImportedDesign> {
  try {
    const detail = await readPage(projectUrl(listing.url), signal, 'design')
    if ('bytes' in detail) {
      const urls = drawingUrls(parse(detail.bytes.toString()))
      const sheets = await Promise.all(urls.map(async url => {
        const sheet = await readPage(url, signal, 'drawing')
        if (!('bytes' in sheet) || sheet.bytes.readUInt16BE(0) !== 0xffd8 ||
            sheet.bytes.readUInt16BE(sheet.bytes.length - 2) !== 0xffd9) throw new Error('Incomplete drawing')
        return sheet.bytes
      }))
      return { listing, sheets }
    }
  } catch {
    // The card and its source URL are still useful if a drawing is temporarily unavailable.
  }
  return { listing, sheets: [] }
}

export async function readDrawings(cards: Listing[]) {
  const designs: ImportedDesign[] = []
  const signal = AbortSignal.timeout(30_000)
  for (let i = 0; i < cards.length; i += 2) {
    const pair = cards.slice(i, i + 2)
    designs.push(...await Promise.all(pair.map(card => readDesign(card, signal))))
  }
  return designs
}

export async function importProject(input: string) {
  let url = projectUrl(input)
  const signal = AbortSignal.timeout(pulteCommunity(url) ? 20_000 : 12_000)
  try {
    for (let step = 0; step <= 3; step++) {
      const page = await readPage(url, signal)
      if ('redirect' in page) {
        url = projectUrl(page.redirect, url)
        continue
      }
      if (page.pdf) {
        checkPdf(page.bytes)
        return { file: page.bytes, links: [], title: url.pathname.split('/').pop() || 'Brochure.pdf' }
      }
      const document = parse(page.bytes.toString())
      const cards = listings(document, url)
      if (cards.length) {
        url.search = ''
        url.pathname = url.pathname.replace(/\/$/, '')
      }
      return {
        file: null, links: discoverLinks(document, url), title: url.href,
        designs: await readDrawings(cards)
      }
    }
  } catch (error) {
    if (error instanceof Problem) throw error
  }
  throw new Problem(422, 'We could not reach that project. Check the URL or upload the PDF directly.')
}
