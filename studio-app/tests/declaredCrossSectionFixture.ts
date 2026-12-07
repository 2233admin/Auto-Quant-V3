import type { CrossSectionDeclaration, FactorDiagnostics, FactorSplit } from '../src/api'

/** A daily, three-split read model in the shape returned by load_cross_section and load_factor_diagnostics. */
export function declaredCrossSectionStudy() {
  const window = { start: '2024-01-01', end: '2024-04-29' }
  const universe = 'regional-roster'
  const groups = 'industry'
  const tableRef = { path: 'strategies/factor-cross-section.json', sha256: 'a412bc67'.repeat(8) }
  const declared = {
    method: 'declared-cross-section-v1' as const, table: tableRef,
    universe: { name: universe, coverage: 'partial' as const, membership: 'changes-in-window' as const },
    exclude: ['limit-locked', 'newly-listed', 'one-price-bar', 'special-treatment', 'suspended'],
    min_listed_days: 180, winsorize_tail_bps: 250, neutralize: { groups },
  } satisfies CrossSectionDeclaration
  const assets = Array.from({ length: 16 }, (_, index) => `A${String(index + 1).padStart(2, '0')}`)
  const barColumns = ['timestamp', 'split', 'observed', 'notMember', 'suspended', 'specialTreatment', 'limitLocked', 'newlyListed', 'onePriceBar', 'candidateMissing', 'unlabelled', 'smallGroup', 'belowMinimum', 'evaluated', 'paired', 'tableMembers', 'coveredMembers', 'clippedLow', 'clippedHigh', 'tied', 'tieCut', 'zeroed', 'exitBarFlagged']
  // The last date of each split is purged at horizon one. An off-panel member joins on March 13.
  // On March 14 four extra missing candidate values leave only three names; the whole bar is dropped.
  const bars = Array.from({ length: 120 }, (_, day): [string, FactorSplit | 'purged', ...number[]] => {
    const date = new Date(Date.UTC(2024, 0, day + 1)).toISOString().slice(0, 10)
    const split = day === 71 || day === 95 || day === 119 ? 'purged' : day < 72 ? 'train' : day < 96 ? 'validation' : 'test'
    const members = day < 72 ? 16 : 17
    if (day === 73) return [date, split, 16, 1, 1, 1, 1, 1, 1, 5, 1, 1, 3, 0, 0, members, 15, 0, 0, 0, 0, 0, 0]
    return [date, split, 16, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 7, day === 119 ? 0 : 7, members, 15, 1, 0, day === 119 ? 0 : 4, day === 119 ? 0 : 1, 2, 0]
  })
  const splits = {
    train: {
      bars: 71, barsEvaluated: 71, barsBelowMinimum: 0, observedCells: 1136,
      removed: { notMember: 71, suspended: 71, specialTreatment: 71, limitLocked: 71, newlyListed: 71, onePriceBar: 71, candidateMissing: 71, unlabelled: 71, smallGroup: 71, belowMinimum: 0 },
      evaluatedCells: 497, pairedCells: 497, lossShare: 0.5625,
      membership: { tableMemberCells: 1136, coveredMemberCells: 1065, coverage: 0.9375 },
      clippedLow: 71, clippedHigh: 0, tied: 284, tieCutBars: 71, zeroed: 142, exitBarFlagged: 0,
    },
    validation: {
      bars: 23, barsEvaluated: 22, barsBelowMinimum: 1, observedCells: 368,
      removed: { notMember: 23, suspended: 23, specialTreatment: 23, limitLocked: 23, newlyListed: 23, onePriceBar: 23, candidateMissing: 27, unlabelled: 23, smallGroup: 23, belowMinimum: 3 },
      evaluatedCells: 154, pairedCells: 154, lossShare: 0.5815217391304348,
      membership: { tableMemberCells: 391, coveredMemberCells: 345, coverage: 0.8823529411764706 },
      clippedLow: 22, clippedHigh: 0, tied: 88, tieCutBars: 22, zeroed: 44, exitBarFlagged: 0,
    },
    test: {
      bars: 23, barsEvaluated: 23, barsBelowMinimum: 0, observedCells: 368,
      removed: { notMember: 23, suspended: 23, specialTreatment: 23, limitLocked: 23, newlyListed: 23, onePriceBar: 23, candidateMissing: 23, unlabelled: 23, smallGroup: 23, belowMinimum: 0 },
      evaluatedCells: 161, pairedCells: 161, lossShare: 0.5625,
      membership: { tableMemberCells: 391, coveredMemberCells: 345, coverage: 0.8823529411764706 },
      clippedLow: 23, clippedHigh: 0, tied: 92, tieCutBars: 23, zeroed: 46, exitBarFlagged: 0,
    },
  }
  const crossSection = {
    status: 'available' as const, method: declared.method, declared,
    authority: 'protocol-accounting; counts are diagnostic-only',
    order: ['membership', 'status', 'listing-age', 'one-price-bar', 'candidate-missing', 'group-label', 'group-size', 'minimum-names', 'robust-centre', 'group-demean', 'final-clip'],
    constants: { minimumNames: 4, minimumGroupNames: 2, relativeZeroTolerance: 1e-12 },
    statusBar: 'signal-bar-equals-entry-bar-close-to-close', components: 'eligibility-mask-only-raw-values',
    tieAccounting: 'primary-horizon-undelayed-paired-set', population: { datasetAssets: 16, predictionAssets: 16 },
    table: {
      ...tableRef, name: 'Dated regional roster', coverage: window, authenticated: false as const,
      source: { name: 'Research desk archive', retrievedAt: '2024-04-30', sourceUri: 'urn:test:regional-roster', terms: 'Synthetic fixture' },
      universe: { name: universe, coverage: window, changesInWindow: 1, snapshotDates: ['2024-01-01', '2024-03-13'] },
      groups: { name: groups, coverage: window, changesInWindow: 0, asOf: '2024-01-01' },
      status: { suspended: { coverage: window }, 'special-treatment': { coverage: window }, 'limit-locked': { coverage: window } },
    },
    limits: ['caller-supplied-not-authenticated', 'candidate-context-includes-non-members', 'candidate-process-can-read-table', 'membership-held-constant-between-snapshots', 'group-labels-constant-in-window', 'partial-universe-coverage', 'one-price-bar-is-not-a-limit-test', 'suspended-rule-needs-observed-rows'],
    splits, barColumns, bars,
  }
  const splitOverlap = {
    status: 'available' as const, scanLimit: 200, scannedRuns: 1, truncated: false,
    assetMatching: 'exact-symbol-string', scope: 'this-workspace-only', authority: 'diagnostic-only',
    entries: [{ projectId: 'earlier-project', studyId: 'earlier-study', window: { start: '2024-01-01', end: '2024-05-31' }, sharedAssetCount: 12, totalAssetCount: 18, selectionOverlapsEarlierTest: false, testOverlapsEarlierSelection: true, familyId: 'family-earlier', sameFamily: false }],
  }
  return {
    run: { id: 'declared-run', studyId: 'declared-study', startedAt: '2024-07-01T12:00:00Z', completedAt: '2024-07-01T12:01:00Z' },
    dataset: { id: 'regional-daily', version: '1', universe: assets, timeRange: window, baseInterval: '1d' },
    predictionUniverse: { evaluationMode: 'cross-sectional', predictionAssets: assets },
    factorOutcome: { kind: 'forward-return', label: 'Forward return', targetSemantics: 'Close-to-close forward return.', scoreDirection: 'higher-factor-predicts-higher-outcome' },
    protocol: {
      selectionSplit: 'validation', testRole: 'visible-diagnostic', testEntersSelection: false, primaryHorizon: 1, horizons: [1], semantics: {},
      splits: { method: 'chronological', candidateDependent: false, targetCrossesBoundary: false,
        splits: { train: { start: window.start, end: '2024-03-12', rows: 72, role: 'train' }, validation: { start: '2024-03-13', end: '2024-04-05', rows: 24, role: 'selection' }, test: { start: '2024-04-06', end: window.end, rows: 24, role: 'diagnostic' } },
        horizons: { '1': { train: { purgedBoundaryRows: 1, eligibleSignalRows: 71 }, validation: { purgedBoundaryRows: 1, eligibleSignalRows: 23 }, test: { purgedBoundaryRows: 1, eligibleSignalRows: 23 } } },
      },
    },
    summary: {}, inputAvailability: { available: true }, factorQualification: { available: true, diagnosis: { qualifiesForPortfolio: false } },
    horizonProfile: [], quantileEvidence: { status: 'available', evaluationMode: 'cross-sectional', reason: null, reasonCode: null, artifactRows: 120 },
    quantileSummary: [], icPath: { totalRows: 0, sampledRows: 0, sampling: 'none', points: [] }, warning: '',
    crossSection, portfolioHandoff: { blocked: true, reason: 'declared-value-transform-not-carried-to-portfolio' }, splitOverlap,
  } satisfies FactorDiagnostics
}
