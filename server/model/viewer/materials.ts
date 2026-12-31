import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { bounds } from '../walk.ts'
import type { Floor, Rect } from '../types.ts'

// Colour tint, surface pattern, repeat length in feet. A zero repeat stretches
// the complete print over the face (artwork and rugs).
const finishes = {
  wall: ['#fff9ed', 'plaster', 8], ceiling: ['#fffdfa', 'plaster', 9],
  trim: ['#f9f5eb'], edge: ['#5a5549'], dark: ['#292b29'], charcoal: ['#50504c'],
  brass: ['#c29a5d'], silver: ['#c4c6c6'], glass: ['#c2d4d4'], black: ['#181a1c'],
  pane: ['#8ab8c4'],
  oak: ['#c69a6d', 'oak', 5], walnut: ['#845439', 'wood', 6],
  timber: ['#593d30', 'wood', 6], planks: ['#e6c49c', 'planks', 10],
  tile: ['#f5ede1', 'ivory', 5], stone: ['#fffaf3', 'vein', 4],
  concrete: ['#b6b4ad', 'plaster', 6], white: ['#ffffff'],
  sage: ['#788b80'], deep: ['#244e48'], clay: ['#bc6c47'], gold: ['#da9f50'],
  rug: ['#fffdfa', 'rug0', 0], linen: ['#ebdeca', 'fabric', 2],
  fabric: ['#b3a491', 'fabric', 2], cotton: ['#fefbf6', 'fabric', 2],
  moss: ['#48655e', 'fabric', 2], leaf: ['#35553b'], shoot: ['#779461'],
  screen: ['#1d2326'], glow: ['#fffbe6'], art: ['#ffffff','art1',0],
  arch: ['#ffffff','art0',0], sunset: ['#ffffff','art4',0]
} as const

export type Finish = keyof typeof finishes
export type Maps = Record<string, THREE.Texture>
export type Point = [x: number, y: number, z: number]

export async function loadTextures(sources: Record<string, string>): Promise<Maps> {
  const loader = new THREE.TextureLoader()
  const textures = await Promise.all(Object.entries(sources).map(async ([name, url]) => {
    const map = await loader.loadAsync(url)
    map.colorSpace = THREE.SRGBColorSpace
    map.wrapS = map.wrapT = THREE.RepeatWrapping
    map.anisotropy = 4
    return [name, map] as const
  }))
  return Object.fromEntries(textures)
}

// Build in local coordinates, then batch the static geometry by texture.
// This keeps the browser's draw count independent of the number of objects.
export class Shapes {
  group = new THREE.Group()

  part(x: number, y: number, z: number, turn = 0) {
    const part = new Shapes()
    part.group.position.set(x, y, z)
    part.group.rotation.y = turn * Math.PI / 2
    this.group.add(part.group)
    return part
  }

  private shape(finish: Finish, shape: THREE.BufferGeometry, x: number, y: number, z: number) {
    const mesh = new THREE.Mesh(shape)
    mesh.name = finish
    mesh.position.set(x, y, z)
    this.group.add(mesh)
    return mesh
  }

  // All heights start at the base. Rounded shapes are reserved for upholstery.
  box(finish: Finish, x: number, base: number, z: number, w: number, h: number, d: number, radius = 0) {
    const detailed = finish === 'wall' || finish === 'planks' || finish === 'tile' || finish === 'ceiling'
    const segments = (length: number) => detailed ? Math.ceil(length * 1.5) : 1
    const shape = radius ? new RoundedBoxGeometry(w, h, d, 1, radius)
      : new THREE.BoxGeometry(w, h, d, segments(w), segments(h), segments(d))
    const tile = finishes[finish][2]
    if (tile) {
      const { position, normal, uv } = shape.attributes
      for (let i = 0; i < position.count; i++) {
        const u = Math.abs(normal.getX(i)) > .7 ? position.getZ(i) + z : position.getX(i) + x
        const v = Math.abs(normal.getY(i)) > .7 ? position.getZ(i) + z : position.getY(i) + base + h / 2
        uv.setXY(i, u / tile, v / tile)
      }
    }
    return this.shape(finish, shape, x, base + h / 2, z)
  }

  drum(finish: Finish, x: number, base: number, z: number, radius: number, h: number, top = radius) {
    const shape = new THREE.CylinderGeometry(top, radius, h, radius < .1 ? 8 : 24)
    return this.shape(finish, shape, x, base + h / 2, z)
  }

  oval(finish: Finish, x: number, base: number, z: number, w: number, h: number, d: number) {
    const shape = new THREE.SphereGeometry(.5, 14, 10).scale(w, h, d)
    return this.shape(finish, shape, x, base + h / 2, z)
  }

