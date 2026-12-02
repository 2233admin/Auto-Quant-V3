/**
 * Feature-space read model (GET /api/v1/run-feature-space, `aq run feature-space --json`) and the pure buffers the
 * three.js renderer draws. Core chose every number: positions, labels and the neighbour ids. The highlight buffer is
 * built only from `query.neighbours`, so the drawn neighbours are exactly Core's.
 */

export type FeaturePoint = { index: number; time: number; distance: number; label: number | null }

export type FeatureSpacePublished = {
  schemaVersion: number
  kind: 'autoquant-run-feature-space'
  status: 'published'
  projectId: string
  runId: string
  asset: string
  assets: string[]
  testVisible: boolean
  source: { kind: string; path: string; sha256: string }
  features: { id: string; label: string }[]
  placement: { method: string; scale: string }
  label: { horizonBars: number; meaning: string }
  neighbourSearch: { id: string; k: number; labelHorizonBars: number; maxBarsBack: number; eligibility: string; distance: string }
  points: { count: number; time: number[]; label: (number | null)[]; vectors: (number | null)[][]; position: (number | null)[][] }
  query: { index: number; time: number; label: number | null; neighbours: FeaturePoint[] }
}

export type FeatureSpace =
  | FeatureSpacePublished
  | { schemaVersion: number; kind: 'autoquant-run-feature-space'; status: 'not-published'; projectId: string; runId: string; asset: string | null; reason: string }

export const FLAG = { plain: 0, neighbour: 1, query: 2 } as const

/** Per-point highlight flag: 2 for the requested bar, 1 for each Core neighbour, 0 otherwise. */
export function highlightFlags(space: FeatureSpacePublished): Float32Array {
  const flags = new Float32Array(space.points.count)
  for (const n of space.query.neighbours) flags[n.index] = FLAG.neighbour
  flags[space.query.index] = FLAG.query
  return flags
}

/** Drawable ids that go to the glow pass (the query bar and Core's neighbours), with their flags. */
export function glowPass(space: FeatureSpacePublished, ids: number[]): { ids: number[]; flags: Float32Array } {
  const flags = highlightFlags(space)
  const marked = ids.filter((id) => flags[id] > 0)
  return { ids: marked, flags: Float32Array.from(marked, (id) => flags[id]) }
}

/** The ids the renderer glows as neighbours, read back from the buffer it uploads. */
export function highlightedIds(flags: Float32Array): number[] {
  const ids: number[] = []
  flags.forEach((flag, i) => { if (flag === FLAG.neighbour) ids.push(i) })
  return ids
}

const finite3 = (p: (number | null)[] | undefined): p is [number, number, number] => !!p && p.length === 3 && p.every((v) => typeof v === 'number' && Number.isFinite(v))

/** Points with a Core position; warm-up bars without features have none and are not drawn. */
export function drawable(space: FeatureSpacePublished): number[] {
  const out: number[] = []
  space.points.position.forEach((p, i) => { if (finite3(p)) out.push(i) })
  return out
}

export function positionBuffer(space: FeatureSpacePublished, ids: number[]): Float32Array {
  const buffer = new Float32Array(ids.length * 3)
  ids.forEach((id, k) => buffer.set(space.points.position[id] as number[], k * 3))
  return buffer
}

export type Rgb = [number, number, number]
export type CloudPalette = { up: Rgb; down: Rgb; flat: Rgb; glow: Rgb; background: Rgb; text: Rgb }

/** Diverging label palette: up and down from the sign pair, flat or unknown from the muted tone. */
export function colorBuffer(space: FeatureSpacePublished, ids: number[], palette: CloudPalette): Float32Array {
  const buffer = new Float32Array(ids.length * 3)
  ids.forEach((id, k) => {
    const label = space.points.label[id]
    buffer.set(label === 1 ? palette.up : label === -1 ? palette.down : palette.flat, k * 3)
  })
  return buffer
}

/** Query-to-neighbour line pairs, in Core order. */
export function neighbourSegments(space: FeatureSpacePublished): Float32Array {
  const from = space.points.position[space.query.index]
  const pairs = space.query.neighbours.filter((n) => finite3(space.points.position[n.index]))
  if (!finite3(from)) return new Float32Array(0)
  const buffer = new Float32Array(pairs.length * 6)
  pairs.forEach((n, k) => { buffer.set(from, k * 6); buffer.set(space.points.position[n.index] as number[], k * 6 + 3) })
  return buffer
}

export const CAMERA_PRESETS = {
  iso: { theta: Math.PI / 4, phi: Math.PI / 3, radius: 2.8 },
  front: { theta: 0, phi: Math.PI / 2, radius: 3.2 },
  top: { theta: 0, phi: 0.0001, radius: 3.2 },
  side: { theta: Math.PI / 2, phi: Math.PI / 2, radius: 3.2 },
} as const
export type CameraPreset = keyof typeof CAMERA_PRESETS

export function hexToRgb(value: string, fallback: Rgb): Rgb {
  const m = /^#?([0-9a-f]{6})$/i.exec(value.trim())
  if (!m) return fallback
  const n = parseInt(m[1], 16)
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

export function readCloudPalette(element: Element): CloudPalette {
  const style = getComputedStyle(element)
  const v = (name: string) => style.getPropertyValue(name)
  return {
    up: hexToRgb(v('--sign-positive'), [0.88, 0.42, 0.51]),
    down: hexToRgb(v('--sign-negative'), [0.36, 0.82, 0.63]),
    flat: hexToRgb(v('--muted'), [0.6, 0.6, 0.6]),
    glow: hexToRgb(v('--signal-graphic'), [1, 1, 1]),
    background: hexToRgb(v('--raised'), [0.07, 0.07, 0.07]),
    text: hexToRgb(v('--text'), [0.93, 0.93, 0.93]),
  }
}
