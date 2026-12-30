import { bounds } from '../walk.ts'
import type { Floor } from '../types.ts'
import type { Pose } from './camera.ts'

const icons: Record<string, string> = {
  info: 'M12 11v6m0-10v.2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  down: 'm6 9 6 6 6-6', left: 'm15 6-6 6 6 6', right: 'm9 6 6 6-6 6',
  expand: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  walk: 'M13 4a1.45 1.45 0 1 1 2.9 0A1.45 1.45 0 0 1 13 4M5 12l2-4 5-1 4 5 4 1m-8-6-2 7 4 2 2 6M10 14l-1 4-5 3',
  box: 'm12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10',
  plan: 'M3 3h18v18H3zM3 12h6m4 0h8M10 3v5m5 4v5',
  play: 'M6 3 20 12 6 21Z', stop: 'M5 5h14v14H5Z'
}

export const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

export function showIcons() {
  for (const icon of document.querySelectorAll<HTMLElement>('[data-icon]')) {
    const name = icon.dataset.icon!
    const fill = name === 'play' || name === 'stop' ? 'currentColor' : 'none'
    icon.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="' + fill +
      '" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="' +
      icons[name] + '"/></svg>'
  }
}

export function minimap(floor: Floor, pose: Pose) {
  const canvas = element<HTMLCanvasElement>('mini')
  const ctx = canvas.getContext('2d')!
  const [, , w, d] = bounds(floor)
  const scale = Math.min((canvas.width - 14) / w, (canvas.height - 14) / d)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.save()
  ctx.translate((canvas.width - w * scale) / 2, (canvas.height - d * scale) / 2)
  ctx.scale(scale, scale)
  ctx.fillStyle = '#fef8ed3d'
  for (const [x, z, u, v] of floor.slabs) ctx.fillRect(x, z, u - x, v - z)
  ctx.fillStyle = '#fbf6e9'
  for (const [x, z, u, v] of floor.walls) ctx.fillRect(x, z, u - x + .12, v - z + .12)
  ctx.fillStyle = '#c8d1c2'
  for (const [kind, x, z, u, v] of floor.openings) if (kind !== 'door') ctx.fillRect(x, z, u - x, v - z)
  ctx.translate(pose.x, pose.z)
  ctx.rotate(-pose.yaw)
  const spread = ctx.createRadialGradient(0, 0, .7, 0, 0, 11)
  spread.addColorStop(0, '#ffbd77cf')
  spread.addColorStop(1, '#ffbd7700')
  ctx.fillStyle = spread
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.arc(0, 0, 11, -2.27, -.87)
  ctx.fill()
  ctx.fillStyle = '#f5a852'
  ctx.strokeStyle = 'white'
  ctx.lineWidth = .4
  ctx.beginPath()
  ctx.arc(0, 0, 1, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
  ctx.restore()
}

type Input = {
  move: (forward: number, right: number, time: number) => void
  drag: (dx: number, dy: number) => void
  tap: (x: number, y: number) => void
  zoom: (amount: number) => void
}

export function bindControls(view: HTMLCanvasElement, input: Input) {
  let pointer: { id: number; x: number; y: number; distance: number } | undefined
  view.onpointerdown = e => {
    if (pointer) return
    view.focus()
    view.setPointerCapture(e.pointerId)
    pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, distance: 0 }
  }
  view.onpointermove = e => {
    if (pointer?.id !== e.pointerId) return
    const dx = e.clientX - pointer.x, dy = e.clientY - pointer.y
    pointer.distance += Math.hypot(dx, dy)
    pointer.x = e.clientX
    pointer.y = e.clientY
    if (pointer.distance > 2) input.drag(dx, dy)
  }
  view.onpointerup = e => {
    if (pointer?.id === e.pointerId && pointer.distance < 5) input.tap(e.clientX, e.clientY)
  }
  view.onlostpointercapture = () => { pointer = undefined }
  view.onwheel = e => {
    e.preventDefault()
    input.zoom(-Math.sign(e.deltaY) * .12)
  }

  const pad = element('move')
  const stick = pad.firstElementChild as HTMLElement
  const keys = new Set<string>()
  let right = 0, forward = 0
  let frame = 0, last = 0
  function tick(time: number) {
    const seconds = Math.min(.15, (time - last) / 1000)
    last = time
    const pressed = (a: string, b: string) => Number(keys.has(a) || keys.has(b))
    const vertical = forward + pressed('w', 'arrowup') - pressed('s', 'arrowdown')
    const horizontal = right + pressed('d', 'arrowright') - pressed('a', 'arrowleft')
    if (vertical || horizontal) input.move(vertical, horizontal, seconds)
    frame = keys.size || right || forward ? requestAnimationFrame(tick) : 0
  }
  function start() {
    if (frame) return
    last = performance.now()
    frame = requestAnimationFrame(tick)
  }
  function steer(e: PointerEvent) {
    const box = pad.getBoundingClientRect()
    const x = e.clientX - box.left - box.width / 2, y = e.clientY - box.top - box.height / 2
    const radius = box.width * .3
    const length = Math.max(radius, Math.hypot(x, y))
    right = x / length
    forward = -y / length
    stick.style.transform = 'translate(' + (right * radius) + 'px,' + (-forward * radius) + 'px)'
    start()
  }
  pad.onpointerdown = e => { pad.setPointerCapture(e.pointerId); steer(e) }
  pad.onpointermove = e => { if (pad.hasPointerCapture(e.pointerId)) steer(e) }
  function center() {
    forward = right = 0
    stick.style.transform = ''
  }
  pad.onlostpointercapture = center
  window.addEventListener('keydown', e => {
    const key = e.key.toLowerCase()
    if (!/^(w|a|s|d|arrowup|arrowdown|arrowleft|arrowright)$/.test(key) ||
        e.ctrlKey || e.metaKey || e.altKey || e.target instanceof HTMLSelectElement ||
        element<HTMLDialogElement>('notes').open) return
    e.preventDefault()
    keys.add(key)
    start()
  })
  window.addEventListener('keyup', e => keys.delete(e.key.toLowerCase()))
  window.addEventListener('blur', () => { keys.clear(); center() })
}
