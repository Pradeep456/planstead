import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import type { PlanInfo, ReviewChange, ReviewPoint } from '../../shared.ts'
import { Problem, type Store } from '../store.ts'
import { offlineTour } from './convert.ts'
import { withRoutes } from './guide.ts'
import { thumbnail } from './thumbnail.ts'
import type { Floor, Home, Position, Rect } from './types.ts'
import { bounds, contains } from './walk.ts'

const decompress = promisify(gunzip)

// Planstead's generated tours already contain the exact walkable geometry.
// Discard the executable viewer, third-party assets and any unrelated fields.
export async function loadHome(store: Store, asset: string, info: PlanInfo): Promise<Home | undefined> {
  if (!info.modelNote || asset.startsWith('heights-')) return
  const path = 'models/' + asset + '/tour.html.gz'
  const bytes = store.storage ? await store.readFile(path) : await readFile(join(store.dir, path))
  const html = await decompress(bytes, { maxOutputLength: 80 * 1024 * 1024 })
  const payload = html.toString().match(/<script id="data" type="application\/json">([\s\S]*?)<\/script>/)
  if (!payload) return
  const { floors, lighting }: Home = JSON.parse(payload[1])
  if (!floors?.length || !floors.every(floor => floor.rooms?.length && floor.routes && floor.slabs)) return
  return { info, floors, lighting }
}

export const operations = [
  'bright', 'warm', 'soft', 'oak', 'stone', 'remove', 'shrink', 'turn', 'window', 'slider', 'glass', 'partition'
] as const

type Operation = typeof operations[number]
export type Suggestion = { kind: Operation; target: number; other: number; position: number }
export type Edit = ReviewChange & { kind: Operation; key: string; index: number }

export function closestRoom(floor: Floor, [x, z]: Position) {
  let distance = Infinity, selected = 0
  floor.rooms.forEach(([, u, v], i) => {
    const delta = Math.hypot(u - x, v - z)
    if (delta < distance) { selected = i; distance = delta }
  })
  return selected
}

export function selectedLocation(home: Home, point?: ReviewPoint) {
  const level = point?.level ?? 0
  const floor = home.floors[level]
  if (!floor || (point && !floor.rooms[point.room])) throw new Problem(400, 'Choose a room in this preview.')
  const pin = point?.pin
  const label = home.floors.length > 1 ? floor.label + ' · ' : ''
  if (!pin) return { floor, level, location: label + (point ? floor.rooms[point.room][0] : 'Whole plan') }
  const [x, z] = pin
  if (!floor.slabs.some(([a, b, u, v]) => contains([a - .5, b - .5, u + .5, v + .5], x, z))) {
    throw new Problem(400, 'Place the pin on this floor.')
  }
  const hit = ([a, b, u, v]: Rect) => contains([a - .12, b - .12, u + .12, v + .12], x, z)
  // A rug can be underneath a furnishing. Prefer the object above it.
  const onItem = ([, a, b, u, v]: Floor['items'][number]) => hit([a, b, u, v])
  let item = floor.items.findIndex(entry => entry[0] !== 'rug' && onItem(entry))
  if (item < 0) item = floor.items.findIndex(onItem)
  const opening = floor.openings.findIndex(([, ...rect]) => hit(rect))
  const object = item >= 0 ? floor.items[item][0] : opening >= 0 ? floor.openings[opening][0]
    : floor.walls.some(hit) ? 'wall' : 'pin'
  const location = label + floor.rooms[closestRoom(floor, pin)][0] + ' · ' + object
  return { floor, level, location, item, opening }
}

function overlaps([x, z, u, v]: Rect, [a, b, c, d]: Rect) {
  return x < c && u > a && z < d && v > b
}

// Extend a proposed divider only as far as the nearest pair of real walls.
// Its thickness, clear passage and endpoints are determined by Planstead.
function divider(floor: Floor, { target, other, position }: Suggestion, pin?: Position): Rect {
  const first = floor.rooms[target - 1], second = floor.rooms[other - 1]
  if (!first || !second || target === other) throw new Problem(422, 'Which two rooms should the divider separate?')
  const vertical = Math.abs(first[1] - second[1]) >= Math.abs(first[2] - second[2])
  const axis = vertical ? 0 : 1, along = vertical ? 1 : 0
  const a = first[axis + 1] as number, b = second[axis + 1] as number
  const middle = ((first[along + 1] as number) + (second[along + 1] as number)) / 2
  const inside = (at: number) => at > Math.min(a, b) + .9 && at < Math.max(a, b) - .9
  if (pin && (!inside(pin[axis]) || Math.abs(pin[along] - middle) > 6)) {
    throw new Problem(422, 'Place the pin in the gap between the two rooms, or clear the pin and try again.')
  }
  const at = pin ? pin[axis] : position ? position * bounds(floor)[axis + 2] / 1000 : (a + b) / 2
  const center = pin ? pin[along] : middle
  let start = -Infinity, end = Infinity
  for (const wall of floor.walls) {
    if (wall[axis] > at - .12 || wall[axis + 2] < at + .12) continue
    if (wall[along + 2] <= center) start = Math.max(start, wall[along + 2])
    if (wall[along] >= center) end = Math.min(end, wall[along])
  }
  const region: Rect = vertical ? [at - .12, start, at + .12, end] : [start, at - .12, end, at + .12]
  const failed = () => new Problem(422, 'I couldn’t fit a clear divider there. Pin the gap between two walls in Plan view, or request a studio correction.')
  if (!inside(at) || end - start < 5 || end - start > 32 ||
      floor.walls.some(wall => overlaps(wall, region)) ||
      floor.openings.some(([, ...rect]) => overlaps(rect, region)) ||
      (floor.stairs && overlaps(floor.stairs, region))) throw failed()
  for (let p = start; p < end; p += .25) {
    const onFloor = floor.slabs.some(slab => vertical ? contains(slab, at, p) : contains(slab, p, at))
    if (!onFloor) throw failed()
  }
  return region
}

