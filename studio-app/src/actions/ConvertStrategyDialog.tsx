import { useState } from 'react'
import type { StrategyConversion, StrategyMandate } from '../api'
import { translate, uiTemplate, uiText, useLanguage } from '../i18n'
import { routeHref } from '../route'
import { actionCall } from './client'
import { CopyButton } from './CopyButton'
import { previewAction, launchPreviewed } from './candidateApi'
import { MandateSummary } from './MandateSummary'
import { ANCHORS, MANDATE_BOUNDS, POLICY_FIELDS, ROLES, SCHEDULE_KINDS, directionFor, formDefaults, mandateFrom, maxAbsWeightLimit, parseNumber, rangeText, validateMandate, type Anchor, type Benchmark, type Bi, type MandateExtras, type Policy, type PolicyKey, type Role, type ScheduleKind } from './strategyMandate'
import type { ActionsBootstrap, Job, Preview } from './types'
import { isTerminal } from './types'
import './convert-strategy.css'

export { directionFor, mandateFrom }
export type ConversionPreview = Preview & { mandate: StrategyMandate; mandateSha256: string; trial: Preview['trial'] & { inheritedSourceTrials: number }; conversion: { newProject: string; sourceRunId: string; sourceHash: string; datasetPackage: string; observations: number; rlLaneSufficient: boolean; callerProvidedFields: string[] } }

