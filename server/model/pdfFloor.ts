import sharp from 'sharp'
import type { Drawing } from '../../shared.ts'
import { Problem } from '../store.ts'
import { withRoutes } from './guide.ts'
import { dimensionsInFeet } from './dimensions.ts'
import type { Sheet } from './pdfSheet.ts'
import { wallRuns } from './trace.ts'
import type { Floor, Item, Opening, Position, Rect, View } from './types.ts'
import { walkTest } from './walk.ts'

const unreadable = () => new Problem(422,
  'Could not trace a walkable layout. Check the drawing and scale, or upload a clearer single-layout PDF.')

// Use the estimated width for raster resolution only. Measure across the
// ink on either side of each room label and look for agreement between
// independent spans. An open-plan room can extend far past its listed size.
function drawingScale(walls: Rect[], bounds: Rect, drawing: Drawing, markers: Map<number, Position>, estimate: number) {
  const scales: number[] = []
  for (const [index, point] of markers) {
    const dimensions = dimensionsInFeet(drawing.rooms[index]?.value || '')
    if (!dimensions) continue
    for (const axis of [0, 1]) {
      const across = 1 - axis
      let low = bounds[axis], high = bounds[axis + 2]
      for (const wall of walls) {
        if (point[across] < wall[across] || point[across] > wall[across + 2]) continue
        if (wall[axis + 2] <= point[axis]) low = Math.max(low, wall[axis + 2])
        if (wall[axis] >= point[axis]) high = Math.min(high, wall[axis])
      }
      const candidates = dimensions[axis].filter(length => length >= 3)
      const values = candidates.map(length => (high - low) / length)
      const closest = values.sort((a, b) => Math.abs(a - estimate) - Math.abs(b - estimate))[0]
      if (Math.abs(closest / estimate - 1) < .3) scales.push(closest)
    }
  }
  const groups = scales.map(scale => scales.filter(s => Math.abs(s / scale - 1) < .08))
  const consistent = groups.sort((a, b) => b.length - a.length)[0]
  if (!consistent || consistent.length < 2) {
    throw new Problem(422, 'Check at least two room dimensions against the PDF. Include units such as ft or m, then retry.')
  }
  return consistent.sort((a, b) => a - b)[Math.floor(consistent.length / 2)]
}

// Sample the outer strokes in half-foot bands. Thin windows and balcony rails
// define the footprint even where the heavy wall detector leaves a gap.
function footprint(gray: Uint8Array, stride: number, bounds: Rect, scale: number) {
  const [left, top, right, bottom] = bounds
  const bands: Position[] = []
  const snap = (x: number) => Math.round((x - left) / scale * 2) / 2
  for (let back = 0; back < (bottom - top) / scale; back += .5) {
    const starts: number[] = [], ends: number[] = []
    const stop = Math.min(bottom, top + Math.round((back + .5) * scale))
    for (let y = top + Math.round(back * scale); y < stop; y++) {
      let start = left, end = right
      while (start < right && gray[stride * y + start] > 180) start++
      while (end > start && gray[stride * y + end - 1] > 180) end--
      if (end - start < scale) continue
      starts.push(snap(start))
      ends.push(snap(end))
    }
    if (starts.length) {
      const index = Math.floor(starts.length / 2)
      const a = starts.sort((a, b) => a - b)[index]
      const b = ends.sort((a, b) => a - b)[index]
      bands.push([a <= 1 ? 0 : a, b >= snap(right) - 1 ? snap(right) : b])
    } else bands.push(bands.at(-1) || [0, snap(right)])
  }
  // Bridge short interruptions from door swing arcs and dashed balcony rails.
  const slabs: Rect[] = []
  for (let i = 0; i < bands.length; i++) {
    const before = bands.slice(Math.max(0, i - 9), i + 1)
    const after = bands.slice(i, i + 10)
    const leftEdge = (rows: Position[]) => Math.min(...rows.map(row => row[0]))
    const rightEdge = (rows: Position[]) => Math.max(...rows.map(row => row[1]))
    const a = Math.max(leftEdge(before), leftEdge(after))
    const b = Math.min(rightEdge(before), rightEdge(after))
    const last = slabs.at(-1)
    if (last && a === last[0] && b === last[2]) last[3] += .5
    else slabs.push([a, i / 2, b, (i + 1) / 2])
  }
  if (!slabs.length || slabs.length > 120) throw unreadable()
  return slabs
}

