import * as THREE from 'three'
import type { Entrance, Floor, Home, Opening, Rect, TourFloor } from '../types.ts'
import { batch, type Maps, Shapes } from './materials.ts'
import { furnish } from './furniture.ts'

function windowFrame(frame: Shapes, width: number, sill: number, lintel: number, depth: number) {
  const height = lintel - sill
  const mid = sill + height / 2
  const slider = !sill
  for (const side of [-1, 1]) {
    frame.box('trim', side * (width / 2 - .05), sill, 0, .11, height, depth + .15)
    frame.box('charcoal', side * (width / 2 - .125), sill, 0, .07, height, .09)
    frame.box('trim', 0, mid + side * height / 2 - .075, 0, width + .25, .15, depth + .17)
  }
  if (slider) {
    frame.box('pane', 0, .08, 0, width - .12, height - .16, .04)
    frame.box('charcoal', 0, 0, 0, .11, height, .15)
    frame.box('brass', -.14, 2.66, .14, .064, 1.2, .085)
  } else {
    frame.box('trim', 0, mid, 0, width, .1, .11)
    frame.box('trim', 0, sill, 0, .045, height, .09)
  }
}

function opening(house: Shapes, [kind, x, z, u, v]: Opening, height: number, swinging: boolean) {
  const vertical = u - x < v - z
  const width = vertical ? v - z : u - x
  const depth = vertical ? u - x : v - z
  const frame = house.part((x + u) / 2, 0, (z + v) / 2, vertical ? 1 : 0)
  if (kind === 'closed') {
    frame.box('wall', 0, 0, 0, width + .02, height, depth)
    frame.box('trim', 0, 0, 0, width, .41, depth + .075)
    return
  }
  const sill = kind === 'window' ? Math.min(height * .59, 2.5) : 0
  const lintel = kind === 'garage' || kind === 'window' || kind === 'slider' ? 7.17 : 6.84
  // Keep headers in the full walkthrough. The model's overhead view cuts
  // them away so it is possible to read the door openings from above.
  if (sill) frame.box('wall', 0, 0, 0, width, sill, depth)
  if (height < lintel) {
    if (kind === 'window' || kind === 'slider') windowFrame(frame, width, sill, height, depth)
    if (kind === 'entry' || kind === 'garage') frame.box('deep', 0, 0, 0, width, height, .15)
    return
  }
  frame.box('wall', 0, lintel, 0, width, height - lintel, depth)
  if (kind === 'window' || kind === 'slider') return windowFrame(frame, width, sill, lintel, depth)
  for (const side of [-1, 1]) {
    frame.box('trim', side * (width / 2 + .02), 0, 0, .17, lintel, depth + .14)
  }
  frame.box('trim', 0, lintel - .05, 0, width + .21, .19, depth + .14)
  if (kind === 'entry' && !swinging) {
    frame.box('deep', 0, 0, 0, width - .12, lintel, .18)
    for (let i = 0; i < 4; i++) frame.box('deep', 0, .21 + i * 1.65, 0, width - .55, 1.47, .26)
    frame.box('brass', width * .38, 2.58, -.17, .08, 1.14, .09)
  }
  if (kind === 'garage') {
    frame.box('edge', 0, 0, 0, width - .05, lintel, .1)
    for (let i = 0; i < 5; i++) frame.box('trim', 0, lintel * i / 5, 0, width - .15, lintel / 5 - .04, .16)
  }
}

