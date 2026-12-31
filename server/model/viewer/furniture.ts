import type { Floor, Item, ItemKind } from '../types.ts'
import { type Finish, Shapes } from './materials.ts'

const sides = [-1, 1]
const timber = 'walnut'

function legs(s: Shapes, width: number, depth: number, height: number) {
  for (const x of sides) for (const z of sides) {
    s.drum(timber, x * (width / 2 - .16), 0, z * (depth / 2 - .16), .06, height, .095)
  }
}

function books(s: Shapes, x: number, y: number, z: number) {
  const covers: Finish[] = ['deep', 'clay', 'trim']
  covers.forEach((cover, i) => {
    const book = s.part(x, y + i * .102, z, .06 * i)
    book.box(cover, 0, 0, 0, .89 - i * .07, .1, .59)
    book.box('white', 0, .013, .012, .87 - i * .07, .071, .58)
  })
}

function plant(s: Shapes, size: number) {
  s.group.scale.setScalar(size)
  s.drum('linen', 0, 0, 0, .39, 1.03, .57)
  s.drum('timber', 0, 1.02, 0, .5, .02)
  for (let i = 0; i < 15; i++) {
    const branch = s.part(0, 1, 0, i * 1.528)
    const h = 2.98 - i * .134
    const reach = .24 + i * .029
    const stem = branch.drum('leaf', 0, 0, reach / 2, .015, h)
    stem.rotation.x = Math.atan2(reach, h)
    const leaf = branch.oval(i % 3 === 0 ? 'shoot' : 'leaf', 0, h - .55, reach, .39, 1.24, .09)
    leaf.rotation.x = .18 + i * .056
    leaf.rotation.y = .55
  }
}

function lamp(s: Shapes, x: number, y: number, z: number) {
  s.drum('brass', x, y, z, .32, .07)
  s.oval('sage', x, y + .05, z, .57, .83, .57)
  s.drum('brass', x, y + .65, z, .046, .65)
  s.drum('glow', x, y + .94, z, .58, .76, .4)
}

function seating(s: Shapes, w: number, d: number, sofa: boolean) {
  const cover = sofa ? 'linen' : 'moss'
  legs(s, w - .28, d - .25, .5)
  s.box(cover, 0, .38, 0, w, .65, d, .14)
  s.box(cover, 0, .82, -d / 2 + .21, w, 1.75, .44, .11)
  for (const side of sides) s.box(cover, side * (w / 2 - .19), .84, 0, .39, 1.24, d, .16)
  const seats = sofa ? 3 : 1
  const width = (w - .76) / seats
  for (let i = 0; i < seats; i++) {
    const x = (i - (seats - 1) / 2) * width
    s.box(cover, x, .95, .23, width - .018, .58, d - .42, .13)
    s.box(cover, x, 1.45, -d / 2 + .69, width - .025, 1.38, .52, .19).rotation.x = -.13
  }
  for (const side of sofa ? sides : [1]) {
    const pillow = s.box(sofa ? (side > 0 ? 'clay' : 'deep') : 'gold',
      side * (w / 2 - 1.08), 1.48, -d / 2 + 1.23, 1.23, 1.19, .44, .2)
    pillow.rotation.set(-.33, -.18 * side, -.16 * side)
  }
}

function bed(s: Shapes, w: number, d: number) {
  legs(s, w - .25, d - .25, .55)
  s.box('walnut', 0, .39, 0, w, .62, d, .08)
  s.box('fabric', 0, .4, -d / 2 + .16, w, 3.35, .32, .13)
  s.box('cotton', 0, .91, .17, w - .17, .92, d - .4, .17)
  s.box('linen', 0, 1.63, 1.03, w, .42, d - 2.07, .2)
  s.box('moss', 0, 1.96, d / 2 - 1.04, w + .04, .18, 1.38, .07)
  for (const side of sides) {
    s.box('cotton', side * w * .235, 1.83, -d / 2 + 1, .45 * w, .5, 1.4, .21).rotation.x = .35
    s.box(side < 0 ? 'gold' : 'clay', side * .78, 1.95, -d / 2 + 1.74, 1.42, .87, .45, .18).rotation.x = -.37
  }
}

function diningChair(s: Shapes) {
  legs(s, 1.46, 1.46, 1.4)
  s.box('linen', 0, 1.34, 0, 1.52, .22, 1.49, .08)
  s.box('walnut', 0, 1.45, -.65, 1.47, 1.49, .17, .08).rotation.x = -.09
  s.box('fabric', 0, 1.86, -.54, 1.41, 1.03, .16, .075).rotation.x = -.09
}

function dining(s: Shapes, w: number, d: number) {
  const width = w - 2.79
  const length = d - 2.9
  s.box('oak', 0, 2.38, 0, width, .17, length, .075)
  for (const side of sides) {
    s.box('walnut', 0, 0, side * length * .27, width * .65, 2.38, .24)
    diningChair(s.part(0, 0, side * (d / 2 - .8), side + 1))
    for (const end of sides) diningChair(s.part(side * (w / 2 - .8), 0, end * 1.1, -side))
  }
  plant(s.part(0, 2.55, 0), .33)
  for (const side of sides) {
    for (const end of sides) s.drum('trim', side * .99, 2.55, end * 1.1, .44, .045)
  }
}

