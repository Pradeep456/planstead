import type { Floor, Opening, Rect } from './types.ts'

export function contains([x0, y0, x1, y1]: Rect, x: number, y: number) {
  return x >= x0 && x <= x1 && y >= y0 && y <= y1
}

// Include the outer face of the walls and door trim, but not the approach.
export function canPin(floor: Floor, x: number, z: number) {
  return floor.slabs.some(([a, b, u, v]) => contains([a - .5, b - .5, u + .5, v + .5], x, z))
}

export function walkTest(floor: Floor, furnished: boolean, openEntry?: Opening) {
  const blockers = [...floor.walls]
  if (floor.stairs) blockers.push(floor.stairs)
  for (const opening of floor.openings) {
    const [kind, ...bounds] = opening
    if (kind !== 'door' && !(kind === 'entry' && opening === openEntry)) blockers.push(bounds)
  }
  if (furnished) {
    for (const [name, x, y, u, v] of floor.items) {
      if (name !== 'rug') blockers.push([x, y, u, v])
    }
  }
  // Allow for an 18 inch shoulder width, even when moving diagonally.
  return (x: number, y: number) => {
    if (!floor.slabs.some(rect => contains(rect, x, y))) return false
    for (const [x0, y0, x1, y1] of blockers) {
      const dx = Math.max(0, x0 - x, x - x1)
      const dy = Math.max(0, y0 - y, y - y1)
      if (dx * dx + dy * dy < 0.75 ** 2) return false
    }
    return true
  }
}

export function bounds(floor: Floor): Rect {
  return [0, 0, Math.max(...floor.slabs.map(s => s[2])), Math.max(...floor.slabs.map(s => s[3]))]
}
