import * as THREE from 'three'
import type { Entrance, Floor, View } from '../types.ts'
import { bounds } from '../walk.ts'

export function viewpoint([, x, z, targetX, targetZ]: View) {
  return { x, z, yaw: Math.atan2(x - targetX, z - targetZ), pitch: -.15 }
}

export type Pose = ReturnType<typeof viewpoint>

// The space outside the unit is only a camera approach. Proceed along the
// doorway normal until the validated landing, then hand off to free walking.
export function entranceView({ inward: [dx, dz], path }: Entrance, progress: number) {
  const [[x, z], [u, v]] = path
  const walk = THREE.MathUtils.smoothstep(progress, .2, 1)
  const distance = THREE.MathUtils.lerp(-6.6, Math.hypot(u - x, v - z), walk)
  const pose = {
    x: x + dx * distance, z: z + dz * distance,
    yaw: Math.atan2(-dx, -dz), pitch: THREE.MathUtils.lerp(-.23, -.12, walk)
  }
  const angle = THREE.MathUtils.smoothstep(progress, 0, .34) * Math.PI / 2
  return { pose, angle }
}

export function eyeCamera(pose: Pose, aspect: number) {
  const camera = new THREE.PerspectiveCamera(aspect >= 1.2 ? 68 : 78, aspect, .035, 180)
  camera.position.set(pose.x, 5.05, pose.z)
  camera.rotation.set(pose.pitch, pose.yaw, 0, 'YXZ')
  return camera
}

export function overhead(floor: Floor, aspect: number, azimuth: number, pitch: number, zoom: number) {
  const [, , width, depth] = bounds(floor)
  const x = width / 2, z = depth / 2
  const distance = 85
  const a = Math.abs(Math.cos(azimuth)), b = Math.abs(Math.sin(azimuth))
  const horizontal = width * a + depth * b
  const vertical = (width * b + depth * a) * Math.sin(pitch) + 8 * Math.cos(pitch)
  const h = Math.max(horizontal / aspect, vertical) * .5 / zoom
  const camera = new THREE.OrthographicCamera(-h * aspect, h * aspect, h, -h, .1, 170)
  camera.position.set(x + Math.sin(azimuth) * Math.cos(pitch) * distance,
    3 + Math.sin(pitch) * distance, z + Math.cos(azimuth) * Math.cos(pitch) * distance)
  camera.up.set(-Math.sin(azimuth) * Math.sin(pitch), Math.cos(pitch), -Math.cos(azimuth) * Math.sin(pitch))
  camera.lookAt(x, 3, z)
  return camera
}
