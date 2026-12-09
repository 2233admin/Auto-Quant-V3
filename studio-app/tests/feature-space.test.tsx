import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { setLanguage } from '../src/i18n'
import {
  colorBuffer, drawable, FLAG, glowPass, highlightedIds, highlightFlags, neighbourSegments, positionBuffer,
  type CloudPalette, type FeatureSpacePublished,
} from '../src/pages/features/cloudModel'
import { NeighbourList } from '../src/pages/features/FeatureSpacePage'
// Produced by Core (autoquant.factor.feature_space.build_feature_space) from the test fixture; see the plan's Verification.
import fixture from './feature-space.fixture.json'

const space = fixture as unknown as FeatureSpacePublished
const core = space.query.neighbours.map((n) => n.index)

test('highlighted neighbour ids are exactly the Core neighbour ids', () => {
  assert.equal(core.length, 8)
  const flags = highlightFlags(space)
  assert.deepEqual(highlightedIds(flags), [...core].sort((a, b) => a - b))
  assert.equal(flags[space.query.index], FLAG.query)
  assert.equal(flags.filter((f) => f !== FLAG.plain).length, core.length + 1)
  // The glow pass uploads exactly the query bar and Core's neighbours.
  const ids = drawable(space)
  const glow = glowPass(space, ids)
  assert.deepEqual(glow.ids, [...core, space.query.index].sort((a, b) => a - b))
  assert.deepEqual([...glow.flags], glow.ids.map((id) => (id === space.query.index ? FLAG.query : FLAG.neighbour)))
  // One link per neighbour, from the query position to the neighbour position, in Core order.
  const links = neighbourSegments(space)
  assert.equal(links.length, core.length * 6)
  core.forEach((id, k) => assert.deepEqual([...links.slice(k * 6 + 3, k * 6 + 6)], (space.points.position[id] as number[]).map(Math.fround)))
})

test('buffers carry Core positions and the diverging label palette', () => {
  const ids = drawable(space)
  assert.ok(ids.every((id) => space.points.position[id].every((v) => typeof v === 'number')))
  assert.ok(!ids.includes(0), 'warm-up bars without features are not drawn')
  const positions = positionBuffer(space, ids)
  assert.deepEqual([...positions.slice(0, 3)], (space.points.position[ids[0]] as number[]).map(Math.fround))
  const palette: CloudPalette = { up: [1, 0, 0], down: [0, 1, 0], flat: [0.5, 0.5, 0.5], glow: [1, 1, 1], background: [0, 0, 0], text: [1, 1, 1] }
  const colors = colorBuffer(space, ids, palette)
  ids.forEach((id, k) => {
    const label = space.points.label[id]
    assert.deepEqual([...colors.slice(k * 3, k * 3 + 3)], (label === 1 ? palette.up : label === -1 ? palette.down : palette.flat).map(Math.fround))
  })
})

test('the no-WebGL neighbour list gives the same ids in both languages', () => {
  for (const language of ['en', 'zh'] as const) {
    setLanguage(language)
    const html = renderToStaticMarkup(<NeighbourList space={space} />)
    assert.match(html, new RegExp(`data-neighbour-ids="${core.join(',')}"`))
    assert.match(html, language === 'en' ? /Neighbours of bar 100/ : /K 线 100 的近邻/)
    assert.match(html, /reference-exact-lorentzian-knn-v1/)
  }
  setLanguage('en')
})
