import { useId, useState } from 'react'
import { ActionHttpError } from '../actions/client'
import { CopyButton } from '../actions/CopyButton'
import { uiTemplate, uiText } from '../i18n'
import { BarsPerYearField, parseBarsPerYear } from './BarsPerYearField'
import { QuantileSelect } from './QuantileSelect'
import { closeInput, defaultAnalysis, inputClose, withoutTable, type AnalysisDraft, type CreationProtocol, type Exclusion, type StagedTable } from './ideaEditor'
import { DeclarationSummary, ruleLabels } from './DeclarationSummary'

const composeCommand = 'aq-python .agents/skills/package-autoquant-cross-section-table/scripts/compose_table.py --manifest staging/table-inputs.json --output staging/cross-section-tables/factor-cross-section.json'
const checkCommand = 'aq data table check staging/cross-section-tables/factor-cross-section.json --json'

export function analysisError(error: unknown): string {
  if (!(error instanceof ActionHttpError) || !error.issues.length) return error instanceof Error ? error.message : String(error)
  return error.issues.map(({ code = '', path = '', message }) => {
    const field = /window|^(start|end)$/.test(path) || code.includes('window') ? uiText('Analysis window')
      : /listed/.test(path + code) ? uiText('Listing age') : /neutralize|groups/.test(path) ? uiText('Group demeaning')
      : /universe|coverage|membership|static/.test(path + code) ? uiText('Universe')
      : /exclude/.test(path) ? uiText('Exclusions') : /table|hash|dependency/.test(path + code) ? uiText('Staged cross-section table') : uiText('Analysis parameters')
    const advice = code.endsWith('-static') ? uiText('Allow constant membership only if you accept the survivorship risk.')
      : code.endsWith('-breadth') ? uiText('Too few eligible bars remain in at least one split. Review the population, exclusions and window.')
      : code.endsWith('-judge') ? uiText('Create a new Project with a Judge that supports declarations.')
      : code.endsWith('-coverage') ? uiText('Check missing members or explicitly declare a dataset subset.')
      : code.endsWith('-mode') ? uiText('A declaration requires cross-sectional evaluation with at least four prediction assets.')
      : code === 'intake.window-date' ? uiText('Enter a calendar date in YYYY-MM-DD format.')
      : code === 'intake.window-unsupported' || code.endsWith('-daily') ? uiText('Only daily V1 or V4 Factor Lab packages support this setting.')
      : code === 'intake.cross-section-window' ? uiText('Every selected table section must cover the entire Study window.')
      : code.endsWith('-symbols') ? uiText('Check that the table identifiers and dated membership match the dataset and prediction assets.')
      : code.endsWith('-hash') || code.endsWith('-membership') ? uiText('Reload the staged table and verify its current contents before binding.')
      : code.endsWith('-table') || code.endsWith('-dependency') ? uiText('Select a valid staged table containing each declared section.')
      : code.endsWith('-listed-days') ? uiText('Select a listing age only with the newly listed exclusion.')
      : code.endsWith('-claim') ? uiText('Known-style validation cannot use score transforms.')
      : code.endsWith('-universe') ? uiText('Larger universes exceed the tested limit of 256 dataset assets per declaration.')
      : uiText('Review this field against the Core diagnostic.')
    return `${field}: ${advice}\n${code} · ${path}: ${message ?? ''}`
  }).join('\n')
}

export function zeroExclusions(draft: AnalysisDraft, result: CreationProtocol, discovery = false) {
  const preview = result.crossSectionPreview
  const counts = discovery && draft.table ? preview?.tables.find(t => t.path === draft.table)?.exclusions : preview?.exclusions
  return draft.exclude.filter(r => counts?.[r] === 0)
}