// Follow exposed slab edges and close only the gaps along the perimeter.
// Interior gaps stay open so the route check can use the drawing's doorways.
function enclose(floor: Floor, entry: Position | undefined) {
  const candidates: { opening: Opening; distance: number }[] = []
  function edge(vertical: boolean, at: number, start: number, end: number) {
    let cursor = start
    function gap(until: number) {
      const length = until - cursor
      if (length < .1) return
      const box: Rect = vertical ? [at - .16, cursor, at + .16, until] : [cursor, at - .16, until, at + .16]
      const opening: Opening = [length < 1.6 ? 'closed' : 'window', ...box]
      floor.openings.push(opening)
      if (!entry || length < 2 || length > 8) return
      const across = Math.abs(entry[vertical ? 0 : 1] - at)
      const along = Math.abs(entry[vertical ? 1 : 0] - (cursor + until) / 2)
      if (across <= 2 && along <= length / 2 + .5) {
        candidates.push({ opening, distance: Math.hypot(across, along) })
      }
    }
    const spans: Position[] = []
    for (const [x, y, u, v] of floor.walls) {
      const low = vertical ? x : y, high = vertical ? u : v
      if (at >= low - .35 && at <= high + .35) spans.push(vertical ? [y, v] : [x, u])
    }
    for (const [from, to] of spans.sort((a, b) => a[0] - b[0])) {
      if (from >= end) break
      gap(from)
      cursor = Math.max(cursor, to)
    }
    gap(end)
  }
  floor.slabs.forEach((slab, i, slabs) => {
    const [x, y, u, v] = slab
    // Slabs are consecutive horizontal bands. A step on the opposite
    // side of the home must not split a doorway on a straight wall.
    for (const side of [0, 2]) {
      const at = slab[side]
      if (slabs[i - 1]?.[side] === at) continue
      let last = i
      while (slabs[last + 1]?.[side] === at) last++
      edge(true, at, y, slabs[last][3])
    }
    for (const [at, neighbor] of [[y, slabs[i - 1]], [v, slabs[i + 1]]] as const) {
      if (!neighbor) edge(false, at, x, u)
      else {
        if (x < neighbor[0]) edge(false, at, x, Math.min(u, neighbor[0]))
        if (u > neighbor[2]) edge(false, at, Math.max(x, neighbor[2]), u)
      }
    }
  })
  // A marker near a corner can be close to several gaps. Only mark one
  // entrance when the drawing clearly favors it.
  const [best, next] = candidates.sort((a, b) => a.distance - b.distance)
  if (best && (!next || next.distance - best.distance > .5)) best.opening[0] = 'entry'
}

function addFurniture(floor: Floor, sheet: Sheet, point: (coords: number[]) => Position) {
  const turns = ['top', 'left', 'bottom', 'right']
  for (const { kind, box_2d, back } of sheet.furniture) {
    const [x, y] = point(box_2d), [u, v] = point(box_2d.slice(2))
    if (Math.min(u - x, v - y) < 1 || Math.max(u - x, v - y) > 12) continue
    if (!walkTest(floor, true)((x + u) / 2, (y + v) / 2)) continue
    if (floor.items.some(([, a, b, c, d]) => x < c && y < d && u > a && v > b)) continue
    if (floor.walls.some(([a, b, c, d]) => x + .15 < c && y + .15 < d && u - .15 > a && v - .15 > b)) continue
    const item: Item = [kind, x, y, u, v, turns.indexOf(back)]
    floor.items.push(item)
  }
}

function cameras(floor: Floor, stops: [string, Position][]) {
  const open = walkTest(floor, true)
  const rooms: View[] = []
  for (const [name, [x, y]] of stops) {
    // A label is often printed over furniture. Find nearby standing room on
    // the same quarter-foot grid used by the tour's pathfinder.
    let best = 5
    let position: Position | undefined
    for (let a = Math.round(x * 4) - 20; a <= Math.round(x * 4) + 20; a++) {
      for (let b = Math.round(y * 4) - 20; b <= Math.round(y * 4) + 20; b++) {
        const distance = Math.hypot(a / 4 - x, b / 4 - y)
        if (distance < best && open(a / 4, b / 4)) {
          best = distance
          position = [a / 4, b / 4]
        }
      }
    }
    if (!position) throw unreadable()
    const [a, b] = position
    let lookX = x, lookY = y
    if (best < 1) {
      let longest = 0
      for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 8) {
        const dx = Math.cos(angle), dy = Math.sin(angle)
        let step = .5
        while (step < 15 && open(a + dx * step, b + dy * step)) step += .5
        if (step <= longest) continue
        longest = step
        lookX = a + dx * step
        lookY = b + dy * step
      }
    }
    rooms.push([name, a, b, lookX, lookY])
  }
  return rooms
}

