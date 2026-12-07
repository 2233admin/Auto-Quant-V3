import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { when } from '../src/format'
import { GroupPlot, GroupTable } from '../src/pages/GroupReturn'
import { TearCrossSectionView } from '../src/pages/TearCrossSection'
import { TearGroupPlot, TearGroupTable } from '../src/pages/TearGroupHero'
import type { TearPoint } from '../src/pages/tearSheetTypes'
import type { FactorCumulativePoint } from '../src/api'
import { crossSection } from './tearSheetFixture'

/** Zones east and west of UTC: a bar time read as browser-local would land on the wrong side of midnight in one of them. */
const ZONES = ['Asia/Shanghai', 'America/New_York']

/** Run `body` with the process time zone set to `zone`; Node re-reads TZ when it is assigned. */
function inZone(zone: string, body: () => void) {
  const before = process.env.TZ
  process.env.TZ = zone
  try {
    // The zone really is off UTC here, so the test cannot pass by running on a UTC machine.
    assert.notEqual(new Date('2024-03-29T00:00:00').getTimezoneOffset(), 0, zone)
    body()
  } finally {
    if (before === undefined) delete process.env.TZ
    else process.env.TZ = before
  }
}

/** Core publishes a bar time as `Timestamp.isoformat()` of a tz-naive index: a date-time with no offset. */
const naive = (day: string) => `${day}T00:00:00`
const tearRow = (timestamp: string): TearPoint => ({
  timestamp, groupReturns: [0, 0, 0, 0, 0], groupSizes: [1, 1, 1, 1, 1], turnover: [null, null, null, null, null], gross: 0, net: null, tradedNotional: 2,
  groupCumulative: [1, 1, 1, 1, 1], grossCumulative: 1, netCumulative: null,
})
const axisEnds = (svg: string) => [...svg.matchAll(/<text[^>]*class="ax faint"[^>]*>([^<]*)<\/text>/g)].map(m => m[1])
const tableDates = (html: string) => [...html.matchAll(/<tr><td class="mono">([^<]*)<\/td>/g)].map(m => m[1])

test('the formatter reads an offset-less timestamp as UTC in every zone', () => {
  for (const zone of ZONES) inZone(zone, () => {
    assert.equal(when('2024-03-29T00:00:00'), '2024-03-29 00:00', zone)
    assert.equal(when('2024-03-29T23:30:00.000'), '2024-03-29 23:30', zone)
    // Forms that already name their clock keep it.
    assert.equal(when('2024-03-29'), '2024-03-29 00:00', zone)
    assert.equal(when('2024-03-29T15:00:00Z'), '2024-03-29 15:00', zone)
    assert.equal(when('2024-03-29T15:00:00+08:00'), '2024-03-29 07:00', zone)
    assert.equal(when('not a time'), 'not a time', zone)
  })
})

test('the latest cross-section names the published bar, not the bar shifted by the browser offset', () => {
  for (const zone of ZONES) inZone(zone, () => {
    const html = renderToStaticMarkup(<TearCrossSectionView cross={{ ...crossSection(), timestamp: naive('2024-03-29') }} showAll={false} />)
    assert.match(html, /Bar \(UTC\) <span class="mono">2024-03-29 00:00<\/span>/, zone)
  })
})

test('the N-group hero axis ends, readout dates and data table agree on the published dates', () => {
  const rows = ['2024-02-01', '2024-02-02', '2024-02-05'].map(d => tearRow(naive(d)))
  for (const zone of ZONES) inZone(zone, () => {
    const svg = renderToStaticMarkup(<TearGroupPlot rows={rows} quantiles={5} split="validation" spreadName="Long-short gross" width={600} height={260} label="Groups" />)
    assert.deepEqual(axisEnds(svg), ['2024-02-01', '2024-02-05'], zone)
    assert.deepEqual(tableDates(renderToStaticMarkup(<TearGroupTable rows={rows} quantiles={5} spreadName="Long-short gross" />)), ['2024-02-01', '2024-02-02', '2024-02-05'], zone)
  })
})

test('the three-group hero axis ends agree with its data table', () => {
  const points = ['2024-02-01', '2024-02-02', '2024-02-05'].map((d): FactorCumulativePoint => ({ timestamp: naive(d), split: 'validation', high: 1.1, middle: 1, low: 0.9, spread: 1.2 }) as FactorCumulativePoint)
  for (const zone of ZONES) inZone(zone, () => {
    const svg = renderToStaticMarkup(<GroupPlot points={points} width={600} height={260} label="Groups" />)
    assert.deepEqual(axisEnds(svg), ['2024-02-01', '2024-02-05'], zone)
    assert.deepEqual(tableDates(renderToStaticMarkup(<GroupTable points={points} />)), ['2024-02-01', '2024-02-02', '2024-02-05'], zone)
  })
})
