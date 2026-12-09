import { useState, type ReactNode } from 'react'
import type { StrategyConversion, StrategyMandate } from '../api'
import { translate, uiTemplate, uiText, uiValue, useLanguage } from '../i18n'
import { routeHref } from '../route'
import { actionCall } from './client'
import { CopyButton } from './CopyButton'
import { Info } from '../components/Info'
import { previewAction, launchPreviewed } from './candidateApi'
import { isForkPreview, launchFork, previewFork, type ForkPreview } from './forkApi'
import { MandateSummary } from './MandateSummary'
import { ANCHORS, MANDATE_BOUNDS, POLICY_FIELDS, ROLES, SCHEDULE_KINDS, assetText, canPreview, directionFor, formDefaults, mandateFrom, maxAbsWeightLimit, parseNumber, rangeText, validateMandate, type Anchor, type Benchmark, type Bi, type MandateExtras, type MandateSeed, type Policy, type PolicyKey, type Role, type ScheduleKind } from './strategyMandate'
import type { ActionsBootstrap, Job, Preview } from './types'
import { isTerminal } from './types'
import './convert-strategy.css'

export { directionFor, mandateFrom }
/** strategy.build's preview: Core echoes the sent params (newProject and the mandate) and adds the mandate hash and lineage facts. */
export type ConversionPreview = Omit<Preview, 'params' | 'trial'> & {
  params: { newProject: string; mandate: StrategyMandate }
  trial: Preview['trial'] & { inheritedSourceTrials: number }
  mandate: StrategyMandate
  mandateSha256: string
  conversion: { newProject: string; sourceRunId: string; sourceHash: string; datasetPackage: string; observations: number; rlLaneSufficient: boolean; callerProvidedFields: string[] }
}

/** The mandate inside the params Core echoed: launch sends exactly these params back, so this is what gets frozen. */
export function sentMandate(preview: ConversionPreview): StrategyMandate {
  return preview.params.mandate
}

const COST: PolicyKey[] = ['baseCostBps', 'noTradeOneWay']
const RISK: PolicyKey[] = ['grossLimit', 'maxAbsWeight', 'annualizedVolatilityCeiling', 'referenceNav']
const SCHEDULES: Record<ScheduleKind, { label: Bi; help: Bi }> = {
  'every-bars': { label: { en: 'Every N bars', zh: '每 N 根 K 线' }, help: { en: 'Rebalance on a fixed bar count.', zh: '按固定 K 线数调仓。' } },
  'calendar-month-end': { label: { en: 'Calendar month end', zh: '每个自然月末' }, help: { en: 'calendar-month-end requires a V1 daily XNYS regular-session package; Core checks the source data when you preview.', zh: 'calendar-month-end 需要 V1 日线 XNYS 常规交易时段数据包；预览时由 Core 检查源数据。' } },
}
const ANCHOR_COPY: Record<Anchor, { label: Bi; help: Bi }> = {
  'dataset-start': { label: { en: 'Dataset start', zh: '数据集起点' }, help: { en: 'Bars are counted from the first bar of the dataset.', zh: '从数据集第一根 K 线起算。' } },
  'session-start': { label: { en: 'Session start (intraday)', zh: '交易时段开盘（日内）' }, help: { en: 'session-start requires a V3 intraday XNYS regular-session package; Core checks the source data when you preview.', zh: 'session-start 需要 V3 日内 XNYS 常规交易时段数据包；预览时由 Core 检查源数据。' } },
}
const fieldId = (key: string) => `convert-field-${key}`
const unitId = (key: string) => `convert-unit-${key}`
const helpId = (key: string) => `convert-help-${key}`
const errorId = (key: string) => `convert-err-${encodeURIComponent(key)}`

/** The confirm step: the exact command, the mandate exactly as sent with its SHA-256, then the second confirmation. */
export function ConversionReview({ preview, second, onSecond }: { preview: ConversionPreview; second: boolean; onSecond: (checked: boolean) => void }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const mandate = sentMandate(preview)
  return <div className="convert-preview">
    <pre className="cmd mono" translate="no">{preview.display}</pre><CopyButton text={preview.display} label={uiText('Copy command')} />
    <h3 className="convert-subhead">{tr('Mandate to be frozen, exactly as sent', '将冻结的授权（与发送内容完全一致）')}</h3>
    <MandateSummary mandate={mandate} />
    <details open><summary>{uiText('Caller-provided mandate')}</summary><pre className="cmd mono" translate="no">{JSON.stringify(mandate, null, 2)}</pre></details>
    <p className="small">{tr('Core writes this mandate with sorted keys to the mandate file in the command above and records its SHA-256:', 'Core 以排序后的键把该授权写入上方命令中的授权文件，并记录其 SHA-256：')} <span className="mono" translate="no">{preview.mandateSha256}</span></p>
    <p>{uiText(preview.writes)}</p>
    <p>{uiTemplate('The new desk continues {0} counted source trials; its first Portfolio evaluation will be trial {1}.', [preview.trial.inheritedSourceTrials, preview.trial.n])}</p>
    <p className="small mono" translate="no">{preview.commandHash}</p>
    <label><input type="checkbox" checked={second} onChange={e => onSecond(e.target.checked)} /> {uiText('I confirm creating the research desk and continuing its counted research family. Only the Core Judge decides results.')}</label>
  </div>
}

