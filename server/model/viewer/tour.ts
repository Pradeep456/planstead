import * as THREE from 'three'
import type { Home, Position } from '../types.ts'
import { canPin, walkTest } from '../walk.ts'
import { loadTextures } from './materials.ts'
import { buildLevel, lighting } from './house.ts'
import { entranceView, eyeCamera, overhead, viewpoint, type Pose } from './camera.ts'
import { bindControls, element, minimap, showIcons } from './controls.ts'
import { contactShadows } from './light.ts'

type Mode = 'walk' | 'doll' | 'plan'
type Payload = Home & { textures: Record<string, string>; review?: boolean }
const clamp = THREE.MathUtils.clamp

async function start() {
  const { info, floors, textures, lighting: preset, review }: Payload = JSON.parse(element('data').textContent!)
  const view = element<HTMLCanvasElement>('view')
  const renderer = new THREE.WebGLRenderer({ canvas: view, alpha: true, antialias: true })
  const maps = await loadTextures(textures)
  maps.meadow.mapping = THREE.EquirectangularReflectionMapping
  const scene = new THREE.Scene()
  lighting(scene, preset)
  const shade = contactShadows(renderer, scene)
  const rooms = element<HTMLSelectElement>('rooms')
  const help = element<HTMLDialogElement>('notes')
  const stairs = element('stairs')
  const multiple = floors.length > 1
  element('floors').hidden = !multiple
  element('switch-help').hidden = !multiple
  element('furniture').hidden = !floors.some(f => f.items.length)
  const entrance = floors[0].entrance
  let atDoor = !!entrance
  let entering = false
  let progress = 0
  let level = 0, room = 0
  let floor = floors[level]
  let furnished = true
  let mode: Mode = 'walk'
  let pose: Pose = viewpoint(floor.rooms[room])
  let canStand = walkTest(floor, furnished)
  let shell: ReturnType<typeof buildLevel> | undefined
  let built = ''
  let zoom = 1, orbit = -.32, elevation = 1.01
  let camera: THREE.OrthographicCamera | THREE.PerspectiveCamera
  let playing = false
  let nextFrame = 0, idle = 0
  let tourFrame = 0
  let pinning = false
  let marker: THREE.Mesh | undefined
  let outline: THREE.Box3Helper | undefined

  function notify(type: string, pin?: [number, number]) {
    if (review && parent !== window) {
      const point = { level, room: pin ? closest(...pin) : room, pin }
      parent.postMessage({ type, mode, point, atDoor: atDoor && mode === 'walk' }, new URL(location.href).origin)
    }
  }

  function clearMark() {
    if (marker) marker.visible = false
    if (outline) outline.visible = false
  }

  function mark(point: THREE.Vector3) {
    clearMark()
    if (!marker) {
      marker = new THREE.Mesh(new THREE.SphereGeometry(.29),
        new THREE.MeshBasicMaterial({ color: '#e97634', depthTest: false, transparent: true }))
      marker.renderOrder = 2
      scene.add(marker)
    }
    marker.visible = true
    marker.position.copy(point)
    redraw()
  }

  function rebuild() {
    const key = [level, furnished, mode === 'walk'].join('-')
    if (key === built) return
    if (shell) {
      scene.remove(shell.group)
      shell.group.traverse(mesh => {
        if (!(mesh instanceof THREE.Mesh)) return
        mesh.geometry.dispose()
        mesh.material.aoMap?.dispose()
        mesh.material.dispose()
      })
    }
    shell = buildLevel(floor, level === 1, furnished, maps, mode !== 'walk')
    scene.add(shell.group)
    scene.background = mode === 'walk' ? maps.meadow : null
    built = key
    canStand = walkTest(floor, furnished)
    if (!atDoor && !canStand(pose.x, pose.z)) pose = viewpoint(floor.rooms[room])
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
      if (shell?.hinge && entrance) {
        const arrival = entranceView(entrance, progress)
        shell.hinge.rotation.y = atDoor ? arrival.angle : 0
        if (atDoor) pose = arrival.pose
      }
      camera = eyeCamera(pose, aspect)
      if (floor.stairs && multiple) {
        const [x, z, , v] = floor.stairs
        stairs.hidden = atDoor || playing || Math.abs(pose.x - x) > 4 || pose.z < z - 2 || pose.z > v + 2
      }
      if (!atDoor) minimap(floor, pose)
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
    rooms.value = atDoor ? 'entrance' : level + '-' + room
    element('room').textContent = mode !== 'walk' ? floor.label : atDoor ? 'Main entrance' : name
    const detail = info.rooms.find(r => r.label === name)
    element('dimension').textContent = mode !== 'walk' ? 'Choose a room' : atDoor ? '' : (detail?.value || floor.label)
  }

  function update() {
    const walk = mode === 'walk'
    document.body.classList.toggle('overhead', !walk)
    element('enter').hidden = !walk || !atDoor || entering || pinning
    element('map').hidden = element('move').hidden = !walk || playing || atDoor
    element('step').hidden = !walk || playing || atDoor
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
    hint.hidden = playing || (walk && atDoor && !pinning)
    hint.textContent = pinning ? 'Tap a spot to comment' : walk ? 'WASD to walk  ·  Drag to look around' :
      mode === 'plan' ? 'Select a spot to walk there' : 'Drag to rotate  ·  Select a spot to enter'
    label()
    redraw()
  }

  function stop() {
    if (!playing && !entering) return
    cancelAnimationFrame(tourFrame)
    playing = false
    entering = false
    progress = 0
    update()
  }

  function enter(index: number, target: number, nextMode: Mode = 'walk', fromDoor = false) {
    clearMark()
    atDoor = fromDoor
    progress = 0
    level = index
    room = target
    floor = floors[level]
    pose = viewpoint(floor.rooms[room])
    mode = nextMode
    zoom = 1
    update()
    if (!review) view.focus()
  }

  function jump(index: number, target: number, nextMode: Mode = 'walk') {
    stop()
    enter(index, target, nextMode)
    notify('review:room')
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
    if (atDoor) {
      if (forward > 0 && !pinning) openDoor()
      return
    }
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
    if (nearest !== room) {
      room = nearest
      label()
      clearMark()
      notify('review:room')
    }
    redraw()
  }

  function drag(dx: number, dy: number) {
    if (mode === 'walk' && atDoor) return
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
    if (mode === 'walk' && atDoor && !pinning) return openDoor()
    if ((mode === 'walk' && !pinning) || !camera) return
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(x / view.clientWidth * 2 - 1, 1 - y / view.clientHeight * 2), camera)
    if (pinning && shell) {
      const hit = ray.intersectObject(shell.group, true)[0]
      if (!hit || !canPin(floor, hit.point.x, hit.point.z)) return
      stop()
      pinning = false
      view.style.cursor = ''
      const { point } = hit
      if (atDoor && mode !== 'walk') {
        atDoor = false
        room = closest(point.x, point.z)
        pose = viewpoint(floor.rooms[room])
      }
      mark(point)
      notify('review:pin', [point.x, point.z])
      update()
      return
    }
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

  function openDoor() {
    if (!atDoor || !entrance || entering) return
    const entry = entrance
    entering = true
    update()
    const start = performance.now() + (playing ? 650 : 0)
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    function frame(time: number) {
      progress = reduced ? 1 : clamp((time - start) / 3200, 0, 1)
      if (progress < 1) {
        redraw()
        tourFrame = requestAnimationFrame(frame)
        return
      }
      pose = entranceView(entry, 1).pose
      atDoor = entering = false
      room = closest(pose.x, pose.z)
      update()
      notify('review:room')
      if (playing) follow(entry.path)
      else if (!review) view.focus()
    }
    tourFrame = requestAnimationFrame(frame)
  }

  function guide() {
    if (playing) return stop()
    stop()
    playing = true
    enter(0, 0, 'walk', !!entrance)
    if (entrance) {
      notify('review:entrance')
      return openDoor()
    }
    notify('review:room')
    follow()
  }

  // The approach joins the existing tour at room zero. Keep room indices
  // stable for review pins and for the route between every pair of stops.
  function follow(approach?: Position[]) {
    let previous = performance.now(), pause = approach ? 0 : 2.4, waypoint = approach ? 2 : 1
    function frame(time: number) {
      const elapsed = Math.min((time - previous) / 1000, .18)
      previous = time
      const path = approach ?? floor.routes[room]
      let target = viewpoint(floor.rooms[room])
      if (pause > 0) pause -= elapsed
      else if (!path) {
        if (level + 1 === floors.length) return stop()
        enter(level + 1, 0)
        notify('review:room')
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
          room = approach ? 0 : room + 1
          approach = undefined
          pause = 2.4
          label()
          notify('review:room')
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

  element('enter').onclick = openDoor
  if (entrance) rooms.append(new Option('Main entrance', 'entrance'))
  floors.forEach((f, index) => {
    const group = document.createElement('optgroup')
    group.label = f.label
    f.rooms.forEach(([name], i) => group.append(new Option(name, index + '-' + i)))
    rooms.append(group)
  })
  rooms.onchange = () => {
    if (rooms.value === 'entrance') {
      stop()
      enter(0, 0, 'walk', true)
      notify('review:entrance')
      return
    }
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
  function changeMode(next: Mode) {
    stop()
    mode = next
    zoom = 1
    update()
  }
  for (const next of ['walk', 'doll', 'plan'] as const) {
    element(next).onclick = () => {
      changeMode(next)
      notify('review:mode')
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
  if (review && parent !== window) {
    document.body.classList.add('review')
    const host = new URL(location.href).origin
    window.addEventListener('message', event => {
      if (event.source !== parent || event.origin !== host || !event.data) return
      const { type, active, point, region } = event.data
      if (type === 'review:entrance' && entrance) {
        stop()
        enter(0, 0, 'walk', true)
        return
      }
      if (type === 'review:mode') {
        const next = event.data.mode
        if (next === 'walk' || next === 'doll' || next === 'plan') changeMode(next)
        return
      }
      if (type === 'review:clear') {
        clearMark()
        redraw()
        return
      }
      if (type === 'review:pin-mode') {
        stop()
        pinning = active === true
        view.style.cursor = pinning ? 'crosshair' : ''
        document.body.classList.toggle('pinning', pinning)
        update()
        return
      }
      if (type !== 'review:focus' || !point || !floors[point.level]?.rooms[point.room]) return
      stop()
      const next = event.data.mode === 'plan' || event.data.mode === 'doll' ? event.data.mode : 'walk'
      enter(point.level, point.room, region || point.pin ? 'plan' : next)
      if (region) {
        const [x, z, u, v] = region
        outline ??= new THREE.Box3Helper(new THREE.Box3(), 0xd76019)
        outline.box.set(new THREE.Vector3(x - .26, 4, z - .26), new THREE.Vector3(u + .26, 4.4, v + .26))
        outline.visible = true
        scene.add(outline)
      } else if (point.pin) mark(new THREE.Vector3(point.pin[0], 4, point.pin[1]))
    })
    notify('review:ready')
  }
  window.addEventListener('resize', redraw)
  render(false)
  element('interface').hidden = false
  element('loading').hidden = true
  update()
  if (!review) view.focus()
}

start().catch(error => {
  console.error(error)
  const loading = element('loading')
  loading.querySelector('p')!.textContent = 'To walk inside this home, open the tour in a browser with WebGL 2 enabled.'
  loading.querySelector('img')!.hidden = false
})
