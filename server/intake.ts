import { lookup } from 'node:dns/promises'
import { get } from 'node:https'
import { parse } from 'parse5'
import type { DefaultTreeAdapterMap } from 'parse5'
import ipaddr from 'ipaddr.js'
import { maxPdfBytes } from '../shared.ts'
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

export function discoverLinks(html: string, url: URL) {
  const results = new Set<string>()
  const pending: DefaultTreeAdapterMap['node'][] = [parse(html)]
  while (pending.length && results.size < 20) {
    const node = pending.pop()!
    if ('childNodes' in node) pending.push(...node.childNodes)
    if (!('attrs' in node) || !['a','object','iframe','embed'].includes(node.tagName)) continue
    const target = node.attrs.find(a => ['href','data','src'].includes(a.name))
    if (!target) continue
    try {
      const link = projectUrl(target.value, url)
      if (/\.pdf$/i.test(link.pathname)) results.add(link.href)
    } catch {
      // Invalid or non-web links are unrelated to the plan submission.
    }
  }
  return [...results].reverse()
}

type Page = { redirect: string } | { bytes: Buffer; pdf: boolean }

export function publicAddress(address: string) {
  const ip = ipaddr.process(address)
  return ip.range() === 'unicast'
}

async function readPage(url: URL, signal: AbortSignal) {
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
        Accept: 'text/html, application/pdf',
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
      if (status !== 200 || (!pdf && type !== 'text/html')) {
        response.destroy()
        return reject(new Problem(422, 'Could not open a project page or PDF here. Upload the PDF directly.'))
      }
      const parts: Buffer[] = []
      let size = 0
      response.on('error', reject)
      response.on('data', (part: Buffer) => {
        size += part.length
        if (size > (pdf ? maxPdfBytes : 2000000)) {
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

export async function importProject(input: string) {
  const signal = AbortSignal.timeout(12000)
  let url = projectUrl(input)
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
      return { file: null, links: discoverLinks(page.bytes.toString(), url), title: url.href }
    }
  } catch (error) {
    if (error instanceof Problem) throw error
  }
  throw new Problem(422, 'We could not reach that project. Check the URL or upload the PDF directly.')
}
