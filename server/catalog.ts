import type { DefaultTreeAdapterMap } from 'parse5'
import type { Listing } from '../shared.ts'

type Node = DefaultTreeAdapterMap['node']
type Element = DefaultTreeAdapterMap['element']

function attr(node: Element, key: string) {
  return node.attrs.find(item => item.name === key)?.value || ''
}

// Use the plan cards only. Quick move-in listings repeat the same designs by lot.
export function* elements(root: Node): Generator<Element> {
  const pending = [root]
  while (pending.length) {
    const node = pending.pop()!
    if ('attrs' in node) yield node
    if ('childNodes' in node) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) pending.push(node.childNodes[i])
    }
  }
}

function hasClass(node: Element, name: string) {
  return attr(node, 'class').split(/\s+/).includes(name)
}

function label(node: Element) {
  return node.childNodes.map(child => 'value' in child ? child.value : '').join('').trim()
}

export function pulteCommunity(url: URL) {
  return url.origin === 'https://www.pulte.com' && /^\/homes\/(?:[\w-]+\/){3}[\w-]+-\d+\/?$/i.test(url.pathname)
}

export function listings(document: Node, community: URL): Listing[] {
  if (!pulteCommunity(community)) return []
  const parent = community.pathname.replace(/\/?$/, '/')
  const results = new Map<string, Listing>()
  for (const card of elements(document)) {
    if (!hasClass(card, 'PlanGridCard__content')) continue
    const nodes = [...elements(card)]
    const heading = nodes.find(n => hasClass(n, 'PlanGridCard__plan-name'))
    const anchor = heading && [...elements(heading)].find(n => n.tagName === 'a')
    if (!anchor) continue
    const name = label(anchor)
    const target = URL.parse(attr(anchor, 'href'), community)
    if (!name || name.length > 90 || !target || target.origin !== community.origin ||
        target.username || target.password || !target.pathname.startsWith(parent) ||
        !/^[\w-]+-\d+\/?$/.test(target.pathname.slice(parent.length))) continue
    const url = target.origin + target.pathname.replace(/\/$/, '')
    const specs = new Map<string, string>()
    for (const spec of nodes.filter(n => hasClass(n, 'PlanGridCard__specs'))) {
      const fields = [...elements(spec)]
      const key = fields.find(n => hasClass(n, 'GridCard__spec-name') || hasClass(n, 'PlanGridCard__spec-name'))
      const value = fields.find(n => hasClass(n, 'PlanGridCard__spec-value'))
      if (key && value && /^[\d.,+\s–-]{1,24}$/.test(label(value))) {
        specs.set(label(key).toLowerCase().replace(/[\s.]/g, ''), label(value))
      }
    }
    const area = specs.get('sqft')
    const beds = specs.get('beds')
    const baths = specs.get('baths')
    if (area && beds && baths) {
      results.set(url, { name, url, area, beds, baths, garage: specs.get('cargarage') || '' })
    }
    if (results.size === 6) break
  }
  return [...results.values()]
}

// Only the base configuration's first two sheets. Never follow arbitrary embeds or
// marketing images from the website, or execute scripts supplied by a project.
export function drawingUrls(document: Node): URL[] {
  for (const group of elements(document)) {
    if (!hasClass(group, 'bed-bath-container') || attr(group, 'data-index') !== '0') continue
    const images = new Map<string, URL>()
    for (const node of elements(group)) {
      if (node.tagName !== 'img') continue
      const label = attr(node, 'alt')
      const src = attr(node, 'data-name')
      if (/^https:\/\/pultegroup\.cdn\.picturepark\.com\/v\/[\w-]{1,80}\/?$/.test(src)) {
        images.set(label, new URL(src))
      }
    }
    const first = images.get('First Floor')
    const second = images.get('Second Floor')
    if (first && second) return [first, second]
  }
  return []
}
