import { bounds, contains, walkTest } from './walk.ts'
import type { Entrance, Floor, Position, TourFloor } from './types.ts'

// Use the local slab edge, not the center of the house. The front door can
// face any direction or sit in a recess between two projecting rooms.
function approach(floor: Floor, first: Position, connect: (a: Position, b: Position) => Position[] | undefined): Entrance | undefined {
  const entries = floor.openings.filter(o => o[0] === 'entry')
  if (entries.length !== 1) return
  const entry = entries[0]
  const [, x, z, u, v] = entry
  const width = Math.max(u - x, v - z)
  const depth = Math.min(u - x, v - z)
  if (width < 2 || width > 8 || depth >= width) return
  const center: Position = [(x + u) / 2, (z + v) / 2]
  const axis = u - x < v - z ? 0 : 1
  function offset(distance: number): Position {
    return axis === 0 ? [center[0] + distance, center[1]] : [center[0], center[1] + distance]
  }
  const inside = (distance: number) => floor.slabs.some(rect => contains(rect, ...offset(distance)))
  const probe = depth / 2 + .5
  const sign = inside(probe) ? 1 : -1
  if (!inside(sign * probe) || inside(-sign * probe)) return
  const inward: Position = axis === 0 ? [sign, 0] : [0, sign]

  // Only the doorway crossing may pass the open door. Free walking and all
  // subsequent routes stay inside the furnished shell with the door shut.
  const crossing = walkTest(floor, true, entry)
  const closed = walkTest(floor, true)
  const distance = Math.min(3.75, Math.max(1.5, (first[axis] - center[axis]) * sign))
  const landings: Position[] = []
  for (let step = 0; step <= distance; step += .0625) {
    const point = offset(sign * step)
    if (!crossing(...point)) break
    if (step >= 1.25 && closed(...point)) landings.push(point)
  }
  // A clear point can round to a blocked cell on the coarser route grid.
  for (const landing of landings.reverse()) {
    const route = connect(landing, first)
    if (route) return { opening: floor.openings.indexOf(entry), inward, path: [center, ...route] }
  }
}

// Compute a clearance-checked route between successive room cameras. Both
// furnished and empty tours use the furnished route so switching is safe.
export function withRoutes(floor: Floor): TourFloor {
  const open = walkTest(floor, true)
  const [, , w, d] = bounds(floor)
  const scale = 4
  const width = Math.ceil(w * scale) + 1
  const size = width * (Math.ceil(d * scale) + 1)
  const coords = (index: number): Position => [(index % width) / scale, Math.floor(index / width) / scale]
  const index = ([x, z]: Position) => Math.round(z * scale) * width + Math.round(x * scale)
  const cells = Uint8Array.from({ length: size }, (_, i) => Number(open(...coords(i))))

  function clear([x, z]: Position, [u, v]: Position) {
    const steps = Math.ceil(Math.hypot(u - x, v - z) * 16)
    for (let i = 1; i < steps; i++) {
      if (!open(x + (u - x) * i / steps, z + (v - z) * i / steps)) return false
    }
    return true
  }

  function connect(start: Position, end: Position) {
    const first = index(start), last = index(end)
    if (!cells[first] || !cells[last]) return
    const previous = new Int32Array(size).fill(-1)
    const queue = [first]
    previous[first] = first
    for (let q = 0; q < queue.length && previous[last] === -1; q++) {
      const p = queue[q]
      for (const next of [p - 1, p + 1, p - width, p + width]) {
        if (cells[next] && previous[next] === -1) {
          previous[next] = p
          queue.push(next)
        }
      }
    }
    if (previous[last] === -1) return
    const reverse = [end]
    for (let i = last; i !== first; i = previous[i]) reverse.push(coords(i))
    const path = [start]
    for (let i = reverse.length - 1; i >= 0; i--) {
      while (i > 0 && clear(path[path.length - 1], reverse[i - 1])) i--
      if (!clear(path[path.length - 1], reverse[i])) return
      path.push(reverse[i])
    }
    return path
  }

  const stops = floor.rooms.map(([, x, z]): Position => [x, z])
  if (stops.some(p => !open(...p) || !cells[index(p)])) throw new Error('Blocked camera in model.')
  const routes = stops.slice(1).map((end, i) => {
    const route = connect(stops[i], end)
    if (!route) throw new Error('A room in the model is unreachable.')
    return route
  })
  const tour: TourFloor = { ...floor, routes }
  const entrance = approach(floor, stops[0], connect)
  if (entrance) tour.entrance = entrance
  else delete tour.entrance
  return tour
}