export function useAnalysisForm() {
  const [value, setValue] = useState(defaultAnalysis)
  const [inventory, setInventory] = useState<CreationProtocol['crossSectionPreview']>()
  const [countThreshold, setCountThreshold] = useState<number>()
  const change = (next: AnalysisDraft) => {
    if (next.start !== value.start || next.end !== value.end) setInventory(undefined)
    setValue(next)
  }
  const reset = () => { setInventory(undefined); setValue(defaultAnalysis) }
  const receive = (result: CreationProtocol, discovery: boolean) => {
    setInventory(result.crossSectionPreview)
    setCountThreshold(!discovery && value.exclude.includes('newly-listed') ? value.listedDays : undefined)
    if (value.table && !result.crossSectionPreview?.tables.some(t => t.path === value.table)) {
      setValue(withoutTable(value)); throw new Error(uiText('The selected table is no longer available. Review the declaration before continuing.'))
    }
    const zero = zeroExclusions(value, result, discovery)
    if (zero.length) {
      setValue({ ...value, exclude: value.exclude.filter(r => !zero.includes(r)) })
      throw new Error(uiTemplate('Core found zero removable cells for: {0}. These rules were deselected. Review the parameters and preview again.', [zero.map(r => uiText(ruleLabels[r])).join(', ')]))
    }
  }
  return { value, change, reset, inventory, countThreshold, receive, bars: parseBarsPerYear(value.barsPerYear) }
}

function StageInstructions() {
  return <details className="apreview"><summary>{uiText('Stage a cross-section table')}</summary>
    <p>{uiText('From the Workspace, create the staging/cross-section-tables directory and prepare staging/table-inputs.json with your CSV paths. The bundled Skill below writes a new table; choose an unused output filename.')}</p>
    <code translate="no">package-autoquant-cross-section-table</code><pre className="cmd mono" translate="no">{composeCommand}</pre>
    <CopyButton text={composeCommand} label={uiText('Copy command')} />
    <p>{uiText('Validate the staged file without changing it:')}</p><pre className="cmd mono" translate="no">{checkCommand}</pre>
  </details>
}

function NotOffered() {
  return <details><summary>{uiText('Not offered here')}</summary><ul>
    <li>{uiText('Z-score standardization does not change ranks or groups.')}</li>
    <li>{uiText('MAD and sigma winsorizing use continuous parameters without a bound on ties.')}</li>
    <li>{uiText('Style or size neutralization needs point-in-time exposures.')}</li>
    <li>{uiText('Larger universes exceed the tested limit of 256 dataset assets per declaration.')}</li>
    <li>{uiText('Direction is fixed. To test the opposite direction, negate the factor in a new idea.')}</li>
    <li>{uiText('There is no separate rebalance period: each bar is evaluated and the forward horizon sets the overlapping outcome length.')}</li>
  </ul></details>
}

function TableHeader({ table }: { table: NonNullable<CreationProtocol['table']> }) {
  return <>{uiTemplate('Table: {0} · Source: {1}', [table.name, table.source.name])}<br />
    {uiTemplate('Retrieved: {0} · Coverage: {1}', [table.source.retrievedAt, `${table.coverage.start} – ${table.coverage.end}`])}</>
}

function TableFacts({ table }: { table: StagedTable }) {
  const sections = [Object.keys(table.universes).length > 0 && uiText('Universes'), Object.keys(table.status).length > 0 && uiText('Trading status'),
    table.hasListingDates && uiText('Listing dates'), Object.keys(table.groups).length > 0 && uiText('Label sets')].filter(Boolean)
  return <details><summary>{uiText('Core table preview')} · <TableHeader table={table} /><br />{uiTemplate('Sections: {0}', [sections.join(', ')])}</summary>
    <p>{table.path}</p><code translate="no">{table.sha256}</code>
    {([['Universe', table.universes], ['Exclusions', table.status], ['Group demeaning', table.groups]] as const).map(([kind, sections]) => Object.entries(sections).map(([name, s]) => <p key={`${kind}/${name}`}>
      {uiText(kind)} · {kind === 'Exclusions' ? uiText(ruleLabels[name as Exclusion]) : name} · {s.coverage.start} – {s.coverage.end}<br />{uiTemplate('Matched assets: {0}. Interval changes: {1}. Observed cells removed: {2}.', [s.matchedAssets.join(', ') || '—', s.changesInWindow, s.observedCellsRemoved])}</p>))}
  </details>
}

