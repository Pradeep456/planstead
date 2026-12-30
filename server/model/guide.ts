import { bounds, walkTest } from './walk.ts'
import type { Floor, Position, TourFloor } from './types.ts'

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
    if (previous[last] === -1) throw new Error('A room in the model is unreachable.')
    const reverse = [end]
    for (let i = last; i !== first; i = previous[i]) reverse.push(coords(i))
    const path = [start]
    for (let i = reverse.length - 1; i >= 0; i--) {
      while (i > 0 && clear(path[path.length - 1], reverse[i - 1])) i--
      if (!clear(path[path.length - 1], reverse[i])) throw new Error('Blocked path in model.')
      path.push(reverse[i])
    }
    return path
  }

  const stops = floor.rooms.map(([, x, z]): Position => [x, z])
  if (stops.some(p => !open(...p) || !cells[index(p)])) throw new Error('Blocked camera in model.')
  const routes = stops.slice(1).map((end, i) => connect(stops[i], end))
  return { ...floor, routes }
}
