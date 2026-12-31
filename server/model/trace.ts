import sharp from 'sharp'
import type { Calibration, Floor, Rect } from './types.ts'

// Four solid pixels distinguish the heavy wall strokes on these plan sheets
// from fixture outlines, dimension text, door arcs and dashed alternatives.
export function wallRuns(gray: Uint8Array, width: number, height: number, minimumSpan?: number) {
  const mask = new Uint8Array(gray.length)
  for (let y = 0; y <= height - 4; y++) {
    let run = 0
    for (let x = 0; x < width; x++) {
      const p = y * width + x
      if (gray[p] > 139 || gray[p + width] > 139 || gray[p + 2 * width] > 139 || gray[p + 3 * width] > 139) {
        run = 0
        continue
      }
      if (++run < 4) continue
      for (let i = p; i <= p + 3 * width; i += width) mask.fill(1, i - 3, i + 1)
    }
  }

  // Coalesce adjacent scanlines. A one-pixel tolerance absorbs JPEG ringing
  // without bridging doors, which are gaps of several dozen pixels.
  const walls: Rect[] = []
  let prior: Rect[] = []
  for (let y = 0; y < height; y++) {
    const spans: Rect[] = []
    const offset = y * width
    for (let x = 0; x < width; x++) {
      if (!mask[offset + x]) continue
      const start = x
      while (x < width && mask[offset + x]) x++
      const active = prior.find(([left, , right]) => Math.abs(left - start) <= 1 && Math.abs(right - x) <= 1)
      if (active) {
        active[3] = y + 1
        spans.push(active)
      } else {
        const wall: Rect = [start, y, x, y + 1]
        spans.push(wall)
        walls.push(wall)
      }
    }
    prior = spans
  }
  if (minimumSpan) return walls.filter(([x, y, u, v]) => Math.max(u - x, v - y) >= minimumSpan)
  return walls.filter(([x, y, u, v]) => (u - x) * (v - y) >= 20 &&
    // Drop isolated dots such as the door pivot in the pantry.
    (Math.max(u - x, v - y) > 6 || walls.some(([a, b, c, d]) =>
      (b === v || d === y) && a < u && c > x)))
}

export async function trace(sheet: Buffer, calibration: Calibration): Promise<Floor> {
  const { data, info } = await sharp(sheet, { limitInputPixels: 2_000_000 })
    .greyscale().raw().toBuffer({ resolveWithObject: true })
  const walls = wallRuns(data, info.width, info.height)
  const { pixelsPerFoot, slabs, label, height, garage, tile, stairs, rooms, items, openings } = calibration
  const [left, back] = slabs[0]
  const x = (v: number) => (v - left) / pixelsPerFoot
  const y = (v: number) => (v - back) / pixelsPerFoot
  const rect = ([a, b, c, d]: Rect): Rect => [x(a), y(b), x(c), y(d)]
  return {
    label, height, stairs: rect(stairs), garage: garage && rect(garage),
    // The dark line between the two flights is the stair rail.
    walls: walls.filter(([a, b, c, d]) =>
      a < stairs[0] || b < stairs[1] || c > stairs[2] || d > stairs[3]).map(rect),
    slabs: slabs.map(rect), tile: tile.map(rect),
    rooms: rooms.map(([name, ...bounds]) => [name, ...rect(bounds)]),
    pictures: calibration.pictures.map(([print, a, b, width, turn]) => [print, x(a), y(b), width / pixelsPerFoot, turn]),
    items: items.map(([name, a, b, c, d, turn = 0]) => [name, ...rect([a, b, c, d]), turn]),
    openings: openings.map(([kind, ...bounds]) => [kind, ...rect(bounds)])
  }
}