/** `windowLines` false leaves the requested and effective windows to the caller. */
export function PreviewWindow({ result, windowLines = true }: { result: CreationProtocol; windowLines?: boolean }) {
  const { requestedWindow, effectiveWindow, crossSection, table } = result
  return <div>{windowLines && effectiveWindow && <p>{uiText('Requested window')}: {requestedWindow ? `${requestedWindow.start ?? '—'} – ${requestedWindow.end ?? '—'}` : uiText('Not set: the whole dataset is used')}<br />
    {uiText('Effective window')}: {effectiveWindow.start} – {effectiveWindow.end}</p>}
    {crossSection ? <DeclarationSummary declaration={crossSection} /> : <p className="small muted">{requestedWindow ? uiText('No exclusions in this window.') : uiText('The whole dataset is used with no exclusions.')}</p>}
    {table && <p><TableHeader table={table} /><br /><code>{uiTemplate('Fingerprint: {0}', [table.sha256.slice(0, 12)])}</code></p>}</div>
}

type Props = {
  value: AnalysisDraft; inventory?: CreationProtocol['crossSectionPreview']; countThreshold?: number
  onChange: (value: AnalysisDraft) => void; onInspect: () => void; inspectReason: string | null; daily?: boolean
  /** The chosen package's group counts and, when groups are unsupported, the server's reason (see `QuantileSelect`). */
  groups?: { choices?: readonly number[] | null; reason?: string | null }
  /**
   * The analysis window on its own: `utc` takes UTC date and time (sent as Core's UTC closes), `reason` disables it.
   * Absent, the window follows `daily` like the cross-section settings.
   */
  windowField?: { utc: boolean; reason: string | null }
}
export function AnalysisParameters({ value: v, inventory, countThreshold, onChange, onInspect, inspectReason, daily = true, groups, windowField }: Props) {
  const coverageName = useId()
  const set = (patch: Partial<AnalysisDraft>) => onChange({ ...v, ...patch })
  const table = inventory?.tables.find(t => t.path === v.table)
  const selectedUniverse = table?.universes[v.universe]
  const unsupported = !daily ? uiText('Only daily V1 or V4 Factor Lab packages support this setting.') : ''
  const windowReason = windowField ? windowField.reason ?? '' : unsupported
  const utc = !!windowField?.utc
  const needTable = unsupported || (!table ? uiText('Choose a staged cross-section table first.') : '')
  const tableReason = unsupported || (!inventory ? uiText('Load the Core preview to see staged tables.') : !inventory.tables.length ? uiText('Core found no usable staged cross-section tables.') : '')
  const groupReason = needTable || (!Object.keys(table?.groups ?? {}).length ? uiText('This table contains no label sets.') : '')
  const universeReason = needTable || (!Object.keys(table?.universes ?? {}).length ? uiText('This table contains no named universes.') : '')
  const listedReason = needTable || (!table?.hasListingDates ? uiText('This table contains no listing dates.') : '')
  const why = (s: string | null) => s && <small className="muted">{s}</small>
  return <section aria-label={uiText('Analysis parameters')}>
    <fieldset><legend>{uiText('Analysis window')}</legend>{(['start', 'end'] as const).map(k => <label key={k} className="afield">{utc ? (k === 'start' ? uiText('Analysis window start (UTC)') : uiText('Analysis window end (UTC)')) : k === 'start' ? uiText('Start date') : uiText('End date')}
      <input className="fe-input" type={utc ? 'datetime-local' : 'date'} disabled={!!windowReason} value={utc ? closeInput(v[k]) : v[k]} onChange={e => set({ [k]: utc ? inputClose(e.target.value) : e.target.value })} />{why(windowReason)}</label>)}</fieldset>
    <label className="afield">{uiText('Outcome length in bars (rebalance period in other tools)')}<input className="fe-input" type="number" min={1} max={60} value={v.horizon} onChange={e => set({ horizon: Number(e.target.value) })} /></label>
    <QuantileSelect value={v.quantiles} onChange={quantiles => set({ quantiles })} choices={groups?.choices} reason={groups?.reason} />
    <BarsPerYearField value={v.barsPerYear} onChange={barsPerYear => set({ barsPerYear })} />
    <button className="abtn" type="button" disabled={!!(unsupported || inspectReason)} onClick={onInspect}>{uiText('Load table preview')}</button>{why(unsupported || inspectReason)}
    <label className="afield">{uiText('Staged cross-section table')}<select className="fe-input" value={v.table} disabled={!!tableReason} onChange={e => onChange(withoutTable(v, e.target.value))}>
      <option value="">{uiText('No table')}</option>{!inventory && v.table && <option value={v.table}>{v.table}</option>}{inventory?.tables.map(t => <option key={t.path} value={t.path}>{t.name} · {t.path}</option>)}</select>{why(tableReason)}</label>
    {!inventory && v.table && <p>{uiText('The window changed. Your choices are retained; reload the preview to inspect them or clear the table selection.')} <button type="button" className="abtn" onClick={() => onChange(withoutTable(v))}>{uiText('Clear table selection')}</button></p>}
    {daily && !inventory?.tables.length && <StageInstructions />}
    {inventory?.unavailable?.map(t => <p key={t.path}>{t.path}: {t.issues.map(i => `${i.code}: ${i.message}`).join('; ')}</p>)}
    {table && <TableFacts table={table} />}
    <label className="afield">{uiText('Universe')}<select className="fe-input" disabled={!!universeReason} value={v.universe} onChange={e => set({ universe: e.target.value, coverage: 'complete', allowStatic: false })}>
      <option value="">{uiText('All dataset assets')}</option>{!inventory && v.universe && <option>{v.universe}</option>}{Object.keys(table?.universes ?? {}).map(n => <option key={n}>{n}</option>)}</select>{why(universeReason)}</label>
    {selectedUniverse && <p className="small">{uiTemplate('Matched assets: {0}. Interval changes: {1}. Observed cells removed: {2}.',
      [selectedUniverse.matchedAssetCount ?? '—', selectedUniverse.changesInWindow, selectedUniverse.observedCellsRemoved])}</p>}
    {v.universe && <fieldset><legend>{uiText('Membership coverage')}</legend>{(['complete', 'partial'] as const).map(c => <label key={c}><input type="radio" name={coverageName} checked={v.coverage === c} onChange={() => set({ coverage: c })} />{c === 'complete' ? uiText('Dataset holds all members') : uiText('Dataset holds a subset')}</label>)}
      <label><input type="checkbox" checked={v.allowStatic} onChange={e => set({ allowStatic: e.target.checked })} />{uiText('Allow constant membership only if you accept the survivorship risk.')}</label></fieldset>}
    <fieldset><legend>{uiText('Exclusions')}</legend>{(Object.keys(ruleLabels) as Exclusion[]).map(r => {
      const count = r === 'newly-listed' && countThreshold !== v.listedDays ? undefined : (table?.exclusions ?? inventory?.exclusions)?.[r]
      const reason = unsupported || (r === 'one-price-bar' ? '' : r === 'newly-listed' ? listedReason : needTable || (!table?.status[r] ? uiText('This table does not report this status.') : '')) || (count === 0 ? uiText('Core found zero removable observed cells in this window.') : '')
      return <label className="afield" key={r}><span><input type="checkbox" checked={v.exclude.includes(r)} disabled={!!reason} onChange={e => set({ exclude: e.target.checked ? [...v.exclude, r] : v.exclude.filter(x => x !== r) })} />{uiText(ruleLabels[r])}</span>
        {count !== undefined && <small>{uiTemplate('Observed cells removed: {0}', [count])}</small>}{why(reason)}</label>
    })}</fieldset>
    <label className="afield">{uiText('Listing age (calendar days)')}<select className="fe-input" value={v.listedDays} disabled={!!listedReason} onChange={e => set({ listedDays: Number(e.target.value) })}>{[30, 60, 90, 180, 365].map(n => <option key={n}>{n}</option>)}</select>{why(listedReason)}</label>
    <label className="afield">{uiText('Winsorize each bar (tail per side)')}<select className="fe-input" disabled={!daily} value={v.tail} onChange={e => set({ tail: Number(e.target.value) })}><option value={0}>{uiText('Off')}</option>{[[100, '1%'], [250, '2.5%'], [500, '5%']].map(([n, label]) => <option key={n} value={n}>{label}</option>)}</select>{why(unsupported)}</label>
    <label className="afield">{uiText('Demean within table groups')}<select className="fe-input" disabled={!!groupReason} value={v.groups} onChange={e => set({ groups: e.target.value })}><option value="">{uiText('Off')}</option>{!inventory && v.groups && <option>{v.groups}</option>}{Object.keys(table?.groups ?? {}).map(n => <option key={n}>{n}</option>)}</select>{why(groupReason)}</label>
    <NotOffered />
  </section>
}