function cabinets(s: Shapes, w: number, d: number, y: number, h: number, finish: Finish) {
  const count = Math.max(1, Math.round(w / 1.82))
  const width = w / count
  s.box('timber', 0, y, -.046, w - .02, h, d - .12)
  for (let i = 0; i < count; i++) {
    const x = (i - (count - 1) / 2) * width
    s.box(finish, x, y + .025, d / 2 - .05, width - .028, h - .05, .1, .012)
    const side = i % 2 === 0 ? 1 : -1
    s.box('brass', x + side * (width / 2 - .18), y + Math.min(h - .7, 3), d / 2 + .037, .052, .46, .075)
  }
}

function basin(s: Shapes, x: number, d: number, y: number, kitchen: boolean) {
  const width = kitchen ? 2.26 : 1.48
  s.box(kitchen ? 'silver' : 'white', x, y, .1, width, .075, d * .64, .037)
  s.box(kitchen ? 'charcoal' : 'glass', x, y + .06, .1, width - .22, .027, d * .5, .01)
  const height = kitchen ? 1.26 : .74
  s.drum('brass', x, y, -.35 * d, .06, height)
  s.box('brass', x, y + height - .09, -.35 * d + .27, .108, .105, .62)
  s.drum('brass', x, y + height - .22, -.35 * d + .53, .055, .16)
}

function kitchen(s: Shapes, w: number, d: number, kind: ItemKind) {
  const island = kind === 'island'
  const depth = island ? d * .65 : d
  const unit = s.part(0, 0, (depth - d) / 2)
  unit.box('timber', 0, 0, -.08, w - .2, .27, depth - .21)
  cabinets(unit, w, depth, .25, 2.61, island ? 'deep' : 'oak')
  s.box('stone', 0, 2.88, 0, w + .006, .13, d + .05)
  if (island) {
    for (const x of [-2, 0, 2]) {
      const stool = s.part(x, 0, d / 2 - .43)
      legs(stool, 1.24, 1.2, 2)
      stool.drum('moss', 0, 1.94, 0, .66, .22)
      stool.drum('brass', 0, 1.91, 0, .65, .04)
    }
    s.drum('walnut', .9, 3.01, 0, .34, .24, .62)
    for (const dx of [-.27, 0, .27]) s.oval('gold', .9 + dx, 3.22, dx ? .12 : -.16, .36, .32, .35)
    return
  }
  if (kind === 'sink') {
    basin(s, 0, d, 3.01, true)
    return
  }
  if (kind === 'vanity') {
    const count = w > 5.6 ? 2 : 1
    for (let i = 0; i < count; i++) {
      const x = (i - (count - 1) / 2) * (w / count)
      basin(s, x, d, 3.01, false)
      const width = Math.min(2.36, w / count - .15)
      s.box('brass', x, 3.55, -d / 2 + .055, width, 3.3, .11)
      s.box('glass', x, 3.62, -d / 2 + .112, width - .12, 3.16, .03)
    }
    return
  }
  s.box('stone', 0, 3.01, -d / 2 + .035, w, 1.7, .07)
  if (kind === 'range') {
    s.box('silver', 0, .16, d / 2, w - .1, 2.74, .2)
    s.box('screen', 0, .48, d / 2 + .12, w - .4, 1.58, .047)
    s.box('charcoal', 0, 2.21, d / 2 + .18, w - .3, .095, .12)
    s.box('black', 0, 3.01, 0, w - .1, .08, d - .15)
    for (const x of sides) for (const z of sides) s.drum('charcoal', x * .62, 3.09, z * .48, .37, .035)
    s.box('silver', 0, 5.44, -.2, w, .34, d - .4)
    s.box('silver', 0, 5.76, -.5, 1.4, 2.32, 1)
  } else {
    cabinets(s.part(0, 0, -.22 * d), w, .56 * d, 4.68, 3.4, 'trim')
    s.box('glow', 0, 4.64, -.05 * d, w - .16, .04, .064)
  }
}

function storage(s: Shapes, w: number, d: number, kind: ItemKind) {
  const height = kind === 'wardrobe' || kind === 'linen' ? 7 : kind === 'media' ? 1.53 : 2.32
  s.box('timber', 0, 0, 0, w - .13, .21, d - .16)
  cabinets(s, w, d, .2, height - .2, kind === 'linen' ? 'trim' : 'walnut')
  s.box('oak', 0, height, 0, w, .08, d)
  if (kind === 'media') {
    const screen = Math.min(5.95, w - .4)
    // A shallow oak treatment behind the display.
    const count = Math.floor((w - .18) / .21)
    const wall = -d / 2 + .018
    s.box('timber', 0, height + .08, wall, w - .13, 5.62, .053)
    for (let i = 0; i < count; i++) {
      s.box('oak', (i - (count - 1) / 2) * .21, height + .08, wall + .044, .158, 5.62, .051)
    }
    s.box('black', 0, 2.68, wall + .16, screen, screen * .56, .15)
    s.box('screen', 0, 2.74, wall + .238, screen - .12, screen * .56 - .12, .02)
    books(s, w / 2 - .83, height + .08, 0)
    plant(s.part(-w / 2 + .64, height + .08, 0), .37)
  } else if (kind === 'chest') {
    plant(s.part(w / 2 - .55, height + .08, 0), .42)
    books(s, -w / 2 + .74, height + .08, 0)
  }
}

