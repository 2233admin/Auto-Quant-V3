import { useEffect, useRef, useState } from 'react'
import {
  BufferAttribute, BufferGeometry, Color, LineBasicMaterial, LineSegments, PerspectiveCamera, Points, Raycaster, Scene,
  ShaderMaterial, Vector2, Vector3, WebGLRenderer, AdditiveBlending,
} from 'three'
import { uiText } from '../../i18n'
import {
  CAMERA_PRESETS, colorBuffer, drawable, glowPass, neighbourSegments, positionBuffer, readCloudPalette,
  type CameraPreset, type CloudPalette, type FeatureSpacePublished,
} from './cloudModel'

/* Round anti-aliased sprites (smoothstep edge), size attenuation and a depth fade toward the background. */
const VERTEX = /* glsl */ `
uniform float uSize;
uniform float uScale;
uniform float uNear;
uniform float uFar;
attribute vec3 aColor;
attribute float aFlag;
varying vec3 vColor;
varying float vFade;
varying float vFlag;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float grow = aFlag > 1.5 ? 3.2 : aFlag > 0.5 ? 2.6 : 1.0;
  gl_PointSize = max(1.5, uSize * grow * uScale / -mv.z);
  vFade = smoothstep(uNear, uFar, -mv.z);
  vColor = aColor;
  vFlag = aFlag;
  gl_Position = projectionMatrix * mv;
}`

const FRAGMENT = /* glsl */ `
uniform vec3 uBackground;
uniform vec3 uGlow;
uniform float uDim;
uniform float uHighlight;
varying vec3 vColor;
varying float vFade;
varying float vFlag;
void main() {
  float d = length(gl_PointCoord - 0.5);
  vec3 tone = mix(vColor, uBackground, vFade * 0.7);
  if (uHighlight > 0.5) {
    // Glow pass: a bright core in the label colour inside a soft halo.
    float core = 1.0 - smoothstep(0.17, 0.22, d);
    float halo = exp(-d * d * 22.0) * (vFlag > 1.5 ? 0.95 : 0.7);
    float alpha = max(core, halo);
    if (alpha < 0.02) discard;
    gl_FragColor = vec4(mix(uGlow, vColor, core), alpha);
    return;
  }
  float edge = 1.0 - smoothstep(0.42, 0.5, d);
  if (edge < 0.02) discard;
  gl_FragColor = vec4(tone, edge * uDim);
}`

type Spherical = { theta: number; phi: number; radius: number }

function material(palette: CloudPalette, highlight: boolean, ratio: number) {
  return new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: !highlight,
    depthTest: !highlight,
    blending: highlight ? AdditiveBlending : undefined,
    uniforms: {
      uSize: { value: 2.4 * ratio },
      uScale: { value: 3.0 },
      uNear: { value: 1.6 },
      uFar: { value: 5.2 },
      uBackground: { value: new Color(...palette.background) },
      uGlow: { value: new Color(...palette.glow) },
      uDim: { value: 1 },
      uHighlight: { value: highlight ? 1 : 0 },
    },
  })
}

type Bench = { frames: number[] }
declare global {
  interface Window { __aqCloudBench?: Bench }
}

export type Hovered = { index: number; x: number; y: number } | null

/**
 * three.js point cloud of one Run's Core feature space. Drag orbits, wheel zooms, a click picks a bar (the page asks Core
 * for that bar's neighbours). Rendering is on demand; preset moves animate only when Studio motion plays.
 */
