import { useId, useState, type ReactNode } from 'react'
import { translate, uiTemplate, uiText, useLanguage } from '../i18n'
import type { BoundFactorIntake, FactorDiagnostics } from '../api'
import { DeclarationSummary } from './DeclarationSummary'
import { Icon } from '../design/icons'
import { Info } from '../components/Info'
import { SPLIT_LABEL, SPLITS } from './factorMath'
import { gatedSplits } from './testGate'
import { QUANTILE_CHOICES } from './ideaEditor'
import './studyParams.css'

type Tr = (en: string, zh: string) => string
/** The Study-frozen fields this panel reads. Every one is already in the Factor diagnostics payload. */
export type ParamStudy = Pick<FactorDiagnostics, 'run' | 'dataset' | 'predictionUniverse' | 'protocol' | 'summary'> & Partial<Pick<FactorDiagnostics, 'tearSheet' | 'factorOutcome'>>
/** What a bound idea's research request states before its first Run publishes evidence. */
export type ParamRequest = { horizon?: number | null; assets?: string[] | null }
/** `detail` is longer published text (an asset list) shown in the row's "?" popover, never only in a tooltip. */
export type ParamRow = { id: string; label: string; value: string; mono?: boolean; detail?: string; help: string; frozen: string }

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '—')
const range = (a: string | null | undefined, b: string | null | undefined) => `${day(a)} → ${day(b)}`
/** Core's evaluation modes and test roles in words; an unknown id is shown as published. */
const modeWords = (mode: string, tr: Tr) =>
  ({ 'cross-sectional': tr('cross-sectional', '截面'), 'single-asset-temporal': tr('single-asset temporal', '单资产时序'), 'two-asset-relative-value': tr('two-asset relative value', '双资产相对价值') })[mode] ?? mode
/** Core's score directions in words (autoquant/factor_claims.py FACTOR_OUTCOME_CONTRACTS); an unknown id is shown as published. */
const directionWords = (direction: string, tr: Tr) =>
  ({ 'higher-factor-predicts-higher-outcome': tr('Higher value, higher outcome', '因子值越高，结果越高') })[direction] ?? direction
const testWords = (role: string, tr: Tr) =>
  ({ 'visible-diagnostic': tr('test is a visible diagnostic', '测试集为可见诊断'), sealed: tr('test is sealed', '测试集封存') })[role] ?? tr(`test: ${role}`, `测试集：${role}`)

/** "3, 5 or 10": the group counts the new-idea form offers, joined with the language's "or". */
const choiceList = (choices: readonly number[], or: string, comma: string) =>
  choices.length > 1 ? `${choices.slice(0, -1).join(comma)}${or}${choices[choices.length - 1]}` : String(choices[0] ?? '—')

/**
 * One row per analysis parameter the Study froze, read from published values only. Nothing here is editable: a
 * different value means a new Study. The test split's dates follow the same gate as its numbers. `groupChoices` is the
 * server's `groupsSupported.choices`; without it the help names the older fixed list.
 */