function bathroom(s: Shapes, w: number, d: number, kind: ItemKind) {
  if (kind === 'toilet') {
    // The fixture is modeled in a 2¼ by 2½ ft footprint. Scale all its
    // parts together in the local axes, including the tank and button.
    const depth = 2.5
    s.group.scale.set(w / 2.25, 1, d / depth)
    s.oval('white', 0, 0, .13, 1.15, 1.4, 1.55)
    s.box('white', 0, .36, -depth / 2 + .34, 1.47, 2.26, .67, .12)
    s.oval('trim', 0, 1.24, .31, 1.39, .24, 1.7)
    s.drum('silver', 0, 2.62, -depth / 2 + .33, .1, .02)
    return
  }
  const bath = kind === 'bath'
  const height = bath ? 1.59 : .18
  s.box('white', 0, .04, 0, w, height, d, .08)
  s.box('glass', 0, height, 0, w - .38, .06, d - .38, .02)
  const back = -d / 2 + .05
  s.box('stone', 0, .05, back, w, 6.9, .1)
  s.drum('brass', -w * .28, height, back + .12, .04, 6.42 - height)
  s.box('brass', -w * .28, 6.35, back + .54, .09, .08, .92)
  s.drum('brass', -w * .28, 6.25, back + 1, .34, .1)
  if (!bath) {
    for (const side of sides) s.box('dark', side * (w / 2 - .06), .19, d / 2, .075, 6.6, .08)
    s.box('dark', 0, 6.77, d / 2, w, .08, .08)
  }
}

function item(scene: Shapes, [kind, x, z, u, v, turn = 0]: Item) {
  const s = scene.part((x + u) / 2, 0, (z + v) / 2, turn)
  const w = turn % 2 ? v - z : u - x
  const d = turn % 2 ? u - x : v - z
  switch (kind) {
    case 'plant': return plant(s, Math.min(w, d) / 1.96)
    case 'rug': return s.box('rug', 0, .026, 0, w, .035, d)
    case 'sofa':
    case 'chair': return seating(s, w, d, kind === 'sofa')
    case 'bed': return bed(s, w, d)
    case 'side':
      s.drum('walnut', 0, 0, 0, .49, 1.79, .33)
      s.drum('stone', 0, 1.79, 0, Math.min(w, d) / 2, .12)
      return lamp(s, 0, 1.91, 0)
    case 'coffee':
      s.drum('walnut', 0, 0, 0, 1, 1.25, .86).scale.z = d / w
      s.drum('stone', 0, 1.25, 0, w / 2, .13).scale.z = d / w
      books(s, 0, 1.38, .51)
      return plant(s.part(0, 1.38, -.69), .27)
    case 'dining': return dining(s, w, d)
    case 'wardrobe':
    case 'linen':
    case 'chest':
    case 'media': return storage(s, w, d, kind)
    case 'sink':
    case 'kitchen':
    case 'range':
    case 'island':
    case 'vanity': return kitchen(s, w, d, kind)
    case 'toilet':
    case 'bath':
    case 'shower': return bathroom(s, w, d, kind)
    case 'fridge':
      s.box('silver', 0, 0, 0, w, 6.54, d, .055)
      s.box('dark', 0, 0, d / 2, .035, 6.54, .02)
      for (const side of sides) s.box('charcoal', side * .15, 2.44, d / 2 + .05, .066, 2.51, .12)
      return
    case 'washer':
      s.box('white', 0, .03, 0, w - .04, 3.19, d, .08)
      s.oval('dark', 0, .39, d / 2, 1.85, 1.85, .26)
      s.box('charcoal', 0, 2.52, d / 2, w - .16, .47, .04)
      return
    case 'bench':
      legs(s, w, d, 1.34)
      s.box('moss', 0, 1.3, 0, w, .39, d, .12)
      return
    case 'desk':
    case 'table': {
      const depth = Math.min(d, 2)
      const top = s.part(0, 0, (depth - d) / 2)
      legs(top, w, depth, 2.47)
      top.box('oak', 0, 2.43, 0, w, .17, depth)
      if (kind === 'desk') {
        diningChair(s.part(0, 0, d / 2 - .81, 2))
        books(top, -w / 2 + .69, 2.6, 0)
        lamp(top, w / 2 - .67, 2.6, 0)
      }
    }
  }
}

export function furnish(scene: Shapes, floor: Floor) {
  for (const entry of floor.items) item(scene, entry)
}