export default function PointCloud({ space, preset, motion, onPick, onHover, onUnavailable }: {
  space: FeatureSpacePublished
  preset: CameraPreset
  motion: boolean
  onPick: (index: number) => void
  onHover: (hovered: Hovered) => void
  onUnavailable: () => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const api = useRef<{ render: () => void; orbit: Spherical; camera: PerspectiveCamera; animateTo: (to: Spherical) => void } | null>(null)
  const [ready, setReady] = useState(false)
  const motionRef = useRef(motion)
  motionRef.current = motion

  useEffect(() => {
    const el = host.current
    if (!el) return
    let renderer: WebGLRenderer
    try {
      renderer = new WebGLRenderer({ antialias: false, alpha: true, powerPreference: 'high-performance' })
    } catch {
      onUnavailable()
      return
    }
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    renderer.setPixelRatio(ratio)
    el.appendChild(renderer.domElement)
    renderer.domElement.setAttribute('aria-hidden', 'true')
    const palette = readCloudPalette(el)
    const scene = new Scene()
    const camera = new PerspectiveCamera(40, 1, 0.05, 50)
    const ids = drawable(space)
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(positionBuffer(space, ids), 3))
    geometry.setAttribute('aColor', new BufferAttribute(colorBuffer(space, ids, palette), 3))
    geometry.setAttribute('aFlag', new BufferAttribute(new Float32Array(ids.length), 1))
    const baseMaterial = material(palette, false, ratio)
    baseMaterial.uniforms.uDim.value = space.query.neighbours.length ? 0.55 : 0.9
    const cloud = new Points(geometry, baseMaterial)
    scene.add(cloud)
    // Glow pass: only the query bar and Core's neighbours, drawn on top.
    const marked = glowPass(space, ids)
    const glowGeometry = new BufferGeometry()
    glowGeometry.setAttribute('position', new BufferAttribute(positionBuffer(space, marked.ids), 3))
    glowGeometry.setAttribute('aColor', new BufferAttribute(colorBuffer(space, marked.ids, palette), 3))
    glowGeometry.setAttribute('aFlag', new BufferAttribute(marked.flags, 1))
    const glow = new Points(glowGeometry, material(palette, true, ratio))
    glow.renderOrder = 2
    scene.add(glow)
    const lineGeometry = new BufferGeometry()
    lineGeometry.setAttribute('position', new BufferAttribute(neighbourSegments(space), 3))
    const links = new LineSegments(lineGeometry, new LineBasicMaterial({ color: new Color(...palette.text), transparent: true, opacity: 0.55, depthTest: false }))
    links.renderOrder = 1
    scene.add(links)

    const orbit: Spherical = { ...CAMERA_PRESETS.iso }
    const place = () => {
      const s = Math.sin(orbit.phi)
      camera.position.set(orbit.radius * s * Math.sin(orbit.theta), orbit.radius * Math.cos(orbit.phi), orbit.radius * s * Math.cos(orbit.theta))
      camera.lookAt(new Vector3(0, 0, 0))
    }
    let frame = 0
    const render = () => {
      if (frame) return
      frame = requestAnimationFrame((now) => {
        frame = 0
        const started = performance.now()
        place()
        renderer.render(scene, camera)
        window.__aqCloudBench?.frames.push(now, performance.now() - started)
      })
    }
    const resize = () => {
      const { width, height } = el.getBoundingClientRect()
      renderer.setSize(Math.max(1, width), Math.max(1, height), true)
      camera.aspect = Math.max(1, width) / Math.max(1, height)
      camera.updateProjectionMatrix()
      render()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    let tween = 0
    const animateTo = (to: Spherical) => {
      cancelAnimationFrame(tween)
      if (!motionRef.current) { Object.assign(orbit, to); render(); return }
      const from = { ...orbit }, start = performance.now(), duration = 420
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / duration), e = 1 - (1 - t) ** 3
        orbit.theta = from.theta + (to.theta - from.theta) * e
        orbit.phi = from.phi + (to.phi - from.phi) * e
        orbit.radius = from.radius + (to.radius - from.radius) * e
        render()
        if (t < 1) tween = requestAnimationFrame(step)
      }
      tween = requestAnimationFrame(step)
    }

    // Orbit drag, wheel zoom, hover and click picking.
    const raycaster = new Raycaster()
    raycaster.params.Points = { threshold: 0.025 }
    const pointer = new Vector2()
    let drag: { x: number; y: number; moved: boolean; orbit: Spherical } | null = null
    const pick = (event: PointerEvent): number | null => {
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1)
      raycaster.setFromCamera(pointer, camera)
      const hit = raycaster.intersectObject(cloud)[0]
      return hit?.index !== undefined ? ids[hit.index] : null
    }
    const canvas = renderer.domElement
    const down = (event: PointerEvent) => { canvas.setPointerCapture(event.pointerId); cancelAnimationFrame(tween); drag = { x: event.clientX, y: event.clientY, moved: false, orbit: { ...orbit } } }
    let hoverFrame = 0
    const move = (event: PointerEvent) => {
      if (drag) {
        const dx = event.clientX - drag.x, dy = event.clientY - drag.y
        if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true
        orbit.theta = drag.orbit.theta - dx * 0.008
        orbit.phi = Math.min(Math.PI - 0.01, Math.max(0.01, drag.orbit.phi - dy * 0.008))
        render()
        return
      }
      if (hoverFrame) return
      hoverFrame = requestAnimationFrame(() => {
        hoverFrame = 0
        const index = pick(event)
        const rect = canvas.getBoundingClientRect()
        onHover(index === null ? null : { index, x: event.clientX - rect.left, y: event.clientY - rect.top })
      })
    }
    const up = (event: PointerEvent) => {
      if (drag && !drag.moved) { const index = pick(event); if (index !== null) onPick(index) }
      drag = null
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId)
    }
    const wheel = (event: WheelEvent) => { event.preventDefault(); orbit.radius = Math.min(9, Math.max(1.2, orbit.radius * (event.deltaY > 0 ? 1.1 : 1 / 1.1))); render() }
    const leave = () => onHover(null)
    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerup', up)
    canvas.addEventListener('pointercancel', up)
    canvas.addEventListener('pointerleave', leave)
    canvas.addEventListener('wheel', wheel, { passive: false })
    canvas.addEventListener('webglcontextlost', (event) => { event.preventDefault(); onUnavailable() })
    api.current = { render, orbit, camera, animateTo }
    resize()
    setReady(true)
    return () => {
      cancelAnimationFrame(frame); cancelAnimationFrame(tween); cancelAnimationFrame(hoverFrame)
      observer.disconnect()
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', up)
      canvas.removeEventListener('pointercancel', up)
      canvas.removeEventListener('pointerleave', leave)
      canvas.removeEventListener('wheel', wheel)
      geometry.dispose(); glowGeometry.dispose(); lineGeometry.dispose()
      baseMaterial.dispose(); (glow.material as ShaderMaterial).dispose(); (links.material as LineBasicMaterial).dispose()
      renderer.dispose()
      canvas.remove()
      api.current = null
    }
    // A new payload (another bar) rebuilds the scene; the callbacks are stable page handlers.
  }, [space]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (ready) api.current?.animateTo(CAMERA_PRESETS[preset])
  }, [preset, ready])

  return <div ref={host} className="fs-canvas" role="img" aria-label={uiText('Three-dimensional point cloud of feature vectors; the neighbour list below gives the same ids as text.')} />
}