  panel(finish: Finish, [x, z, u, v]: Rect, base: number, h: number) {
    return this.box(finish, (x + u) / 2, base, (z + v) / 2, u - x, h, v - z)
  }
}

// Soft contact shadows in floor coordinates. The rug uses this map too so
// shadows from chairs and tables continue across its edges.
function occlusion(floor: Floor, furnished: boolean) {
  const [, , w, d] = bounds(floor)
  const canvas = document.createElement('canvas')
  const scale = 28
  canvas.width = Math.ceil(w * scale)
  canvas.height = Math.ceil(d * scale)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.scale(scale, scale)
  ctx.fillStyle = 'black'
  const shade = ([x, z, u, v]: Rect, softness: number, amount: number, inset = 0) => {
    // Draw off the canvas so only the blurred contact area is visible.
    ctx.shadowOffsetX = 2 * canvas.width
    ctx.shadowBlur = softness * scale
    ctx.shadowColor = 'rgba(0,0,0,' + amount + ')'
    ctx.fillRect(x + inset - 2 * canvas.width / scale, z + inset,
      Math.max(.05, u - x - 2 * inset), Math.max(.05, v - z - 2 * inset))
  }
  for (const wall of floor.walls) {
    shade(wall, 1.35, .68, -.12)
    shade(wall, .27, .53)
  }
  if (furnished) {
    for (const [name, x, z, u, v] of floor.items) {
      if (name === 'rug') continue
      const rect: Rect = [x, z, u, v]
      shade(rect, 1.5, .43)
      shade(rect, .43, .52, .08)
    }
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.flipY = false
  texture.channel = 1
  return texture
}

export function batch(shapes: Shapes, maps: Maps, floor: Floor, furnished: boolean) {
  const [, , width, depth] = bounds(floor)
  const windows = floor.openings.filter(o => o[0] === 'window' || o[0] === 'slider')
  const groups = new Map<string, THREE.BufferGeometry[]>()
  const ground = new Set(['planks', 'tile', 'concrete', 'rug'])
  shapes.group.updateMatrixWorld()
  shapes.group.traverse(mesh => {
    if (!(mesh instanceof THREE.Mesh)) return
    const finish = mesh.name as Finish
    const [tint, texture] = finishes[finish]
    const onFloor = ground.has(finish) || (finish === floor.finish && mesh.position.y < 0)
    const id = finish === 'glow' || finish === 'pane' ? finish : (texture || '') + (onFloor ? ':ground' : '')
    const geo: THREE.BufferGeometry = mesh.geometry
    geo.applyMatrix4(mesh.matrixWorld)
    const { position } = geo.attributes
    const colors = new Float32Array(position.count * 3)
    const uv = onFloor && new Float32Array(position.count * 2)
    const color = new THREE.Color(tint)
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), y = position.getY(i), z = position.getZ(i)
      let brightness = 1
      if (finish === 'wall' || finish === 'ceiling' || onFloor) {
        let daylight = 0
        for (const [, x0, z0, x1, z1] of windows) {
          const distance = (x - (x0 + x1) / 2) ** 2 + (z - (z0 + z1) / 2) ** 2
          daylight += 15 / (18 + distance)
        }
        brightness = .91 + .38 * Math.min(daylight, 1.6)
        if (finish === 'wall') {
          const margin = Math.max(0, Math.min(y, floor.height - y))
          brightness *= 1 - .29 * Math.exp(-1.3 * margin)
        }
      } else if (finish !== 'glow') {
        brightness = .98 - .21 * Math.exp(-Math.max(y, 0) * 1.5)
      }
      colors[i * 3] = color.r * brightness
      colors[i * 3 + 1] = color.g * brightness
      colors[i * 3 + 2] = color.b * brightness
      if (uv) {
        uv[i * 2] = x / width
        uv[i * 2 + 1] = z / depth
      }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    if (uv) geo.setAttribute('uv1', new THREE.BufferAttribute(uv, 2))
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id)!.push(geo.index ? geo.toNonIndexed() : geo)
  })
  const result = new THREE.Group()
  let shadows: THREE.Texture | undefined
  for (const [id, parts] of groups) {
    const [texture, surface] = id.split(':')
    const material = id === 'glow' ? new THREE.MeshBasicMaterial({ vertexColors: true })
      : new THREE.MeshLambertMaterial({ vertexColors: true, map: maps[texture] || null })
    if (surface === 'ground') material.aoMap = shadows ??= occlusion(floor, furnished)
    if (id === 'pane') {
      material.transparent = true
      material.opacity = .26
      material.depthWrite = false
    }
    result.add(new THREE.Mesh(mergeGeometries(parts), material))
  }
  return result
}