export function studyParamRows(study: ParamStudy | null, request: ParamRequest | null, tr: Tr, intake?: BoundFactorIntake, groupChoices?: readonly number[] | null): ParamRow[] {
  const offered = [...(groupChoices?.length ? groupChoices : QUANTILE_CHOICES)].sort((a, b) => a - b)
  const pending = tr('Published with a successful Run', '成功运行后发布')
  const unpublished = tr('Not published by this Run', '本次运行未发布')
  const frozen = tr('Frozen by the Study. A different value means creating a new Study; it cannot be edited here.', '由研究冻结。换一个值就要新建研究，不能在此修改。')
  const protocol = study?.protocol
  const bound = !study ? intake?.study.factorParameters : undefined
  const dataset = study?.dataset ?? (bound ? intake?.dataset : undefined)
  const shown = study ? gatedSplits(study, SPLITS) : []
  const windows = protocol?.splits.splits
  const assets = study?.predictionUniverse.predictionAssets ?? request?.assets ?? null
  const datasetAssets = study?.dataset.universe ?? []
  const sheet = study?.tearSheet
  const primary = protocol?.primaryHorizon ?? request?.horizon ?? null
  const context = protocol ? protocol.horizons.filter((h) => h !== protocol.primaryHorizon).sort((a, b) => a - b) : []
  const firstStart = windows ? windows[shown[0] ?? 'train']?.start : undefined
  const lastEnd = windows ? windows[shown[shown.length - 1] ?? 'validation']?.end : undefined
  const mode = study?.predictionUniverse.evaluationMode ?? bound?.evaluationMode
  const interval = study ? study.dataset.baseInterval : bound && (intake?.dataset.intervalSurface?.baseInterval ?? intake?.dataset.frequency)
  const direction = study?.factorOutcome?.scoreDirection ?? bound?.scoreDirection
  // The cost row follows the published key: Core publishes costModel (a model or null) with every tear sheet it wrote.
  const costPublished = !!sheet && sheet.status !== 'not-published' && sheet.costModel !== undefined

  const rows: ParamRow[] = [
    {
      id: 'window',
      label: tr('Analysis window', '分析窗口'),
      value: dataset ? range(dataset.timeRange?.start ?? firstStart, dataset.timeRange?.end ?? lastEnd) : pending,
      mono: !!dataset,
      help: tr('The span of dataset bars the Judge reads. The splits below cut it by time.', 'Judge 读取的数据集时间范围。下方各数据划分按时间切分它。'),
      frozen,
    },
    {
      id: 'dataset',
      label: tr('Dataset', '数据集'),
      value: dataset ? `${dataset.id}${dataset.version ? ` · ${dataset.version}` : ''}` : pending,
      mono: !!dataset,
      help: tr('The data snapshot bound to the Study, by id and version.', '与研究绑定的数据快照（标识与版本）。'),
      frozen,
    },
    {
      id: 'interval',
      label: tr('Bar interval', 'K 线周期'),
      value: typeof interval === 'string' ? interval : !study ? pending : interval === null ? tr('Not recorded for this Run’s dataset', '本次运行的数据集未记录') : unpublished,
      mono: typeof interval === 'string',
      help: bound ? uiText('The length of one bar in the bound dataset.') : tr('The length of one bar, as recorded by the dataset snapshot this Run hashed. Horizons and windows count these bars. A dataset without an AutoQuant snapshot, or whose snapshot changed after the Run, records none.', '一根 K 线的长度，取自本次运行所哈希的数据集快照中的记录。预测周期和窗口都按这种 K 线计数。数据集没有 AutoQuant 快照，或快照在运行后被改动时，不记录此项。'),
      frozen,
    },
    {
      id: 'universe',
      label: tr('Universe', '资产范围'),
      value: bound ? [bound.predictionAssets.join(', '), modeWords(bound.evaluationMode, tr)].join(' · ') : assets
        ? [
            tr(`${assets.length} prediction ${assets.length === 1 ? 'asset' : 'assets'}`, `${assets.length} 项预测资产`),
            ...(mode ? [modeWords(mode, tr)] : []),
            ...(datasetAssets.length > assets.length ? [tr(`${datasetAssets.length} in the dataset`, `数据集共 ${datasetAssets.length} 项`)] : []),
          ].join(' · ')
        : pending,
      detail: assets && assets.length > 0 ? assets.join(', ') : undefined,
      help: tr('Assets whose outcomes the Judge evaluates. Other assets in the dataset supply causal context only.', 'Judge 评估其结果的资产。数据集中的其他资产只提供因果上下文。'),
      frozen,
    },
    {
      id: 'horizon',
      label: tr('Forward horizon', '前瞻周期'),
      value:
        primary == null
          ? pending
          : tr(`${primary}-bar primary`, `主周期 ${primary} 个周期`) + (context.length > 0 ? tr(` · context ${context.join(', ')}`, ` · 参考 ${context.join(', ')}`) : ''),
      help: tr('Bars between the signal and the outcome it predicts. Only the primary horizon selects the candidate; the others are reported for context.', '信号与其所预测结果之间相隔的周期数。只有主周期参与候选选择；其余周期仅作参考报告。'),
      frozen,
    },
    {
      id: 'groups',
      label: tr('Groups', '分组数'),
      value: !study
        ? !bound ? pending : bound.evaluationMode === 'cross-sectional' ? String(bound.quantiles) : uiTemplate('{0} configured; unused for temporal evaluation', [bound.quantiles])
        : sheet?.status === 'available' && sheet.quantiles
          ? String(sheet.quantiles)
          : sheet?.status === 'protocol-unavailable'
            ? tr('None: temporal evaluation', '无：时间序列评估')
            : unpublished,
      mono: sheet?.status === 'available' && !!sheet.quantiles,
      help: tr('Factor-sorted groups of the tear sheet, lowest to highest factor value.', '因子报告中按因子值从低到高排序的分组。'),
      frozen: tr(
        `Frozen by the Study. The count is chosen when a Study is created (${choiceList(offered, ' or ', ', ')} in the new-idea form); another count means a new Study.`,
        `由研究冻结。分组数在新建研究时选择（新想法表单中可选 ${choiceList(offered, ' 或 ', '、')}）；换一个分组数就要新建研究。`,
      ),
    },
    {
      id: 'direction',
      label: tr('Direction', '因子方向'),
      value: direction !== undefined ? directionWords(direction, tr) : study ? unpublished : pending,
      help: tr('The claim is one-sided: the Judge tests whether higher factor values go with higher outcomes. There is no direction switch. Flipping the sign after seeing a result is another trial: author the negated factor as a new candidate, and it is counted.', '假设是单向的：Judge 检验因子值越高是否对应越高的结果。这里没有方向开关。看到结果后再翻转符号就是另一次试验：把取负后的因子写成新的候选，它会被计入试验次数。'),
      frozen: tr('Fixed by the Study’s factor claim.', '由研究的因子假设固定。'),
    },
    {
      id: 'cost',
      label: tr('Cost model', '成本模型'),
      value: !study
        ? !bound ? pending : bound.costModel ? uiTemplate('{0} bps on traded notional', [bound.costModel.baseCostBps]) : uiText('No cost model declared')
        : costPublished
          ? sheet.costModel
            ? `${sheet.costModel.baseCostBps} bps · ${sheet.costModel.model}` + (sheet.status === 'protocol-unavailable' ? tr(' · unused: no tear sheet under temporal evaluation', ' · 未使用：时间序列评估不绘制因子报告') : '')
            : tr('None: no net line is drawn', '无：不绘制扣成本曲线')
          : unpublished,
      mono: costPublished && !!sheet.costModel && sheet.status === 'available',
      help: tr('Linear cost on target changes, used only for the tear sheet’s cost-adjusted long-short line. Gross figures ignore it.', '按目标变动线性计费的成本，只用于因子报告中扣成本后的多空曲线。毛收益数字不含此成本。'),
      frozen,
    },
    {
      id: 'splits',
      label: tr('Split protocol', '数据划分'),
      value: protocol
        ? [
            protocol.splits.method,
            tr(`${protocol.selectionSplit} selects`, `${protocol.selectionSplit === 'validation' ? SPLIT_LABEL.validation : protocol.selectionSplit}用于选择`),
            testWords(protocol.testRole, tr),
          ].join(' · ')
        : bound ? [bound.splitMethod === 'dataset-fixed-chronological-60-20-20' && uiText('Chronological: 60% training, 20% validation, 20% test'),
            bound.selectionAuthority === 'validation-only' && uiText('Validation only'), bound.testRole === 'visible-audit' && uiText('Test (visible audit)')].filter(Boolean).join(' · ') : pending,
      help: protocol?.testEntersSelection === false
        ? tr('The window is cut by time. Only the selection split chooses the candidate; the test split never enters selection.', '窗口按时间切分。只有选择用的划分决定候选；测试集从不参与选择。')
        : tr('The window is cut by time into the splits below.', '窗口按时间切分为下列数据划分。'),
      frozen,
    },
    ...shown.map((sp): ParamRow => ({
      id: `split-${sp}`,
      label: SPLIT_LABEL[sp],
      value: windows?.[sp] ? range(windows[sp].start, windows[sp].end) : '—',
      mono: true,
      help: sp === 'test'
        ? tr('Dates of the test split. It is an audit: it is shown here only because this Run’s protocol makes the test a visible diagnostic.', '测试集的日期。它只用于审计：仅因本次运行的协议将测试集设为可见诊断，才在此显示。')
        : tr(`Dates of the ${sp} split.`, `${SPLIT_LABEL[sp]}的日期。`),
      frozen,
    })),
  ]
  return rows
}