/** The mandate inside the params Core echoed: launch sends exactly these params back, so this is what gets frozen. */
export function sentMandate(preview: ConversionPreview): StrategyMandate {
  return (preview.params as unknown as { mandate: StrategyMandate }).mandate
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
const domId = (key: string) => `convert-err-${key.replace(/[^A-Za-z0-9_-]/g, '_')}`

/** Collects every caller-owned Portfolio fact, previews the exact Core command, then needs a second confirmation. */
export function ConvertStrategyDialog({ bootstrap, projectId, conversion, onClose, onDone }: {
  bootstrap: ActionsBootstrap; projectId: string; conversion: StrategyConversion; onClose: () => void; onDone: (href: string, jobId: string) => void
}) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const t = (text: Bi) => translate(language, text.en, text.zh)
  const d = conversion.defaults
  const [start] = useState(() => formDefaults(d, conversion.assets))
  const [newId, setNewId] = useState(conversion.suggestedProjectId)
  const [question, setQuestion] = useState(d.question)
  const [roles, setRoles] = useState<Record<string, Role>>(d.positionRoles)
  const [benchmark, setBenchmark] = useState<Benchmark>(start.benchmark)
  const [benchmarkAsset, setBenchmarkAsset] = useState(start.benchmarkAsset)
  const [policy, setPolicy] = useState<Policy>(start.policy)
  const [extras, setExtras] = useState<MandateExtras>(start.extras)
  const [confirmed, setConfirmed] = useState(false)
  const [preview, setPreview] = useState<ConversionPreview | null>(null)
  const [second, setSecond] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const direction = directionFor(roles)
  const errors = validateMandate({ newId, question, roles, benchmark, policy, extras })
  const problems = Object.keys(errors).length
  const ready = confirmed && problems === 0
  const capLimit = errors.maxAbsWeight ? undefined : parseNumber(policy.maxAbsWeight) ?? undefined
  const review = async () => {
    setBusy(true); setError(''); setSecond(false)
    try { setPreview(await previewAction(bootstrap, 'strategy.build', projectId, { newProject: newId, mandate: mandateFrom(question, roles, benchmark, benchmarkAsset, policy, true, extras) }) as ConversionPreview) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const create = async () => {
    if (!preview || !second) return
    setBusy(true); setError(''); setStatus(uiText('Creating the research desk…'))
    try {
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
  const problem = (key: string) => errors[key] && <span className="convert-invalid" id={domId(key)}>{t(errors[key])}</span>
  const invalid = (key: string) => errors[key] ? { 'aria-invalid': true, 'aria-describedby': domId(key) } : {}
  const field = (key: PolicyKey) => {
    const meta = POLICY_FIELDS[key]
    const bound = MANDATE_BOUNDS.policy[key]
    const max = key === 'maxAbsWeight' ? maxAbsWeightLimit(policy, roles) ?? bound.max : bound.max
    return <label key={key} className="convert-field"><span>{t(meta.label)}</span>
      <span className="convert-input"><input className="mono" inputMode={key === 'bars' ? 'numeric' : 'decimal'} value={policy[key]} disabled={!!preview} {...invalid(key)} onChange={e => { setPolicy({ ...policy, [key]: e.target.value }); touch() }} /><span className="convert-unit">{t(meta.unit)}</span></span>
      <span className="convert-help">{t(meta.help)} {tr('Core bound:', 'Core 范围：')} <span className="mono" translate="no">{rangeText(bound, max)}</span></span>
      {problem(key)}</label>
  }
  return <div className="adialog-body"><header className="adialog-head"><h2>{uiText('Build strategy from this Factor')}</h2>
    <p>{uiText('Creates a new research desk that reuses this Factor\'s exact source and market data by reference. The source Project is not changed.')}</p></header>
    <div className="adialog-scroll">
      <dl className="convert-facts">
        <dt>{uiText('Source Factor Run')}</dt><dd className="mono" translate="no">{conversion.sourceRunId}</dd>
        <dt>{uiText('Candidate source hash')}</dt><dd className="mono" translate="no">{conversion.sourceHash.slice(0, 16)}</dd>
        <dt>{uiText('Inherited counted trials')}</dt><dd>{uiTemplate('{0} distinct Factor sources tried in the source Project continue in the new desk.', [conversion.inheritedSourceTrials])}</dd>
        <dt>{uiText('Market data')}</dt><dd><span className="mono" translate="no">{conversion.datasetPackage}</span> · {uiTemplate('{0} daily bars, proven identical by hash', [conversion.observations])}</dd>
      </dl>
      {!conversion.rlLaneSufficient && <p className="small muted">{uiText('The optional governed RL lane needs 240 daily bars; this data is shorter, so only Factor and Portfolio can run. RL would fail its fixed Judge and is not offered.')}</p>}
      {!preview && <fieldset className="convert-form">
        <legend>{uiText('Caller-owned Portfolio facts')}</legend>
        <p className="small muted">{uiText('Displayed starting values only. Nothing is recorded until you confirm every Portfolio fact.')}</p>
        <label className="convert-field"><span>{uiText('New research desk id')}</span><input className="mono" value={newId} {...invalid('newProject')} onChange={e => setNewId(e.target.value)} />{problem('newProject')}</label>
        <label className="convert-field convert-wide"><span>{uiText('Strategy question')}</span><textarea rows={2} value={question} {...invalid('question')} onChange={e => { setQuestion(e.target.value); touch() }} />
          <span className="convert-help">{tr(`${MANDATE_BOUNDS.question.minLength} to ${MANDATE_BOUNDS.question.maxLength} plain characters on one line.`, `${MANDATE_BOUNDS.question.minLength} 到 ${MANDATE_BOUNDS.question.maxLength} 个纯文本字符，单行。`)}</span>{problem('question')}</label>
        <table className="convert-roles"><caption>{uiText('Tradable assets and position roles')}</caption>
          <thead><tr><th scope="col">{tr('Asset', '资产')}</th><th scope="col">{tr('Position role', '持仓角色')}</th><th scope="col">{tr('Position cap', '持仓上限')}</th>{benchmark === 'fixed-weights' && <th scope="col">{tr('Benchmark weight', '基准权重')}</th>}</tr></thead>
          <tbody>
            {conversion.assets.map(symbol => <tr key={symbol}><th scope="row" className="mono" translate="no">{symbol}</th><td>
              <select aria-label={symbol} value={roles[symbol]} onChange={e => { setRoles({ ...roles, [symbol]: e.target.value as Role }); touch() }}>
                {ROLES.map(role => <option key={role} value={role}>{uiText(role)}</option>)}</select></td>
              <td><input className="mono" inputMode="decimal" aria-label={`${symbol} ${tr('position cap', '持仓上限')}`} placeholder={policy.maxAbsWeight} value={extras.assetCaps[symbol] ?? ''} {...invalid(`cap:${symbol}`)} onChange={e => setExtra({ assetCaps: { ...extras.assetCaps, [symbol]: e.target.value } })} />{problem(`cap:${symbol}`)}</td>
              {benchmark === 'fixed-weights' && <td><input className="mono" inputMode="decimal" aria-label={`${symbol} ${tr('benchmark weight', '基准权重')}`} value={extras.benchmarkWeights[symbol] ?? ''} {...invalid(`weight:${symbol}`)} onChange={e => setExtra({ benchmarkWeights: { ...extras.benchmarkWeights, [symbol]: e.target.value } })} />{problem(`weight:${symbol}`)}</td>}
            </tr>)}
          </tbody></table>
        <p className="small muted">{tr('Position cap: an optional tighter cap for one tradable asset, as a fraction of NAV; blank means the maximum weight per asset applies. Core bound:', '持仓上限：可选，为单个可交易资产设置更严格的上限（占净值比例）；留空表示使用单资产最大权重。Core 范围：')} <span className="mono" translate="no">{rangeText(MANDATE_BOUNDS.assetCap, capLimit)}</span></p>
        <p className="small">{uiText('Direction (derived from the roles):')} <b translate="no">{direction ?? '—'}</b> {problem('direction')}</p>
        <label className="convert-field"><span>{uiText('Benchmark')}</span><select value={benchmark} onChange={e => { setBenchmark(e.target.value as Benchmark); touch() }}>
          <option value="equal-weight">{uiText('Equal-weight basket of tradable assets')}</option><option value="fixed-weights">{tr('Fixed weights you set', '自定义固定权重')}</option><option value="cash">{uiText('Cash')}</option><option value="asset">{uiText('One named asset')}</option></select>
          {benchmark === 'fixed-weights' && <span className="convert-help">{tr('Enter weights in the asset table; any requested asset may be funded, context-only included. Core bound per weight:', '在资产表中填写权重；任何请求资产都可以纳入，包括仅作参考的资产。每个权重的 Core 范围：')} <span className="mono" translate="no">{rangeText(MANDATE_BOUNDS.benchmarkWeight)}</span>{tr(`, summing to ${MANDATE_BOUNDS.benchmarkWeight.sum}.`, `，合计为 ${MANDATE_BOUNDS.benchmarkWeight.sum}。`)}</span>}
          {benchmark === 'fixed-weights' && problem('benchmarkWeights')}</label>
        {benchmark === 'asset' && <label className="convert-field"><span>{uiText('Benchmark asset')}</span><select value={benchmarkAsset} onChange={e => { setBenchmarkAsset(e.target.value); touch() }}>
          {conversion.assets.map(symbol => <option key={symbol} value={symbol}>{symbol}</option>)}</select></label>}
        <label className="convert-field"><span>{tr('Decision schedule', '决策时间表')}</span><select value={extras.scheduleKind} onChange={e => setExtra({ scheduleKind: e.target.value as ScheduleKind })}>
          {SCHEDULE_KINDS.map(kind => <option key={kind} value={kind}>{t(SCHEDULES[kind].label)}</option>)}</select>
          <span className="convert-help">{t(SCHEDULES[extras.scheduleKind].help)}</span></label>
        {extras.scheduleKind === 'every-bars' && field('bars')}
        {extras.scheduleKind === 'every-bars' && <label className="convert-field"><span>{tr('Cadence anchor', '频率锚点')}</span><select value={extras.anchor} onChange={e => setExtra({ anchor: e.target.value as Anchor })}>
          {ANCHORS.map(anchor => <option key={anchor} value={anchor}>{t(ANCHOR_COPY[anchor].label)}</option>)}</select>
          <span className="convert-help">{t(ANCHOR_COPY[extras.anchor].help)}</span></label>}
        {[...COST, ...RISK].map(field)}
        <p className="small muted">{tr('Signal construction (ranking, thresholds, sizing) is fixed Harness authority and is not a caller choice: this mandate has no top-N selection, weighting scheme, minimum holding period or stop rule.', '信号构建（排序、阈值、仓位）由固定 Harness 决定，不由调用方选择：此授权没有前 N 名选股、加权方式、最短持有期或止损规则。')}</p>
        <label className="convert-confirm"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /> {uiText('I confirm these Portfolio facts as my own; they will be recorded as caller-provided.')}</label>
        {problems > 0 && <p className="small sig" role="status">{tr(`${problems} field(s) must be corrected before the preview.`, `还有 ${problems} 处需要修正才能预览。`)}</p>}
      </fieldset>}
      {preview && <div className="convert-preview">
        <p>{uiText('Review the exact command before confirming. Nothing has run yet.')}</p>
        <pre className="cmd mono" translate="no">{preview.display}</pre><CopyButton text={preview.display} label={uiText('Copy command')} />
        <h3 className="convert-subhead">{tr('Mandate to be frozen, exactly as sent', '将冻结的授权（与发送内容完全一致）')}</h3>
        <MandateSummary mandate={sentMandate(preview)} />
        <details open><summary>{uiText('Caller-provided mandate')}</summary><pre className="cmd mono" translate="no">{JSON.stringify(sentMandate(preview), null, 2)}</pre></details>
        <p className="small">{tr('Core writes this mandate with sorted keys to the mandate file in the command above and records its SHA-256:', 'Core 以排序后的键把该授权写入上方命令中的授权文件，并记录其 SHA-256：')} <span className="mono" translate="no">{preview.mandateSha256}</span></p>
        <p>{uiText(preview.writes)}</p>
        <p>{uiTemplate('The new desk continues {0} counted source trials; its first Portfolio evaluation will be trial {1}.', [preview.trial.inheritedSourceTrials, preview.trial.n])}</p>
        <p className="small mono" translate="no">{preview.commandHash}</p>
        <label><input type="checkbox" checked={second} onChange={e => setSecond(e.target.checked)} /> {uiText('I confirm creating the research desk and continuing its counted research family. Only the Core Judge decides results.')}</label>
      </div>}
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{uiText('Core refused or failed. Nothing was created unless the job reported success.')} <span translate="no">{error}</span></p>}
    </div>
    <footer className="adialog-foot">
      <button type="button" className="abtn" disabled={busy} onClick={() => preview ? setPreview(null) : onClose()}>{preview ? uiText('Back') : uiText('Cancel')}</button>
      {!preview ? <button type="button" className="abtn abtn--primary" disabled={!ready || busy} onClick={() => void review()}>{uiText('Preview command')}</button>
        : <button type="button" className="abtn abtn--primary" disabled={!second || busy} onClick={() => void create()}>{uiText('Create research desk')}</button>}
    </footer>
  </div>
}
