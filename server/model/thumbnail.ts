import sharp from 'sharp'
import type { Floor, Rect } from './types.ts'
import { bounds } from './walk.ts'

// Both builder thumbnails come from the actual model. Never copy a full
// brochure page, nearby drawings, labels or private notes into tour assets.
export function thumbnail(floors: Floor[], cutaway: boolean) {
  const height = floors.length > 1 ? 1016 : 960
  const panels = floors.map((floor, index) => {
    const left = 960 * index
    const drawing = floorDrawing(floor, cutaway, left)
    if (floors.length === 1) return drawing
    return drawing + `<text x="${left + 480}" y="994" fill="#37443d" text-anchor="middle" font-size="32">Floor ${index + 1}</text>`
  })
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${960 * floors.length}" height="${height}">${panels.join('')}</svg>`
  return sharp(Buffer.from(svg)).flatten({ background: '#f9f8f4' }).webp({ quality: 92 }).toBuffer()
}

function floorDrawing(floor: Floor, cutaway: boolean, left: number) {
  const [, , width, depth] = bounds(floor)
  const rise = cutaway ? 3.2 : 0
  const project = (x: number, y: number, z: number) =>
    cutaway ? [x - y * .48, (x * .48 + y) * .72 - z] : [x, y]
  const minX = project(0, depth, 0)[0]
  const maxY = project(width, depth, 0)[1]
  const parts: string[] = []
  function polygon(fill: string, ...points: number[][]) {
    parts.push('<polygon fill="' + fill + '" points="' + points.join(' ') + '"/>')
  }
  function panel([x, y, u, v]: Rect, color: string, h = 0) {
    const a = project(x, y, h), b = project(u, y, h), c = project(u, v, h), d = project(x, v, h)
    if (h) {
      polygon('#b7ab96', b, project(u, y, 0), project(u, v, 0), c)
      polygon('#d4c9b6', d, project(x, v, 0), project(u, v, 0), c)
    }
    polygon(color, a, b, c, d)
  }
  const finish = floor.finish === 'stone' ? '#eeeae4' : floor.finish === 'oak' ? '#d9b283' : '#ebdfcd'
  for (const slab of floor.slabs) panel(slab, finish)
  for (const [kind, ...rect] of floor.openings) {
    if (kind === 'slider') panel(rect, '#629b9e', rise * .9)
    else if (kind !== 'door') panel(rect, kind === 'window' ? '#80aaa9' : '#92704b')
  }
  for (const [kind, x, y, u, v] of floor.items) {
    panel([x, y, u, v], kind === 'bed' ? '#fffdfa' : '#a8957f', rise / 2)
  }
  const order = (r: Rect) => r[3] + r[2] * .48
  for (const wall of floor.walls.toSorted((a, b) => order(a) - order(b))) panel(wall, '#37443d', rise)
  const view = [minX - 2, -rise - 2, width - minX + 4, maxY + rise + 4]
  return `<svg x="${left}" width="960" height="960" viewBox="${view.join(' ')}">${parts.join('')}</svg>`
}