/**
 * The Study's frozen analysis parameters, one labelled row each with a "?" and a lock. There is deliberately no
 * control here: the Study froze these values so trials stay comparable, and none of them can be edited in place.
 */
/** The parameters a researcher sets first; `compact` shows these as a two-column grid and folds the rest. */
const PRIMARY_PARAMS = ['window', 'horizon', 'groups', 'direction', 'universe']

/**
 * `editor` (compact only) replaces the five primary rows with the factor page's draft controls for a new Study; this
 * panel itself stays read-only, and the frozen-value lock and its "why frozen" note then apply to the folded rows only.
 */
export function StudyParams({ study, request = null, intake, aside, footer, compact = false, editor, groupChoices }: { study: ParamStudy | null; request?: ParamRequest | null; intake?: BoundFactorIntake; aside?: ReactNode; footer?: ReactNode; compact?: boolean; editor?: ReactNode; groupChoices?: readonly number[] | null }) {
  const language = useLanguage()
  const tr: Tr = (en, zh) => translate(language, en, zh)
  const [open, setOpen] = useState(true)
  const heading = useId()
  const body = useId()
  const rows = studyParamRows(study, request, tr, intake, groupChoices)
  const bound = study ? undefined : intake?.study.factorParameters
  const studyId = study?.run.studyId ?? (bound ? intake?.study.id : undefined)
  const rowOf = (row: ParamRow) => (
    <div className="sp-row" key={row.id} data-param={row.id}>
      <dt>
        <span className="sp-label">{row.label}</span>
        <Info label={tr(`${row.label}: what it means`, `${row.label}：含义`)}>
          <p>{row.help}</p>
          {row.detail && <p className="mono" translate="no">{row.detail}</p>}
          <p>{row.frozen}</p>
        </Info>
      </dt>
      <dd>
        <span className={row.mono ? 'sp-value mono' : 'sp-value'} translate={row.mono ? 'no' : undefined} title={compact && typeof row.value === 'string' ? row.value : undefined}>{row.value}</span>
        <span className="sp-lock" role="img" aria-label={row.frozen} title={row.frozen}><Icon name="lock" /></span>
      </dd>
    </div>
  )
  return (
    <section className={compact ? 'sp sp--compact' : 'sp'} aria-labelledby={heading}>
      <div className="sp-head">
        {!editor && <span className="wb-lock" role="img" aria-label={tr('Locked', '已锁定')}><Icon name="lock" /></span>}
        <h3 className="sp-title" id={heading}>{tr('Analysis parameters', '分析参数')}</h3>
        {studyId && <span className="sp-study small faint">{tr('frozen by Study', '由研究冻结')} <span className="mono" translate="no">{studyId}</span></span>}
        {!editor && <Info label={tr('Analysis parameters: why frozen', '分析参数：为何冻结')}>
          <p>{uiText("Fixed by the Study so results stay comparable. The analysis window, horizon, splits and universe cannot be changed here; only the candidate source and the hypothesis can.")}</p>
        </Info>}
        <span className="sp-tools">
          {aside}
          <button type="button" className="wb-link" aria-expanded={open} aria-controls={body} onClick={() => setOpen((v) => !v)}>
            {open ? tr('Hide', '收起') : tr('Show', '展开')}
          </button>
        </span>
      </div>
      <div id={body} hidden={!open}>
        {compact
          ? <>
            {editor ?? <dl className="sp-rows">{rows.filter(r => PRIMARY_PARAMS.includes(r.id)).map(rowOf)}</dl>}
            <details className="sp-more"><summary>{tr('More parameters', '更多参数')}</summary><dl className="sp-rows">{rows.filter(r => !PRIMARY_PARAMS.includes(r.id)).map(rowOf)}</dl></details>
          </>
          : <dl className="sp-rows">{rows.map(rowOf)}</dl>}
        {bound?.crossSection && <><h4>{uiText('Declared cross-section')}</h4><DeclarationSummary declaration={bound.crossSection} />
          {bound.crossSection.table && <p>{uiTemplate('Fingerprint: {0}', [bound.crossSection.table.sha256.slice(0, 12)])}</p>}</>}
        {footer}
      </div>
    </section>
  )
}