/** `strategy.fork`'s confirm step: the exact command, the parent desk and Factor identifiers, the inherited count, then the second confirmation. */
export function ForkReview({ preview, second, onSecond }: { preview: ForkPreview; second: boolean; onSecond: (checked: boolean) => void }) {
  const p = preview.parentDesk
  const mandate = preview.params.mandate
  const id = (label: string, value: string) => <><dt>{uiText(label)}</dt><dd className="mono" translate="no">{value}</dd></>
  return <div className="convert-preview">
    <pre className="cmd mono" translate="no">{preview.display}</pre><CopyButton text={preview.display} label={uiText('Copy command')} />
    <dl className="convert-facts" data-fork>
      {id('Parent strategy', p.projectId)}{id('Session', p.sessionId)}{id('Leader Run', p.leaderRunId)}{id('Candidate source hash', p.sourceHash)}
      {id('Result hash', p.resultHash)}{id('Lineage hash', p.lineageHash)}{id('Source Factor Project', preview.fork.sourceProjectId)}{id('Source Factor Run', preview.fork.sourceRunId)}
      {id('New research desk id', preview.fork.newProject)}{id('Fork fingerprint', preview.fork.fingerprint)}
      <dt>{uiText('Inherited counted trials')}</dt><dd data-inherited>{preview.trial.inheritedSourceTrials}</dd>
      {id('Mandate SHA-256', preview.mandateSha256)}{id('Command hash', preview.commandHash)}
    </dl>
    {preview.trial.notice && <p className="small">{uiValue(preview.trial.notice)}</p>}
    <p className="small">{uiValue(preview.writes)}</p>
    <MandateSummary mandate={mandate} />
    <details><summary>{uiText('Caller-provided mandate')}</summary><pre className="cmd mono" translate="no">{JSON.stringify(mandate, null, 2)}</pre></details>
    <label><input type="checkbox" checked={second} onChange={e => onSecond(e.target.checked)} /> {uiText('I confirm creating the research desk and continuing its counted research family. Only the Core Judge decides results.')}</label>
  </div>
}

/** `strategy.fork` from the desk in `projectId`: the chosen Portfolio Session's leader seeds the new desk; the form starts from `seed`. */
export type ForkSource = { session: string; seed: MandateSeed; rlLaneSufficient: boolean }
type Source = { conversion: StrategyConversion; fork?: undefined } | { conversion?: undefined; fork: ForkSource }

/**
 * Collects every caller-owned Portfolio fact, previews the exact Core command, then needs a second confirmation. With
 * `fork` it previews `strategy.fork` on the desk `projectId` instead of `strategy.build`; `choice` sits above the form.
 */
