import * as THREE from 'three'
import type { Home } from '../types.ts'
import { walkTest } from '../walk.ts'
import { loadTextures } from './materials.ts'
import { buildLevel, lighting } from './house.ts'
import { eyeCamera, overhead, viewpoint, type Pose } from './camera.ts'
import { bindControls, element, minimap, showIcons } from './controls.ts'
import { contactShadows } from './light.ts'

type Mode = 'walk' | 'doll' | 'plan'
type Payload = Home & { textures: Record<string, string> }
const clamp = THREE.MathUtils.clamp

async function start() {
  const { info, floors, textures }: Payload = JSON.parse(element('data').textContent!)
  const view = element<HTMLCanvasElement>('view')
  const renderer = new THREE.WebGLRenderer({ canvas: view, alpha: true, antialias: true })
  const maps = await loadTextures(textures)
  maps.meadow.mapping = THREE.EquirectangularReflectionMapping
  const scene = new THREE.Scene()
  lighting(scene)
  const shade = contactShadows(renderer, scene)
  const rooms = element<HTMLSelectElement>('rooms')
  const help = element<HTMLDialogElement>('notes')
  const stairs = element('stairs')
  const multiple = floors.length > 1
  element('floors').hidden = !multiple
  element('switch-help').hidden = !multiple
  element('furniture').hidden = !floors.some(f => f.items.length)
  let level = 0, room = multiple ? 1 : 0
  let floor = floors[level]
  let furnished = true
  let mode: Mode = 'walk'
  let pose: Pose = viewpoint(floor.rooms[room])
  let canStand = walkTest(floor, furnished)
  let shell: THREE.Group | undefined
  let built = ''
  let zoom = 1, orbit = -.32, elevation = 1.01
  let camera: THREE.OrthographicCamera | THREE.PerspectiveCamera
  let playing = false
  let nextFrame = 0, idle = 0
  let tourFrame = 0

  function rebuild() {
    const key = [level, furnished, mode === 'walk'].join('-')
    if (key === built) return
    if (shell) {
      scene.remove(shell)
      shell.traverse(mesh => {
        if (!(mesh instanceof THREE.Mesh)) return
        mesh.geometry.dispose()
        mesh.material.aoMap?.dispose()
        mesh.material.dispose()
      })
    }
    shell = buildLevel(floor, level === 1, furnished, maps, mode !== 'walk')
    scene.add(shell)
    scene.background = mode === 'walk' ? maps.meadow : null
    built = key
    canStand = walkTest(floor, furnished)
    if (!canStand(pose.x, pose.z)) pose = viewpoint(floor.rooms[room])
  }

  function render(still: boolean) {
    rebuild()
    const w = view.clientWidth, h = view.clientHeight
    if (!w || !h) return
    const aspect = w / h
    const pixelRatio = Math.min(devicePixelRatio, still ? 1.65 : 1, (still ? 1700 : 960) / Math.max(w, h))
    const width = Math.round(w * pixelRatio), height = Math.round(h * pixelRatio)
    if (view.width !== width || view.height !== height) renderer.setSize(width, height, false)
    if (mode === 'walk') {
      camera = eyeCamera(pose, aspect)
      if (floor.stairs && multiple) {
        const [x, z, , v] = floor.stairs
        stairs.hidden = playing || Math.abs(pose.x - x) > 4 || pose.z < z - 2 || pose.z > v + 2
      }
      minimap(floor, pose)
    } else {
      const pad = Math.min(.87, (h - (w < 580 ? 215 : 160)) / h)
      camera = overhead(floor, aspect, mode === 'plan' ? 0 : orbit,
        mode === 'plan' ? Math.PI / 2 : elevation, zoom * Math.max(.62, pad))
    }
    renderer.render(scene, camera)
    if (still) shade(camera)
  }

  function redraw() {
    if (nextFrame) return
    clearTimeout(idle)
    nextFrame = requestAnimationFrame(() => {
      nextFrame = 0
      render(false)
      idle = window.setTimeout(() => render(true), 180)
    })
  }

  function label() {
    const name = floor.rooms[room][0]
    rooms.value = level + '-' + room
    element('room').textContent = mode === 'walk' ? name : floor.label
    const detail = info.rooms.find(r => r.label === name)
    element('dimension').textContent = mode === 'walk' ? (detail?.value || floor.label) : 'Choose a room'
  }

  function update() {
    const walk = mode === 'walk'
    document.body.classList.toggle('overhead', !walk)
    element('map').hidden = element('move').hidden = !walk || playing
    element('step').hidden = !walk || playing
    element('zoom').hidden = walk
    stairs.hidden = true
    stairs.textContent = level ? 'Go downstairs' : 'Go upstairs'
    for (const [id, active] of Object.entries({
      first: level === 0, second: level === 1, furnished, shell: !furnished,
      walk: walk && !playing, doll: mode === 'doll', plan: mode === 'plan', tour: playing
    })) element(id).setAttribute('aria-pressed', String(active))
    element('tour').querySelector('span')!.textContent = playing ? 'Stop' : 'Tour'
    element('tour').querySelector('i')!.dataset.icon = playing ? 'stop' : 'play'
    showIcons()
    const hint = element('hint')
    hint.hidden = playing
    hint.textContent = walk ? 'WASD to walk  ·  Drag to look around' :
      mode === 'plan' ? 'Select a spot to walk there' : 'Drag to rotate  ·  Select a spot to enter'
    label()
    redraw()
  }

  function stop() {
    if (!playing) return
    cancelAnimationFrame(tourFrame)
    playing = false
    update()
  }

  function enter(index: number, target: number, nextMode: Mode = 'walk') {
    level = index
    room = target
    floor = floors[level]
    pose = viewpoint(floor.rooms[room])
    mode = nextMode
    zoom = 1
    update()
    view.focus()
  }

  function jump(index: number, target: number, nextMode: Mode = 'walk') {
    stop()
    enter(index, target, nextMode)
  }

  function step(direction: number) {
    const target = room + direction
    const next = (level + direction + floors.length) % floors.length
    if (target >= floor.rooms.length) jump(next, 0)
    else if (target < 0) jump(next, floors[next].rooms.length - 1)
    else jump(level, target)
  }

  function closest(x: number, z: number) {
    let distance = Infinity, selected = 0
    floor.rooms.forEach(([, u, v], i) => {
      const delta = Math.hypot(u - x, v - z)
      if (delta < distance) { selected = i; distance = delta }
    })
    return selected
  }

  function move(forward: number, right: number, seconds: number) {
    if (mode !== 'walk') return
    stop()
    const length = seconds * 5 / Math.max(1, Math.hypot(forward, right))
    const dx = (right * Math.cos(pose.yaw) - forward * Math.sin(pose.yaw)) * length
    const dz = (-forward * Math.cos(pose.yaw) - right * Math.sin(pose.yaw)) * length
    const count = Math.max(1, Math.ceil(length * 10))
    for (let i = 0; i < count; i++) {
      if (canStand(pose.x + dx / count, pose.z)) pose.x += dx / count
      if (canStand(pose.x, pose.z + dz / count)) pose.z += dz / count
    }
    const nearest = closest(pose.x, pose.z)
    if (nearest !== room) { room = nearest; label() }
    redraw()
  }

  function drag(dx: number, dy: number) {
    stop()
    if (mode === 'walk') {
      pose.yaw += dx * .005
      pose.pitch = clamp(pose.pitch + dy * .005, -1.22, 1.2)
    } else if (mode === 'doll') {
      orbit -= dx * .009
      elevation = clamp(elevation + dy * .007, .35, 1.56)
    }
    redraw()
  }

  function tap(x: number, y: number) {
    if (mode === 'walk' || !camera) return
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(x / view.clientWidth * 2 - 1, 1 - y / view.clientHeight * 2), camera)
    const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3())
    if (!hit) return
    const nearest = closest(hit.x, hit.z)
    jump(level, nearest)
    if (canStand(hit.x, hit.z)) {
      pose.x = hit.x
      pose.z = hit.z
    }
  }

  function magnify(amount: number) {
    if (mode === 'walk') return
    zoom = clamp(zoom + amount, .65, 2.6)
    redraw()
  }

  // Turn along the short arc at corners, then face the photographed side of
  // the room during each stop. The stair landing switches the active storey.
  function guide() {
    if (playing) return stop()
    playing = true
    enter(0, 0)
    let previous = performance.now(), pause = 2.4, waypoint = 1
    function frame(time: number) {
      const elapsed = Math.min((time - previous) / 1000, .18)
      previous = time
      const path = floor.routes[room]
      let target = viewpoint(floor.rooms[room])
      if (pause > 0) pause -= elapsed
      else if (!path) {
        if (level + 1 === floors.length) return stop()
        enter(level + 1, 0)
        pause = 2.4
        target = pose
      } else {
        const [x, z] = path[waypoint]
        const distance = Math.hypot(x - pose.x, z - pose.z)
        const fraction = Math.min(1, elapsed * 4.3 / Math.max(.001, distance))
        target.yaw = Math.atan2(pose.x - x, pose.z - z)
        pose.x += (x - pose.x) * fraction
        pose.z += (z - pose.z) * fraction
        if (fraction === 1 && ++waypoint >= path.length) {
          waypoint = 1
          room++
          pause = 2.4
          label()
        }
      }
      const delta = target.yaw - pose.yaw
      pose.yaw += Math.atan2(Math.sin(delta), Math.cos(delta)) * Math.min(.7, elapsed * 5)
      pose.pitch += (target.pitch - pose.pitch) * elapsed * 3
      redraw()
      tourFrame = requestAnimationFrame(frame)
    }
    tourFrame = requestAnimationFrame(frame)
  }

  floors.forEach((f, index) => {
    const group = document.createElement('optgroup')
    group.label = f.label
    f.rooms.forEach(([name], i) => group.append(new Option(name, index + '-' + i)))
    rooms.append(group)
  })
  rooms.onchange = () => {
    const [index, i] = rooms.value.split('-').map(Number)
    jump(index, i)
  }
  element('first').onclick = () => jump(0, 0, mode)
  element('second').onclick = () => jump(1, 0, mode)
  element('stairs').onclick = () => jump(1 - level, 0)
  element('prev').onclick = () => step(-1)
  element('next').onclick = () => step(1)
  element('tour').onclick = guide
  element('furnished').onclick = () => { furnished = true; update() }
  element('shell').onclick = () => { furnished = false; update() }
  for (const next of ['walk', 'doll', 'plan'] as const) {
    element(next).onclick = () => {
      stop()
      mode = next
      zoom = 1
      update()
    }
  }
  element('map').onclick = () => element('plan').click()
  element('plus').onclick = () => magnify(.18)
  element('minus').onclick = () => magnify(-.18)
  element('fit').onclick = () => { orbit = -.32; elevation = 1.01; zoom = 1; redraw() }
  element('description').textContent = info.modelNote || ''
  element('help').onclick = () => { stop(); help.showModal() }
  element('close').onclick = () => help.close()
  element('full').hidden = !document.fullscreenEnabled
  element('full').onclick = async () => {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  }
  bindControls(view, { move, drag, tap, zoom: magnify })
  window.addEventListener('resize', redraw)
  render(false)
  element('interface').hidden = false
  element('loading').hidden = true
  update()
  view.focus()
}

start().catch(error => {
  console.error(error)
  const loading = element('loading')
  loading.querySelector('p')!.textContent = 'To walk inside this home, open the tour in a browser with WebGL 2 enabled.'
  loading.querySelector('img')!.hidden = false
})