export async function tracePdf(image: Buffer, sheet: Sheet, drawing: Drawing) {
  // Each horizontal band currently describes a single contiguous slab.
  // A gap between wings would turn into a walkable, roofed space.
  if (sheet.courtyard || drawing.rooms.some(room => /^(?:open )?(?:court ?yard|open[- ]to[- ]sky|air ?well)\b/i.test(room.label.trim()))) {
    throw new Problem(422, 'The drawing has an open courtyard or a gap between wings. It needs separate floor and ceiling outlines before it can become a tour.')
  }
  const { width, height } = await sharp(image).metadata()
  const [top, left, bottom, right] = sheet.box_2d
  if (sheet.widthFeet < 8 || sheet.widthFeet > 140) throw unreadable()
  const x = Math.max(0, Math.floor((left - 15) * width / 1000))
  const y = Math.max(0, Math.floor((top - 15) * height / 1000))
  const crop = {
    left: x, top: y, width: Math.min(width, Math.ceil((right + 15) * width / 1000)) - x,
    height: Math.min(height, Math.ceil((bottom + 15) * height / 1000)) - y
  }
  // Normalize stroke thickness for the same scanline tracer as the calibrated
  // converter. Reject noisy crops before generating any meshes or route grids.
  const { data, info } = await sharp(image).extract(crop)
    .resize({ width: Math.round(sheet.widthFeet * 15), height: 1800, fit: 'inside' })
    .greyscale().raw().toBuffer({ resolveWithObject: true })
  const segments = wallRuns(data, info.width, info.height, 22)
  if (segments.length < 4 || segments.length > 400) throw unreadable()
  const minX = Math.min(...segments.map(s => s[0])), minY = Math.min(...segments.map(s => s[1]))
  const maxX = Math.max(...segments.map(s => s[2])), maxY = Math.max(...segments.map(s => s[3]))
  const pixel = ([v, u]: number[]): Position => [
    (u * width / 1000 - x) * info.width / crop.width,
    (v * height / 1000 - y) * info.height / crop.height
  ]
  const markers = new Map(sheet.points.map(p => [p.room - 1, pixel(p.point)]))
  const bounds: Rect = [minX, minY, maxX, maxY]
  const scale = drawingScale(segments, bounds, drawing, markers, (maxX - minX) / sheet.widthFeet)
  if (scale < 6 || maxY - minY < info.height * .5 || Math.max(maxX - minX, maxY - minY) / scale > 140) throw unreadable()
  const feetPoint = ([u, v]: Position): Position => [(u - minX) / scale, (v - minY) / scale]
  const point = (coords: number[]) => feetPoint(pixel(coords))
  const floor: Floor = {
    label: drawing.name, height: 9, items: [], pictures: [], rooms: [], openings: [], tile: [],
    slabs: footprint(data, info.width, bounds, scale),
    walls: segments.map(([a, b, c, d]) =>
      [(a - minX) / scale, (b - minY) / scale, (c - minX) / scale, (d - minY) / scale])
  }
  enclose(floor, sheet.entry.length === 2 ? point(sheet.entry) : undefined)
  const stops: [string, Position][] = []
  drawing.rooms.forEach(({ label }, i) => {
    const marker = markers.get(i)
    if (marker && !/\b(odu|shaft|void|ledge)\b/i.test(label)) stops.push([label, feetPoint(marker)])
  })
  if (!stops.length || stops.length < drawing.rooms.length / 2) throw unreadable()
  addFurniture(floor, sheet, point)
  // Never deliver a tour with blocked cameras. If illustrative furniture
  // obstructs a route, verify the empty shell independently.
  for (;;) {
    try {
      floor.rooms = cameras(floor, stops)
      const tour = withRoutes(floor)
      if (floor.items.length && !tour.entrance && floor.openings.some(o => o[0] === 'entry')) {
        const shell = withRoutes({ ...floor, items: [] })
        if (shell.entrance) return shell
      }
      return tour
    } catch {
      if (!floor.items.length) throw unreadable()
      floor.items = []
    }
  }
}