// Local +Z faces the visitor. Keep the leaf in a separate batch so only
// its hinge moves, independently of the frame and the rest of the house.
function frontDoor(group: THREE.Group, floor: Floor, entrance: Entrance, maps: Maps) {
  const [, x, z, u, v] = floor.openings[entrance.opening]
  const span = Math.max(u - x, v - z)
  const depth = Math.min(u - x, v - z)
  const width = Math.min(3.6, span - .18)
  const [dx, dz] = entrance.inward
  const frame = new THREE.Group()
  frame.position.set(entrance.path[0][0], 0, entrance.path[0][1])
  frame.rotation.y = Math.atan2(-dx, -dz)
  group.add(frame)

  const surround = new Shapes()
  // A small landing for the approach, outside the walkable floor outline.
  surround.box('stone', 0, -.21, 4.8, 15, .2, 10)
  surround.box('timber', 0, .002, 0, span, .045, depth + .28)
  surround.box('edge', 0, 0, 1.58, width + .22, .03, 1.86)
  surround.box('linen', 0, .03, 1.58, width + .07, .014, 1.71)
  for (const side of [-1, 1]) {
    const trim = (span - width) / 2
    surround.box('timber', side * (width + trim) / 2, 0, 0, trim, 6.84, depth)
    surround.box('walnut', side * (span / 2 + .045), 0, depth / 2 + .09, .24, 7.02, .16)
    if (trim > .3) {
      surround.box('walnut', side * (width + trim) / 2, .15, depth / 2, trim - .12, 6.51, .06)
    }
  }
  surround.box('walnut', 0, 6.76, depth / 2 + .09, span + .33, .26, .16)
  surround.box('charcoal', 0, 7.36, depth / 2 + .12, 1.42, .21, .25)
  surround.box('glow', 0, 7.32, depth / 2 + .14, 1.26, .06, .2)
  frame.add(batch(surround, maps, floor, false))

  const leaf = new Shapes()
  leaf.box('timber', width / 2, .05, 0, width, 6.72, .16)
  for (const side of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      leaf.box('walnut', width / 2, .12 + i * 1.32, side * .08, width - .13, 1.296, .06)
    }
    leaf.box('charcoal', width - .38, 2.35, side * .12, .19, 1.9, .04)
    for (const y of [2.56, 3.97]) leaf.box('brass', width - .38, y, side * .22, .07, .08, .21)
    leaf.box('brass', width - .38, 2.45, side * .33, .09, 1.72, .09, .025)
  }
  const hinge = batch(leaf, maps, floor, false)
  hinge.position.x = -width / 2
  frame.add(hinge)
  return hinge
}

function staircase(scene: Shapes, [x, z, u, v]: Rect, upstairs: boolean) {
  const stairs = scene.part(x, upstairs ? -10 : 0, z)
  const w = u - x
  const depth = v - z
  const landing = depth / 2
  const run = w - landing
  const count = 8
  const rise = 5 / count
  const tread = run / count
  stairs.box('wall', w - landing / 2, 0, depth / 2, landing, 4.9, depth)
  stairs.box('oak', w - landing / 2, 4.9, depth / 2, landing, .1, depth)

  for (const upper of [false, true]) {
    const flight = stairs.part(upper ? run : 0, upper ? 5 : 0, (upper ? .75 : .25) * depth, upper ? 2 : 0)
    for (let i = 0; i < count; i++) {
      const h = (i + 1) * rise
      const center = tread * (i + .5)
      flight.box('trim', center, upper ? -5 : 0, 0, tread, h - .1 + (upper ? 5 : 0), depth / 2)
      flight.box('oak', center - .026, h - .1, 0, tread + .052, .102, depth / 2)
      flight.box('walnut', center - tread / 2, h, 0, .048, .015, depth / 2)
      flight.box('dark', center, h, landing / 2 - .07, .055, 2.77, .055)
    }
    const rail = flight.box('walnut', run / 2, 5.44, landing / 2 - .07, Math.hypot(run, 5), .16, .2)
    rail.rotation.z = Math.atan2(5, run)
  }
  if (upstairs) {
    for (let i = 0; i <= 12; i++) {
      stairs.box('charcoal', i * w / 12, 10, depth, .072, 2.92, .072)
    }
    stairs.box('walnut', w / 2, 12.9, depth, w + .12, .15, .2)
    for (let i = 0; i <= 6; i++) stairs.box('charcoal', 0, 10, i * landing / 6, .072, 2.92, .072)
    stairs.box('walnut', 0, 12.9, landing / 2, .2, .15, landing)
    // The floor cut around the stairs exposes the lower walls.
    stairs.box('wall', w, 0, depth / 2, .17, 10, depth)
    stairs.box('wall', w / 2, 0, 0, w, 10, .17)
    stairs.box('wall', w / 2, 0, depth, w, 10, .17)
  }
}