export function ConvertStrategyDialog(props: Source & {
  bootstrap: ActionsBootstrap; projectId: string; title?: string; choice?: ReactNode; onClose: () => void; onDone: (href: string, jobId: string) => void
  /** The fork's job id once the server accepted it, before its terminal result. */
  onLaunched?: (jobId: string) => void
}) {
  const { bootstrap, projectId, conversion, fork, title, choice, onClose, onDone, onLaunched } = props
  const seed: MandateSeed = props.fork ? props.fork.seed : props.conversion
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const t = (text: Bi) => translate(language, text.en, text.zh)
  const d = seed.defaults
  const [start] = useState(() => formDefaults(d, seed.assets))
  const [newId, setNewId] = useState(seed.suggestedProjectId)
  const [question, setQuestion] = useState(d.question)
  const [roles, setRoles] = useState<Record<string, Role>>(d.positionRoles)
  const [benchmark, setBenchmark] = useState<Benchmark>(start.benchmark)
  const [benchmarkAsset, setBenchmarkAsset] = useState(start.benchmarkAsset)
  const [policy, setPolicy] = useState<Policy>(start.policy)
  const [extras, setExtras] = useState<MandateExtras>(start.extras)
  const [confirmed, setConfirmed] = useState(false)
  const [preview, setPreview] = useState<ConversionPreview | ForkPreview | null>(null)
  const [second, setSecond] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const direction = directionFor(roles)
  const errors = validateMandate({ newId, question, roles, benchmark, policy, extras })
  const problems = Object.keys(errors).length
  const ready = canPreview(confirmed, errors)
  const capLimit = errors.maxAbsWeight ? undefined : parseNumber(policy.maxAbsWeight) ?? undefined
  const review = async () => {
    setBusy(true); setError(''); setSecond(false); setStale(false)
    const mandate = mandateFrom(question, roles, benchmark, benchmarkAsset, policy, true, extras)
    try {
      setPreview(fork ? await previewFork(bootstrap, projectId, { session: fork.session, newProject: newId, mandate })
        : await previewAction<ConversionPreview>(bootstrap, 'strategy.build', projectId, { newProject: newId, mandate }))
    }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const create = async () => {
    if (!preview || !second) return
    setBusy(true); setError(''); setStatus(uiText('Creating the research desk…'))
    try {
      if (isForkPreview(preview)) {
        const outcome = await launchFork(bootstrap, preview, onLaunched)
        if (outcome.state === 'stale') { setPreview(outcome.preview); setSecond(false); setStale(true); setStatus(''); return }
        onDone(routeHref({ view: 'strategy', id: outcome.project }), outcome.jobId)
        return
      }
      const { jobId } = await launchPreviewed(bootstrap, preview, true)
      for (;;) {
        const job = await actionCall<Job>(bootstrap, 'GET', `/api/v1/jobs/${encodeURIComponent(jobId)}`)
        if (isTerminal(job.status)) {
          if (job.status !== 'succeeded') throw new Error((job.stderrTail || job.stdoutTail || job.status).trim().split('\n').slice(-6).join('\n'))
          onDone(routeHref({ view: 'strategy', id: preview.conversion.newProject }), jobId)
          return
        }
        await new Promise(resolve => setTimeout(resolve, 700))
      }
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setStatus('') }
    finally { setBusy(false) }
  }
  const touch = () => setConfirmed(false)
  const setExtra = (next: Partial<MandateExtras>) => { setExtras({ ...extras, ...next }); touch() }
  const problem = (key: string) => errors[key] && <span className="convert-invalid" id={errorId(key)}>{t(errors[key])}</span>
  /** A label names a control by its caption alone; unit, help, bound and every refusal in `refusals` describe it, and a refusal also marks it invalid. */
  const describe = (described: string[], ...refusals: string[]) => {
    const failing = refusals.filter(key => errors[key])
    const ids = [...described, ...failing.map(errorId)]
    return { 'aria-describedby': ids.length ? ids.join(' ') : undefined, 'aria-invalid': failing.length ? true : undefined }
  }
  const field = (key: PolicyKey) => {
    const meta = POLICY_FIELDS[key]
    const bound = MANDATE_BOUNDS.policy[key]
    const max = key === 'maxAbsWeight' ? maxAbsWeightLimit(policy, roles) ?? bound.max : bound.max
    return <div key={key} className="convert-field"><label htmlFor={fieldId(key)}>{t(meta.label)}</label>
      <span className="convert-input"><input id={fieldId(key)} className="mono" inputMode={key === 'bars' ? 'numeric' : 'decimal'} value={policy[key]} disabled={!!preview} {...describe([unitId(key), helpId(key)], key)} onChange={e => { setPolicy({ ...policy, [key]: e.target.value }); touch() }} /><span className="convert-unit" id={unitId(key)}>{t(meta.unit)}</span></span>
      <span className="convert-help" id={helpId(key)}>{typeof meta.help === 'string' ? uiText(meta.help) : t(meta.help)} {tr('Core bound:', 'Core 范围：')} <span className="mono" translate="no">{rangeText(bound, max)}</span></span>
      {problem(key)}</div>
  }
  return <div className="adialog-body"><header className="adialog-head"><h2>{title ?? uiText('Build strategy from this Factor')}</h2><p>{uiText('Creates a new research desk. The source Project is not changed.')}</p></header>
    <div className="adialog-scroll">
      {!preview && choice}
      {conversion && <dl className="convert-facts">
        <dt>{uiText('Source Factor Run')}</dt><dd className="mono" translate="no">{conversion.sourceRunId}</dd>
        <dt>{uiText('Candidate source hash')}</dt><dd className="mono" translate="no">{conversion.sourceHash.slice(0, 16)}</dd>
        <dt>{uiText('Inherited counted trials')}</dt><dd>{uiTemplate('{0} distinct Factor sources tried in the source Project continue in the new desk.', [conversion.inheritedSourceTrials])}</dd>
        <dt>{uiText('Market data')}</dt><dd><span className="mono" translate="no">{conversion.datasetPackage}</span> · {uiTemplate('{0} bars, proven identical by hash', [conversion.observations])}</dd>
      </dl>}
      {!(fork ?? conversion)?.rlLaneSufficient && <p className="small muted">{uiText('The optional governed RL lane needs 240 bars; this data is shorter, so only Factor and Portfolio can run. RL would fail its fixed Judge and is not offered.')}</p>}
      {!preview && <fieldset className="convert-form">
        <legend>{uiText('Caller-owned Portfolio facts')}<Info label={uiText('About signal construction')}>{tr('Signal construction (ranking, thresholds, sizing) is fixed Harness authority and is not a caller choice: this mandate has no top-N selection, weighting scheme, minimum holding period or stop rule.', '信号构建（排序、阈值、仓位）由固定 Harness 决定，不由调用方选择：此授权没有前 N 名选股、加权方式、最短持有期或止损规则。')}</Info></legend>
        <div className="convert-field"><label htmlFor={fieldId('newProject')}>{uiText('New research desk id')}</label><input id={fieldId('newProject')} className="mono" value={newId} {...describe([], 'newProject')} onChange={e => setNewId(e.target.value)} />{problem('newProject')}</div>
        <div className="convert-field convert-wide"><label htmlFor={fieldId('question')}>{uiText('Strategy question')}</label><textarea id={fieldId('question')} rows={2} value={question} {...describe([helpId('question')], 'question')} onChange={e => { setQuestion(e.target.value); touch() }} />
          <span className="convert-help" id={helpId('question')}>{tr(`${MANDATE_BOUNDS.question.minLength} to ${MANDATE_BOUNDS.question.maxLength} plain characters on one line.`, `${MANDATE_BOUNDS.question.minLength} 到 ${MANDATE_BOUNDS.question.maxLength} 个纯文本字符，单行。`)}</span>{problem('question')}</div>
        <table className="convert-roles"><caption>{uiText('Tradable assets and position roles')}</caption>
          <thead><tr><th scope="col">{tr('Asset', '资产')}</th><th scope="col">{tr('Position role', '持仓角色')}</th><th scope="col">{tr('Position cap', '持仓上限')}</th>{benchmark === 'fixed-weights' && <th scope="col">{tr('Benchmark weight', '基准权重')}</th>}</tr></thead>
          <tbody>
            {seed.assets.map(symbol => <tr key={symbol}><th scope="row" className="mono" translate="no">{symbol}</th><td>
              <select aria-label={symbol} value={roles[symbol]} {...describe([], 'direction')} onChange={e => { setRoles({ ...roles, [symbol]: e.target.value as Role }); touch() }}>
                {ROLES.map(role => <option key={role} value={role}>{uiText(role)}</option>)}</select></td>
              <td><input className="mono" inputMode="decimal" aria-label={`${symbol} ${tr('position cap', '持仓上限')}`} placeholder={policy.maxAbsWeight} value={assetText(extras.assetCaps, symbol)} {...describe([helpId('assetCaps')], `cap:${symbol}`)} onChange={e => setExtra({ assetCaps: { ...extras.assetCaps, [symbol]: e.target.value } })} />{problem(`cap:${symbol}`)}</td>
              {benchmark === 'fixed-weights' && <td><input className="mono" inputMode="decimal" aria-label={`${symbol} ${tr('benchmark weight', '基准权重')}`} value={assetText(extras.benchmarkWeights, symbol)} {...describe([helpId('benchmark')], `weight:${symbol}`, 'benchmarkWeights')} onChange={e => setExtra({ benchmarkWeights: { ...extras.benchmarkWeights, [symbol]: e.target.value } })} />{problem(`weight:${symbol}`)}</td>}
            </tr>)}
          </tbody></table>
        <p className="small muted" id={helpId('assetCaps')}>{tr('Position cap: an optional tighter cap for one tradable asset, as a fraction of NAV; blank means the maximum weight per asset applies. Core bound:', '持仓上限：可选，为单个可交易资产设置更严格的上限（占净值比例）；留空表示使用单资产最大权重。Core 范围：')} <span className="mono" translate="no">{rangeText(MANDATE_BOUNDS.assetCap, capLimit)}</span></p>
        <p className="small">{uiText('Direction (derived from the roles):')} <b translate="no">{direction ?? '—'}</b> {problem('direction')}</p>
        <div className="convert-field"><label htmlFor={fieldId('benchmark')}>{uiText('Benchmark')}</label><select id={fieldId('benchmark')} value={benchmark} {...describe(benchmark === 'fixed-weights' ? [helpId('benchmark')] : [], 'benchmarkWeights')} onChange={e => { setBenchmark(e.target.value as Benchmark); touch() }}>
          <option value="equal-weight">{uiText('Equal-weight basket of tradable assets')}</option><option value="fixed-weights">{tr('Fixed weights you set', '自定义固定权重')}</option><option value="cash">{uiText('Cash')}</option><option value="asset">{uiText('One named asset')}</option></select>
          {benchmark === 'fixed-weights' && <span className="convert-help" id={helpId('benchmark')}>{tr('Enter weights in the asset table; any requested asset may be funded, context-only included. Core bound per weight:', '在资产表中填写权重；任何请求资产都可以纳入，包括仅作参考的资产。每个权重的 Core 范围：')} <span className="mono" translate="no">{rangeText(MANDATE_BOUNDS.benchmarkWeight)}</span>{tr(`, summing to ${MANDATE_BOUNDS.benchmarkWeight.sum}.`, `，合计为 ${MANDATE_BOUNDS.benchmarkWeight.sum}。`)}</span>}
          {benchmark === 'fixed-weights' && problem('benchmarkWeights')}</div>
        {benchmark === 'asset' && <label className="convert-field"><span>{uiText('Benchmark asset')}</span><select value={benchmarkAsset} onChange={e => { setBenchmarkAsset(e.target.value); touch() }}>
          {seed.assets.map(symbol => <option key={symbol} value={symbol}>{symbol}</option>)}</select></label>}
        <div className="convert-field"><label htmlFor={fieldId('scheduleKind')}>{tr('Decision schedule', '决策时间表')}</label><select id={fieldId('scheduleKind')} value={extras.scheduleKind} {...describe([helpId('scheduleKind')])} onChange={e => setExtra({ scheduleKind: e.target.value as ScheduleKind })}>
          {SCHEDULE_KINDS.map(kind => <option key={kind} value={kind}>{t(SCHEDULES[kind].label)}</option>)}</select>
          <span className="convert-help" id={helpId('scheduleKind')}>{t(SCHEDULES[extras.scheduleKind].help)}</span></div>
        {extras.scheduleKind === 'every-bars' && field('bars')}
        {extras.scheduleKind === 'every-bars' && <div className="convert-field"><label htmlFor={fieldId('anchor')}>{tr('Cadence anchor', '频率锚点')}</label><select id={fieldId('anchor')} value={extras.anchor} {...describe([helpId('anchor')])} onChange={e => setExtra({ anchor: e.target.value as Anchor })}>
          {ANCHORS.map(anchor => <option key={anchor} value={anchor}>{t(ANCHOR_COPY[anchor].label)}</option>)}</select>
          <span className="convert-help" id={helpId('anchor')}>{t(ANCHOR_COPY[extras.anchor].help)}</span></div>}
        {[...COST, ...RISK].map(field)}
        <label className="convert-confirm"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /> {uiText('I confirm these Portfolio facts as my own; they will be recorded as caller-provided.')}</label>
        {problems > 0 && <p className="small sig" role="status">{tr(`${problems} field(s) must be corrected before the preview.`, `还有 ${problems} 处需要修正才能预览。`)}</p>}
      </fieldset>}
      {preview && (isForkPreview(preview) ? <ForkReview preview={preview} second={second} onSecond={setSecond} /> : <ConversionReview preview={preview} second={second} onSecond={setSecond} />)}
      {stale && <p role="status" data-stale>{uiText('The Project changed since the preview.')}</p>}
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{uiText('Core refused or failed. Nothing was created unless the job reported success.')} <span translate="no">{error}</span></p>}
    </div>
    <footer className="adialog-foot">
      <button type="button" className="abtn" disabled={busy} onClick={() => { if (!preview) return onClose(); setPreview(null); setStale(false) }}>{preview ? uiText('Back') : uiText('Cancel')}</button>
      {!preview ? <button type="button" className="abtn abtn--primary" disabled={!ready || busy} onClick={() => void review()}>{uiText('Preview command')}</button>
        : <button type="button" className="abtn abtn--primary" disabled={!second || busy} onClick={() => void create()}>{uiText('Create research desk')}</button>}
    </footer>
  </div>
}
