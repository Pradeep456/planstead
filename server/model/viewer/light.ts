import * as THREE from 'three'
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js'
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js'

// Apply contact shading once the camera is still. The colour pass keeps the
// canvas's native antialiasing, even on slow software WebGL implementations.
export function contactShadows(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
  let pass: GTAOPass | undefined
  let overlay: FullScreenQuad
  const size = new THREE.Vector2()
  return (camera: THREE.PerspectiveCamera | THREE.OrthographicCamera) => {
    if (!renderer.extensions.has('EXT_color_buffer_float')) return
    renderer.getDrawingBufferSize(size)
    const scale = Math.min(1, 1130 / Math.max(size.x, size.y))
    const w = Math.round(size.x * scale), h = Math.round(size.y * scale)
    if (!pass || pass.camera.type !== camera.type) {
      pass?.blendMaterial.dispose()
      pass?.gtaoMaterial.dispose()
      pass?.dispose()
      pass = new GTAOPass(scene, camera, w, h)
      pass.output = GTAOPass.OUTPUT.Off
      pass.updateGtaoMaterial({ radius: 1.95, thickness: 1.55, distanceExponent: 1.7, scale: 1.26, samples: 16 })
      pass.updatePdMaterial({ radius: 6, samples: 12 })
      pass.blendMaterial.uniforms.intensity.value = .72
      pass.blendMaterial.uniforms.tDiffuse.value = pass.gtaoMap
      overlay = new FullScreenQuad(pass.blendMaterial)
    }
    pass.camera = camera
    if (pass.width !== w || pass.height !== h) pass.setSize(w, h)
    pass.render(renderer, pass.pdRenderTarget, pass.gtaoRenderTarget, 0, false)
    renderer.setRenderTarget(null)
    renderer.autoClear = false
    overlay.render(renderer)
    renderer.autoClear = true
  }
}
