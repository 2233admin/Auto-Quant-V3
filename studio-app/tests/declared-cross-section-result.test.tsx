import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { ActionsProvider } from '../src/actions/ActionsContext'
import type { ProjectSnapshot } from '../src/api'
import { setLanguage } from '../src/i18n'
import { DeclaredCrossSectionPanel, RunBuildStrategy } from '../src/pages/DeclaredCrossSectionPanel'
import { FactorPage } from '../src/pages/Factor'
import { buildVerdict, FactorVerdict } from '../src/pages/FactorEvidence'
import { declaredCrossSectionStudy } from './declaredCrossSectionFixture'

for (const language of ['en', 'zh'] as const) {
  const chinese = language === 'zh'
  test(`declared evidence projects Core values, limits and permissions (${language})`, () => {
    setLanguage(language)
    try {
      const study = declaredCrossSectionStudy()
      const section = study.crossSection
      assert.ok(section?.status === 'available' && section.table)
      const split = section.splits.validation
      const copy = { ...section, declared: { ...section.declared, winsorize_tail_bps: 250 as const, min_listed_days: 60 }, splits: {
        ...section.splits, validation: { ...split, clippedLow: 4521, clippedHigh: 3107, barsBelowMinimum: 12, membership: { ...split.membership, coverage: null }, lossShare: 0.17491 },
        test: { ...split, observedCells: 99882345 },
      } }
      const html = renderToStaticMarkup(<DeclaredCrossSectionPanel study={{ ...study, protocol: { ...study.protocol, testRole: 'sealed' }, crossSection: copy }} />)
      for (const value of [section.table.name, section.table.source.name, section.table.coverage.start, section.table.coverage.end, copy.declared.universe!.name, copy.declared.neutralize!.groups]) assert.ok(html.includes(value), value)
      assert.ok(html.includes('title="' + section.table.sha256 + '"'))
      assert.ok(!html.includes('>' + section.table.sha256 + '<'))
      assert.match(html, chinese ? /每侧 2\.5%/ : /2\.5% per side/)
      assert.match(html, chinese ? /上市须满 60 个自然日/ : /minimum 60 calendar days/)
      assert.match(html, chinese ? /AutoQuant 不认证/ : /AutoQuant does not authenticate/)
      assert.match(html, chinese ? /协议计数，仅供诊断/ : /Protocol accounting, diagnostic only/)
      assert.match(html, chinese ? /不能作为独立验证/ : /not independent confirmation/)
      assert.match(html, />4521<\/td><td class="r">3107</)
      assert.match(html, chinese ? /<span title="0\.17491">17\.5%<\/span><\/td><td class="r">未上报</ : /<span title="0\.17491">17\.5%<\/span><\/td><td class="r">Not reported</)
      assert.doesNotMatch(html, /99882345/)
      for (const [reason, word] of [['declared-population-not-carried-to-portfolio', chinese ? '不沿用' : 'evaluation population'], ['declared-value-transform-not-carried-to-portfolio', chinese ? '不应用' : 'score transform']]) {
        const control = renderToStaticMarkup(<RunBuildStrategy projectId="sample" handoff={{ blocked: true, reason }} />)
        assert.match(control, /<button[^>]*disabled[^>]*aria-describedby=/)
        assert.ok(control.includes(word))
      }
    } finally { setLanguage('en') }
  })
  test(`absent, unreported, and bounded-empty evidence stay distinct (${language})`, () => {
    setLanguage(language)
    try {
      const study = declaredCrossSectionStudy()
      for (const crossSection of [undefined, { status: 'not-declared' as const }]) {
        const html = renderToStaticMarkup(<DeclaredCrossSectionPanel study={{ ...study, crossSection }} />)
        assert.match(html, chinese ? /未声明截面；每个交易日有数据的资产都参与评估。/ : /No cross-section was declared; every asset with data on a bar was evaluated\./)
        assert.doesNotMatch(html, /<section|<table/)
      }
      for (const status of ['unavailable', 'error'] as const) {
        assert.match(renderToStaticMarkup(<DeclaredCrossSectionPanel study={{ ...study, crossSection: { status, reason: 'Frozen table digest mismatch' } }} />), /Frozen table digest mismatch/)
      }
      const empty = renderToStaticMarkup(<DeclaredCrossSectionPanel study={{ ...study, splitOverlap: { status: 'available', entries: [], scannedRuns: 200, truncated: true, scanLimit: 200 } }} />)
      assert.match(empty, chinese ? /在已检查的运行中未发现重叠研究/ : /No overlapping Study was found in the Runs inspected/)
      assert.match(empty, chinese ? /200 次运行的上限/ : /limit of 200 Runs/)
      const unavailable = renderToStaticMarkup(<DeclaredCrossSectionPanel study={{ ...study, splitOverlap: { status: 'unavailable' } }} />)
      assert.match(unavailable, chinese ? /无法获取数据划分重叠记录/ : /Split overlap is unavailable/)
    } finally { setLanguage('en') }
  })
}

test('closing Portfolio transfer does not downgrade the positive Factor diagnosis or bypass its adjustment', () => {
  const base = { ...declaredCrossSectionStudy(), horizonProfile: [], summary: {}, factorQualification: { available: true, diagnosis: { stage: 'decision-signal-positive', explanation: 'Positive validation evidence.', qualifiesForPortfolio: false } } }
  const positive = buildVerdict(base, undefined)
  assert.equal(positive.verdict, 'pass')
  assert.equal(positive.reasons[0].tone, 'good')
  assert.equal(buildVerdict(base, { passes: false } as Parameters<typeof buildVerdict>[1]).verdict, 'inconclusive')
  const risk = { ...base.factorQualification.diagnosis, stage: 'risk-forecast-positive' }
  assert.equal(buildVerdict({ ...base, factorQualification: { available: true, diagnosis: risk } }, undefined).verdict, 'inconclusive')
})

test('a Factor verdict without a published diagnosis explains what is missing and names its source field', () => {
  const study = { ...declaredCrossSectionStudy(), factorQualification: { available: false } }
  const html = renderToStaticMarkup(<FactorVerdict study={study} adjustment={undefined} />)
  assert.match(html, /Inconclusive/)
  assert.match(html, /no validation summary published/)
  assert.match(html, /no Factor qualification, so there is no server verdict/)
  assert.match(html, /factorQualification\.diagnosis/)
  assert.doesNotMatch(html, />Supported<|rank IC [+-]?0\.000/)
})

test('the inline Factor page retains the specific evidence-reader failure', () => {
  const project = { id: 'refused', runs: [], factorExplorer: null, diagnostics: [{ category: 'factor-explorer:example', code: 'factor.cross-section', message: 'Membership count mismatch on 2024-03-01' }] } as unknown as ProjectSnapshot
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { hash: '', search: '' } } })
  try {
    const html = renderToStaticMarkup(<ActionsProvider workspace={null} routeKey="factor" go={() => {}} refresh={() => {}}><FactorPage project={project} /></ActionsProvider>)
    assert.match(html, /Membership count mismatch on 2024-03-01/)
    assert.doesNotMatch(html, /Run the Factor Study/)
  } finally { if (previous) Object.defineProperty(globalThis, 'window', previous); else delete (globalThis as { window?: unknown }).window }
})
