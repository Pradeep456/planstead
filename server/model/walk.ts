import type { Floor, Rect } from './types.ts'

export function contains([x0, y0, x1, y1]: Rect, x: number, y: number) {
  return x >= x0 && x <= x1 && y >= y0 && y <= y1
}

export function walkTest(floor: Floor, furnished: boolean) {
  const blockers = [...floor.walls]
  if (floor.stairs) blockers.push(floor.stairs)
  for (const [kind, ...bounds] of floor.openings) {
    if (kind !== 'door') blockers.push(bounds)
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