function shell(floor: Floor, upstairs: boolean, cutaway: boolean, entrance?: Entrance) {
  const scene = new Shapes()
  const { stairs } = floor
  const height = cutaway ? 3.52 : floor.height
  const finish = floor.finish ?? 'planks'
  for (const slab of floor.slabs) {
    const [x, z, u, v] = slab
    if (upstairs && stairs && z < stairs[1] && v > stairs[3]) {
      scene.panel(finish, [x, z, u, stairs[1]], -.25, .25)
      scene.panel(finish, [x, stairs[1], stairs[0], stairs[3]], -.25, .25)
      scene.panel(finish, [stairs[2], stairs[1], u, stairs[3]], -.25, .25)
      scene.panel(finish, [x, stairs[3], u, v], -.25, .25)
    } else scene.panel(finish, slab, -.25, .25)
  }
  for (const tile of floor.tile) scene.panel('tile', tile, .001, .018)
  if (floor.garage) scene.panel('concrete', floor.garage, .001, .018)
  for (const wall of floor.walls) {
    const [x, z, u, v] = wall
    scene.panel('wall', wall, 0, height)
    if (cutaway) scene.panel('edge', wall, height, .035)
    scene.panel('trim', [x - .04, z - .04, u + .04, v + .04], 0, .41)
  }
  floor.openings.forEach((entry, i) => opening(scene, entry, height, i === entrance?.opening))
  if (stairs) staircase(scene, stairs, upstairs)
  return scene
}

function roof(floor: Floor, furnished: boolean) {
  const ceiling = new Shapes()
  for (const rect of floor.slabs) ceiling.panel('ceiling', rect, floor.height, .11)
  for (const [, x, z] of floor.rooms) {
    ceiling.drum('trim', x, floor.height - .085, z, .36, .09)
    ceiling.drum('glow', x, floor.height - .094, z, .29, .015)
  }
  if (furnished) {
    for (const [kind, x, z, u, v] of floor.items) {
      if (kind !== 'dining' && kind !== 'island') continue
      const bar = ceiling.part((x + u) / 2, 0, (z + v) / 2)
      for (const offset of kind === 'island' ? [-1.64, 1.64] : [-1.2, 0, 1.2]) {
        const y = kind === 'island' ? 5.94 : 5.58 + Math.abs(offset) / 3
        bar.drum('dark', 0, y, offset, .024, floor.height - y)
        bar.drum('brass', 0, y, offset, .145, .23)
        bar.oval('glow', 0, y - .91, offset, .99, .99, .99)
      }
    }
  }
  return ceiling
}

function decorate(interior: Shapes, floor: Floor) {
  // Drapery is annotated by the width of each bank of rear windows.
  const rear = floor.openings.filter(o => o[0] === 'window' && o[2] < .2 && o[1] > 20)
  if (rear.length) {
    const left = rear[0][1], right = rear[rear.length - 1][3]
    const top = floor.height - .48
    interior.box('brass', (left + right) / 2, top, .57, right - left + 2.08, .065, .065)
    for (const x of [left - .23, right + .23]) {
      for (let i = 0; i < 7; i++) {
        const fold = interior.drum(i % 2 ? 'linen' : 'cotton', x + (i - 3) * .18, .07, .57, .15, top - .08, .126)
        fold.scale.z = .84
      }
    }
  }
  for (const [print, x, z, width, turn] of floor.pictures) {
    const frame = interior.part(x, 4.98, z, turn)
    const h = width * 1.25
    frame.box('walnut', 0, -h / 2, .058, width + .12, h + .12, .105)
    frame.box('trim', 0, -h / 2 + .06, .106, width, h, .021)
    frame.box(print, 0, -h / 2 + .16, .12, width - .2, h - .2, .028)
  }
}

export function buildLevel(floor: TourFloor, upstairs: boolean, furnished: boolean, maps: Maps, cutaway: boolean) {
  const entrance = !upstairs && !cutaway ? floor.entrance : undefined
  const interior = shell(floor, upstairs, cutaway, entrance)
  if (furnished) furnish(interior, floor)
  if (!cutaway) {
    if (furnished) decorate(interior, floor)
    interior.group.add(roof(floor, furnished).group)
  }
  const group = batch(interior, maps, floor, furnished)
  const hinge = entrance && frontDoor(group, floor, entrance, maps)
  return { group, hinge }
}

export function lighting(scene: THREE.Scene, preset?: Home['lighting']) {
  const warm = preset === 'warm'
  const sky = preset === 'bright' ? 3.1 : preset === 'soft' ? 2.28 : 2.57
  scene.add(new THREE.HemisphereLight(warm ? '#ffe9cc' : '#fffdf8', '#ffebd6', sky))
  const sun = new THREE.DirectionalLight(warm ? '#ffc492' : '#fff5ea',
    preset === 'bright' ? 2.05 : preset === 'soft' ? .79 : 1.47)
  sun.position.set(-5, 8, -4)
  scene.add(sun)
  const fill = new THREE.DirectionalLight('#f0f7ff', .52)
  fill.position.set(4, 5, 7)
  scene.add(fill)
}