const descriptions = {
  bright: 'Bright daylight throughout', warm: 'Warm lighting throughout', soft: 'Soft lighting throughout',
  oak: 'Oak flooring', stone: 'Light stone flooring',
  remove: 'Remove', shrink: 'Reduce by 20%', turn: 'Rotate 180°',
  window: 'Change to a window', slider: 'Change to full-height sliding glass',
  glass: 'Sliding glass divider', partition: 'Solid divider'
}

export function dividerKey(level: number, target: number, other: number) {
  return [level, 'divider', Math.min(target, other), Math.max(target, other)].join(':')
}

export function propose(home: Home, point: ReviewPoint | undefined, suggestion: Suggestion): Edit {
  const { floor, level, item, opening } = selectedLocation(home, point)
  const { kind, target, other } = suggestion
  const label = descriptions[kind]
  const scope = home.floors.length > 1 ? floor.label + ' · ' : ''
  const edit = { level, kind, index: target - 1, label }
  if (kind === 'bright' || kind === 'warm' || kind === 'soft') return { ...edit, key: 'lighting' }
  if (kind === 'oak' || kind === 'stone') return { ...edit, key: 'finish:' + level, label: scope + label }
  if (kind === 'glass' || kind === 'partition') {
    const region = divider(floor, suggestion, point?.pin)
    const rooms = floor.rooms[target - 1][0] + ' and ' + floor.rooms[other - 1][0]
    return { ...edit, room: target - 1, region, key: dividerKey(level, target, other),
      label: scope + label + ' between ' + rooms + ' with a 3½ ft center passage' }
  }
  const glazing = kind === 'window' || kind === 'slider'
  const pinned = glazing ? opening : item
  const index = target ? target - 1 : pinned ?? -1
  const selected = (glazing ? floor.openings : floor.items)[index]
  if (!selected || (pinned !== undefined && index !== pinned)) {
    throw new Problem(422, 'Pin the exact ' + (glazing ? 'opening' : 'furnishing') + ' to change.')
  }
  const [name, x, z, u, v] = selected
  if (glazing && !['window', 'slider'].includes(name)) throw new Problem(422, 'Pin a window or sliding glass panel.')
  if (name === kind) throw new Problem(422, 'That opening already has this style.')
  const room = closestRoom(floor, [(x + u) / 2, (z + v) / 2])
  return { ...edit, room, region: [x, z, u, v], index, key: [level, glazing ? 'opening' : 'item', index].join(':'),
    label: scope + floor.rooms[room][0] + ' · ' + label + ' (' + name + ' ' + (index + 1) + ')' }
}

function addDivider(floor: Floor, region: Rect, glass: boolean) {
  const obstacles = [...floor.walls, ...floor.openings.map(([, ...rect]) => rect),
    ...floor.items.map(([, x, z, u, v]): Rect => [x, z, u, v])]
  if (obstacles.some(rect => overlaps(region, rect))) {
    throw new Problem(422, 'The divider crosses another object. Adjust the pin or remove the obstruction first.')
  }
  const [x, z, u, v] = region
  const vertical = u - x < v - z
  const mid = vertical ? (z + v) / 2 : (x + u) / 2
  const band = (a: number, b: number): Rect => vertical ? [x, a, u, b] : [a, z, b, v]
  for (const side of [band(vertical ? z : x, mid - 1.75), band(mid + 1.75, vertical ? v : u)]) {
    if (glass) floor.openings.push(['slider', ...side])
    else floor.walls.push(side)
  }
  floor.openings.push(['door', ...band(mid - 1.75, mid + 1.75)])
}

export function applyEdits(home: Home, edits: Edit[]): Home {
  const revised = structuredClone(home)
  // Resolve all original indices before removing any furniture.
  for (const { level, index, kind } of edits) {
    const floor = revised.floors[level]
    if (kind === 'bright' || kind === 'soft' || kind === 'warm') revised.lighting = kind
    if (kind === 'stone' || kind === 'oak') floor.finish = kind
    if (kind === 'window' || kind === 'slider') floor.openings[index][0] = kind
    if (kind === 'turn') floor.items[index][5] = ((floor.items[index][5] || 0) + 2) % 4
    if (kind === 'shrink') {
      const [name, x, z, u, v, turn] = floor.items[index]
      const dx = (u - x) * .1, dz = (v - z) * .1
      floor.items[index] = [name, x + dx, z + dz, u - dx, v - dz, turn]
    }
  }
  revised.floors.forEach((floor, level) => {
    const removed = new Set(edits.filter(e => e.level === level && e.kind === 'remove').map(e => e.index))
    floor.items = floor.items.filter((_, i) => !removed.has(i))
  })
  for (const { level, kind, region } of edits) {
    if (kind === 'glass' || kind === 'partition') addDivider(revised.floors[level], region!, kind === 'glass')
  }
  try {
    revised.floors = revised.floors.map(withRoutes)
  } catch {
    throw new Problem(422, 'These changes block a room or walking route. Move the pin or remove a change and retry.')
  }
  return revised
}

export async function rebuild(home: Home, edits: Edit[]) {
  const revised = applyEdits(home, edits)
  const [plan, doll] = await Promise.all([thumbnail(revised.floors, false), thumbnail(revised.floors, true)])
  const compressed = await offlineTour(revised, plan)
  return { revised, files: { plan, doll, compressed } }
}
