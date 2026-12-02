import { translate, uiTemplate, uiText, uiValue, useLanguage } from '../i18n'
import { Fragment, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { WorkspaceSummary } from '../api'
import { ACTIONS_OFF_COPY, useActions } from '../actions/ActionsContext'
import { actionCall, errorCopy } from '../actions/client'
import { routeHref } from '../route'
import { Icon, SectionBar } from '../design/marks'
import './assistant.css'
import '../library/cards.css'
import { DiagnosticText } from '../components/DiagnosticText'
import { BeforeAfterView, confirmationTable } from './assistant/BeforeAfter'
import { TurnCards } from './assistant/ResultCard'
import { refsByTurn, runRefsOf } from './assistant/resultModel'
import { useProjectSnapshots, type SnapshotLoad } from './assistant/useProjectSnapshots'
import { OpenAliceHandoff } from './assistant/OpenAliceHandoff'

type Provider = { id: string; label: string; available: boolean; reason?: string | null }
type SessionStatus = 'idle' | 'running' | 'awaiting-confirmation' | 'cancelled' | 'error'
type SessionSummary = {
  id: string; title: string; provider: string; project?: string | null; status: SessionStatus
  trialBudget?: number; usedTrials?: number; updatedAt?: string
}
type Message = { id: string; role: string; content: string; at: string }
type AssistantEvent = { id: string; type: string; at: string; data: Record<string, unknown> }
type ActionPreview = {
  actionId?: string; project?: string | null; params?: Record<string, unknown> | null
  display?: string; argv?: string[] | null; commandHash?: string | null; writes?: string
  requiresSecondConfirm?: boolean
  trial?: { n?: number; m?: number; notice?: string; adjustment?: { interpretation?: string; status?: string } | null } | null
}
type PendingAction = { id: string; preview: ActionPreview }
type AssistantSession = SessionSummary & {
  trialBudget: number; usedTrials: number; messages: Message[]; events: AssistantEvent[]
  pendingAction?: PendingAction | null; error?: string | { message?: string } | null
}
type AssistantIndex = { providers: Provider[]; sessions: SessionSummary[] }

type ChatTemplate = {
  id: string
  group: 'strategy' | 'factor' | 'data' | 'tool'
  title: [string, string]
  description: [string, string]
  prompt: [string, string]
}

const CHAT_TEMPLATES: ChatTemplate[] = [
  {
    id: 'momentum-strategy', group: 'strategy',
    title: ['A-share 20-day momentum strategy', 'A 股 20 日动量策略'],
    description: ['Top 10, 5-day rebalance, 10 bp one-way cost.', '前 10，5 日调仓，单边 10 bp 成本。'],
    prompt: ['Create an A-share 20-day momentum strategy with top 10 equal weight, 5-day rebalance, 10 bp one-way cost and T+1 sell constraint.', '创建一个 A 股 20 日动量策略：等权前 10，5 日调仓，单边 10 bp 成本，卖出遵守 T+1。'],
  },
  {
    id: 'etf-grid', group: 'strategy',
    title: ['ETF grid strategy', 'ETF 网格策略'],
    description: ['510300.SH, 3% grid, 10% to 90% position.', '510300.SH，3% 网格，仓位 10% 到 90%。'],
    prompt: ['Create an ETF grid strategy on 510300.SH with 3% grid spacing and position limits from 10% to 90%.', '创建一个 510300.SH 的 ETF 网格策略：网格间距 3%，仓位限制在 10% 到 90%。'],
  },
  {
    id: 'value-quality', group: 'factor',
    title: ['Value plus quality factor', '估值加质量因子'],
    description: ['Low PB, low PE and high ROE.', '低 PB、低 PE 和高 ROE。'],
    prompt: ['Build an A-share value plus quality factor using low PB, low PE and high ROE, with missing values left blank.', '构建一个 A 股估值加质量因子：使用低 PB、低 PE 和高 ROE，缺失值留空。'],
  },
  {
    id: 'low-volatility', group: 'factor',
    title: ['Low-volatility factor', '低波动因子'],
    description: ['60-day volatility, liquidity filtered.', '60 日波动，过滤流动性。'],
    prompt: ['Build a 60-day low-volatility factor and exclude the bottom 10% by liquidity.', '构建一个 60 日低波动因子，并剔除流动性最低的 10%。'],
  },
  {
    id: 'compare-etf', group: 'data',
    title: ['Compare CSI300 and CSI500', '比较沪深 300 与中证 500'],
    description: ['ETF return, drawdown and turnover.', 'ETF 收益、回撤和换手。'],
    prompt: ['Compare CSI300 and CSI500 ETF performance over the last year, including drawdown and turnover.', '比较沪深 300 与中证 500 ETF 近一年的表现，包括回撤和换手。'],
  },
  {
    id: 'explain-verdict', group: 'tool',
    title: ['Explain a verdict', '解释判决'],
    description: ['Show the recorded ledger and next action.', '展示已记录的检查清单和下一步。'],
    prompt: ['Explain why the latest factor verdict failed and show the recorded ledger.', '解释最新的因子判决为什么失败，并展示已记录的检查清单。'],
  },
]

const CHAT_TEMPLATE_GROUPS: Array<{ id: ChatTemplate['group']; label: [string, string] }> = [
  { id: 'strategy', label: ['Strategy', '策略'] },
  { id: 'factor', label: ['Factor', '因子'] },
  { id: 'data', label: ['Data query', '数据查询'] },
  { id: 'tool', label: ['Research tool', '研究工具'] },
]

type Intake = { market: string; symbol: string; signal: string; position: string; risk: string; backtest: string }

const EMPTY_INTAKE: Intake = { market: '', symbol: '', signal: '', position: '', risk: '', backtest: '' }

/** Identifiers only. Project snapshots and hidden evidence never enter a chat from the browser. */
export type AssistantContext = { project: string; study?: string; run?: string; page?: string }
type SurfaceProps = {
  workspace: WorkspaceSummary | null
  context?: AssistantContext
  drawer?: boolean
}

const statusCopy: Record<SessionStatus, string> = {
  idle: 'Ready', running: 'Working', 'awaiting-confirmation': 'Needs your confirmation',
  cancelled: 'Stopped', error: 'Could not continue',
}
const statusZh: Record<SessionStatus, string> = { idle: '就绪', running: '研究中', 'awaiting-confirmation': '等待确认', cancelled: '已停止', error: '无法继续' }
const isWorking = (session: AssistantSession | null) =>
  session?.status === 'running' || session?.status === 'awaiting-confirmation'

function remember(key: string, value?: string | null): string | null {
  try {
    if (value === undefined) return window.localStorage.getItem(key)
    if (value) window.localStorage.setItem(key, value)
    else window.localStorage.removeItem(key)
  } catch { /* Session history remains on the server when browser storage is unavailable. */ }
  return null
}

function duration(start: string | undefined, end: number): string {
  const first = start ? Date.parse(start) : NaN
  if (!Number.isFinite(first)) return '0s'
  const seconds = Math.max(0, Math.floor((end - first) / 1000))
  return seconds >= 60 ? Math.floor(seconds / 60) + 'm ' + seconds % 60 + 's' : seconds + 's'
}

function displayCommand(data: Record<string, unknown>): string | null {
  if (typeof data.display === 'string') return data.display
  if (typeof data.command === 'string') return data.command
  const argv = Array.isArray(data.argv) ? data.argv : Array.isArray(data.command) ? data.command : null
  return argv && argv.every((part) => typeof part === 'string') ? JSON.stringify(argv) : null
}

function EventTimeline({ events, running }: { events: AssistantEvent[]; running: boolean }) {
  const language = useLanguage()
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [running])
  const visible = events.filter((event) => !/^(text[._-]?delta|message[._-]?delta|assistant[._-]?delta|delta)$/.test(event.type))
  if (!visible.length) return null
  const commands = visible.filter((event) => displayCommand(event.data ?? {}) !== null)
  const last = visible[visible.length - 1]
  const end = running ? now : Date.parse(last.at)
  return (
    <details className="assistant-timeline">
      <summary>{language === 'zh' ? `${visible.length} 条记录 · ${commands.length} 条命令 · ${duration(visible[0]?.at, end)}` : uiTemplate("{0} recorded events · {1} commands · {2}", [visible.length, commands.length, duration(visible[0]?.at, end)])}</summary>
      <ol>
        {visible.map((event) => {
          const data = event.data ?? {}
          const command = displayCommand(data)
          return (
            <li key={event.id}>
              <details>
                <summary><span>{event.type.replaceAll('_', ' ')}</span><time dateTime={event.at}>{new Date(event.at).toLocaleTimeString()}</time></summary>
                {command && <pre aria-label={uiText("Exact command")}>{command}</pre>}
                {typeof data.diff === 'string' && <pre aria-label={uiText("Proposed diff")}>{data.diff}</pre>}
                <pre aria-label={uiText("Recorded event data")}>{JSON.stringify(data, null, 2)}</pre>
              </details>
            </li>
          )
        })}
      </ol>
    </details>
  )
}

export function Confirmation({ session, busy, snapshot, onConfirm }: {
  session: AssistantSession
  busy: boolean
  /** The pending action's Project snapshot, the source of the previous kept result shown for a counted trial. */
  snapshot?: SnapshotLoad
  onConfirm: (accepted: boolean, second: boolean) => void
}) {
  const language = useLanguage()
  const t = (en: string, zh: string) => translate(language, en, zh)
  const [second, setSecond] = useState(false)
  const checkbox = useId()
  const action = session.pendingAction
  useEffect(() => setSecond(false), [action?.id, action?.preview.commandHash])
  if (!action) return null
  const preview = action.preview
  return (
    <section className="assistant-confirm" aria-label={uiText("Confirm proposed action")}>
      <h2>{t('Review the next action', '审阅下一步操作')}</h2>
      <p>{language === 'zh' ? `本对话第 ${session.usedTrials + 1} 次试验，共 ${session.trialBudget} 次。` : uiTemplate("Trial {0} of {1} in this chat.", [session.usedTrials + 1, session.trialBudget])}</p>
      {preview.trial?.m !== undefined && <p className="assistant-subtle">{language === 'zh' ? `执行后的研究族试验总数：${preview.trial.m}。这与对话预算分别计算。` : uiTemplate("Research family count after this action: {0}. This is separate from the chat budget.", [preview.trial.m])}</p>}
      <pre aria-label={uiText("Proposed command")}>{preview.display ?? JSON.stringify(preview.argv ?? [])}</pre>
      {preview.writes && <p>{preview.writes}</p>}
      {preview.trial?.notice && <p className="assistant-subtle">{preview.trial.notice}</p>}
      {preview.trial?.adjustment?.interpretation && <p className="assistant-subtle">{preview.trial.adjustment.interpretation}</p>}
      {preview.trial && <BeforeAfterView table={confirmationTable(snapshot, preview)} />}
      {preview.commandHash && <details><summary>{t('Command identity', '命令标识')}</summary><code>{preview.commandHash}</code></details>}
      {preview.requiresSecondConfirm && (
        <label className="assistant-check" htmlFor={checkbox}>
          <input id={checkbox} type="checkbox" checked={second} onChange={(event) => setSecond(event.target.checked)} disabled={busy} />
          {t('I understand that this action spends a counted trial and may expose audit evidence.', '我了解此操作会计入一次试验，并可能展示审计证据。')}
        </label>
      )}
      <div className="assistant-buttons">
        <button type="button" className="abtn" onClick={() => onConfirm(false, false)} disabled={busy}>{t('Reject', '拒绝')}</button>
        <button type="button" className="abtn abtn--primary" onClick={() => onConfirm(true, second)} disabled={busy || (preview.requiresSecondConfirm === true && !second)}>{t('Confirm and run', '确认并运行')}</button>
      </div>
    </section>
  )
}

function ArtifactLinks({ session }: { session: AssistantSession | null }) {
  const language = useLanguage()
  const refs = runRefsOf(session?.events ?? [], session?.project)
  return refs.length ? (
    <ul className="assistant-artifacts">
      {refs.map((ref) => <li key={ref.project + ':' + ref.run}><a href={routeHref({ view: 'run', id: ref.project, run: ref.run })}>{translate(language, 'Inspect Run', '查看运行记录')} <span className="mono">{ref.run}</span></a></li>)}
    </ul>
  ) : <p className="assistant-subtle">{translate(language, 'Run links appear here when an action records its result.', '操作产生运行结果后，链接会显示在这里。')}</p>
}

function IntakeFields({ value, onChange, disabled }: { value: Intake; onChange: (value: Intake) => void; disabled: boolean }) {
  const language = useLanguage()
  const t = (en: string, zh: string) => translate(language, en, zh)
  const fields: Array<{ key: keyof Intake; label: string; placeholder: string; required?: boolean }> = [
    { key: 'market', label: t('Market', '市场'), placeholder: t('A-share, ETF, futures', 'A 股、ETF、期货'), required: true },
    { key: 'symbol', label: t('Symbol', '标的'), placeholder: t('000300.SH, 510300.SH', '000300.SH、510300.SH'), required: true },
    { key: 'signal', label: t('Signal', '信号'), placeholder: t('Momentum, value, volume', '动量、估值、量能'), required: true },
    { key: 'position', label: t('Position sizing', '仓位'), placeholder: t('Top 10, equal weight', '前 10，等权') },
    { key: 'risk', label: t('Risk control', '风控'), placeholder: t('Stop loss, volatility cap', '止损、波动上限') },
    { key: 'backtest', label: t('Backtest specification', '回测规格'), placeholder: t('5-day rebalance, 10 bp cost', '5 日调仓，10 bp 成本') },
  ]
  return <div className="assistant-intake">
    {fields.map((field) => <label key={field.key}>
      <span>{field.label}{field.required && <span aria-hidden="true"> *</span>}</span>
      <input
        type="text"
        value={value[field.key]}
        placeholder={field.placeholder}
        disabled={disabled}
        aria-required={field.required ? 'true' : undefined}
        onChange={(event) => onChange({ ...value, [field.key]: event.target.value })}
      />
    </label>)}
    <p className="assistant-subtle">{t('Market, symbol and signal are required. Other fields may start with defaults.', '市场、标的和信号为必填。其余字段可以先用默认值。')}</p>
  </div>
}

function AssistantSurface({ workspace, context, drawer = false }: SurfaceProps) {
  const language = useLanguage()
  const t = (en: string, zh: string) => translate(language, en, zh)
  const actions = useActions()
  const bootstrap = actions.state.mode === 'on' ? actions.state.bootstrap : null
  const storageKey = 'aq-assistant:' + (workspace?.source.rootDir ?? '') + ':' + (context?.project ?? 'workspace')
  const [index, setIndex] = useState<AssistantIndex | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [session, setSession] = useState<AssistantSession | null>(null)
  const [provider, setProvider] = useState('claude')
  const [project, setProject] = useState(context?.project ?? '')
  const [budget, setBudget] = useState(10)
  const [draft, setDraft] = useState('')
  const [intake, setIntake] = useState<Intake>(EMPTY_INTAKE)
  const [error, setError] = useState<string | null>(null)
  const [connectionError, setConnectionError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)
  const [reload, setReload] = useState(0)
  const thread = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const sequence = useRef(0)
  const composer = useId()
  const providerField = useId()
  const projectField = useId()
  const budgetField = useId()

  useEffect(() => {
    setSelected(remember(storageKey))
    setSession(null)
    setProject(context?.project ?? '')
    setIntake(EMPTY_INTAKE)
    setIndex(null)
  }, [storageKey, context?.project])

  useEffect(() => { remember(storageKey, selected) }, [storageKey, selected])

  useEffect(() => {
    if (!bootstrap) return
    let disposed = false
    let timer: number | undefined
    const controller = new AbortController()
    const poll = async () => {
      let working = false
      let failed = false
      try {
        const catalog = await actionCall<AssistantIndex>(bootstrap, 'GET', '/api/v1/assistant', undefined, controller.signal)
        if (disposed) return
        setIndex(catalog)
        if (selected) {
          setLoading(true)
          const current = await actionCall<AssistantSession>(bootstrap, 'GET', '/api/v1/assistant/session?' + new URLSearchParams({ id: selected }), undefined, controller.signal)
          if (disposed) return
          setSession(current)
          working = isWorking(current)
        }
        setConnectionError(null)
      } catch (reason) {
        if (disposed) return
        failed = true
        const copy = errorCopy(reason, 'refresh the conversation')
        setConnectionError(copy.title + ' ' + copy.detail)
      } finally {
        if (!disposed) {
          setLoading(false)
          timer = window.setTimeout(poll, failed ? 8000 : working ? 800 : 4000)
        }
      }
    }
    void poll()
    return () => { disposed = true; controller.abort(); window.clearTimeout(timer) }
  }, [bootstrap?.token, bootstrap?.tokenHeader, selected, reload])

  const lastMessage = session?.messages[session.messages.length - 1]
  useEffect(() => {
    // Follow the newest message in a conversation; the empty template list starts at its top.
    if (thread.current) thread.current.scrollTop = session && follow.current ? thread.current.scrollHeight : session ? thread.current.scrollTop : 0
  }, [lastMessage?.id, lastMessage?.content, session?.status, session])

  const providers = index?.providers ?? []
  const selectedProvider = providers.find((item) => item.id === (session?.provider ?? provider))
  const projects = (workspace?.projects ?? []).filter((item) => item.valid && !item.externalHoldout.present)
  const boundProject = context?.project ?? session?.project ?? project
  const sealed = !!boundProject && workspace?.projects.find((item) => item.id === boundProject)?.externalHoldout.present
  const working = isWorking(session)
  const runRefs = runRefsOf(session?.events ?? [], session?.project)
  const pendingProject = session?.pendingAction?.preview.project ?? session?.project ?? null
  const snapshots = useProjectSnapshots(
    session ? [...runRefs.map((ref) => ref.project), ...(pendingProject ? [pendingProject] : [])] : [],
    [runRefs.length, session?.status ?? '', session?.pendingAction?.id ?? '', session?.usedTrials ?? 0].join(':'),
  )
  const turnCards = new Map(refsByTurn(session?.messages ?? [], runRefs).map((turn) => [turn.anchor, turn.refs]))
  const sessions = (index?.sessions ?? []).filter((item) => !context || item.project === context.project)
  const stage = session?.pendingAction ? t('Review action', '审阅操作') : session?.status === 'running' ? t('Researching', '研究中') : session?.status === 'error' ? t('Needs attention', '需要处理') : session?.messages.length ? t('Review response', '查看回复') : t('Describe your research', '描述研究需求')
  const isNewChat = selected === null && !session
  const intakeReady = !!(intake.market.trim() && intake.symbol.trim() && intake.signal.trim())
  const intakeLines = [
    intake.market.trim() ? t('Market', '市场') + ': ' + intake.market.trim() : '',
    intake.symbol.trim() ? t('Symbol', '标的') + ': ' + intake.symbol.trim() : '',
    intake.signal.trim() ? t('Signal', '信号') + ': ' + intake.signal.trim() : '',
    intake.position.trim() ? t('Position sizing', '仓位') + ': ' + intake.position.trim() : '',
    intake.risk.trim() ? t('Risk control', '风控') + ': ' + intake.risk.trim() : '',
    intake.backtest.trim() ? t('Backtest specification', '回测规格') + ': ' + intake.backtest.trim() : '',
  ].filter(Boolean)

  function newChat(nextProvider = session?.provider ?? provider) {
    sequence.current += 1
    setSelected(null)
    setSession(null)
    setProvider(nextProvider)
    setDraft('')
    setIntake(EMPTY_INTAKE)
    setError(null)
    follow.current = true
  }

  async function send(event: FormEvent) {
    event.preventDefault()
    if (!bootstrap || busy || working || (selected !== null && !session) || !draft.trim() || sealed || selectedProvider?.available !== true) return
    if (isNewChat && !intakeReady) return
    const text = isNewChat && intakeLines.length ? intakeLines.join('\n') + '\n\n' + draft.trim() : draft.trim()
    const turn = ++sequence.current
    setBusy(true)
    setError(null)
    try {
      let current = session
      if (!current) {
        const body = {
          provider, trialBudget: budget,
          ...(boundProject ? { project: boundProject } : {}),
          ...(context ? { context: { ...(context.study ? { study: context.study } : {}), ...(context.run ? { run: context.run } : {}), ...(context.page ? { page: context.page } : {}) } } : {}),
        }
        current = await actionCall<AssistantSession>(bootstrap, 'POST', '/api/v1/assistant/sessions', body)
        if (turn !== sequence.current) return
        setSelected(current.id)
        setSession(current)
      }
      const updated = await actionCall<AssistantSession>(bootstrap, 'POST', '/api/v1/assistant/message', { sessionId: current.id, content: text })
      if (turn !== sequence.current) return
      setSession(updated)
      setDraft('')
      follow.current = true
      setReload((value) => value + 1)
    } catch (reason) {
      const copy = errorCopy(reason, 'send the message')
      if (turn === sequence.current) setError(copy.title + ' ' + copy.detail)
    } finally {
      if (turn === sequence.current) setBusy(false)
    }
  }

  async function changeSession(action: 'cancel' | 'confirm', accepted = false, second = false) {
    if (!bootstrap || !session || busy) return
    setBusy(true)
    setError(null)
    try {
      const pending = session.pendingAction
      const body = action === 'cancel' ? { sessionId: session.id } : {
        sessionId: session.id, actionId: pending?.id, accepted,
        ...(pending?.preview.commandHash ? { commandHash: pending.preview.commandHash } : {}),
        secondConfirm: second,
      }
      const current = await actionCall<AssistantSession>(bootstrap, 'POST', '/api/v1/assistant/' + action, body)
      setSession(current)
      actions.jobFinished()
      setReload((value) => value + 1)
    } catch (reason) {
      const copy = errorCopy(reason, action === 'cancel' ? 'stop this turn' : 'confirm this action')
      setError(copy.title + ' ' + copy.detail)
      setReload((value) => value + 1)
    } finally { setBusy(false) }
  }

  const sessionError = typeof session?.error === 'string' ? session.error : session?.error?.message
  const canSend = !!bootstrap && !!index && !loading && (selected === null || !!session) && (!isNewChat || intakeReady) && !busy && !working && !sealed && selectedProvider?.available === true && !!draft.trim()
  return (
    <div className={'assistant' + (drawer ? ' assistant--drawer' : '')}>
      <header className="assistant-head">
        <div className="assistant-title"><Icon name="assistant" /><div><h1>{t('Local agent', '本地智能体')}</h1><p>{t('A local Claude Code or Codex session for development. Research conversations belong in OpenAlice.', '用于开发调试的本地 Claude Code 或 Codex 会话。研究对话请在 OpenAlice 中进行。')}</p></div><span className="mk" aria-hidden="true" translate="no">LOCAL AGENT</span></div>
        <label htmlFor={providerField}>{t('Local agent', '本地智能体')}
          <select id={providerField} value={session?.provider ?? provider} disabled={busy || !index} onChange={(event) => newChat(event.target.value)}>
            {!providers.some((item) => item.id === (session?.provider ?? provider)) && <option value={session?.provider ?? provider}>{t('Choose an agent', '选择智能体')}</option>}
            {providers.map((item) => <option key={item.id} value={item.id}>{uiValue(item.label)}{item.available ? '' : t(' · unavailable', ' · 不可用')}</option>)}
          </select>
        </label>
      </header>
      {!bootstrap && <div className="assistant-banner" role="status">{actions.state.mode === 'loading' ? t('Loading Studio…', '正在加载 Studio…') : language === 'zh' ? '当前为只读模式。请使用 --allow-actions 启动 Studio 以启用操作。' : ACTIONS_OFF_COPY}</div>}
      {selectedProvider?.reason && <div className="assistant-banner" role="status"><DiagnosticText value={selectedProvider.reason} /></div>}
      {sealed && <div className="assistant-banner assistant-banner--error" role="alert">{t('This Project is a sealed holdout. It cannot be attached to Assistant.', '此项目是封存留出集，无法附加到助手。')}</div>}
      {connectionError && <div className="assistant-banner assistant-banner--error" role="alert"><span>{connectionError}</span><button className="abtn" type="button" onClick={() => { setConnectionError(null); setReload((value) => value + 1) }}>{t('Retry connection', '重试连接')}</button></div>}
      {error && <div className="assistant-banner assistant-banner--error" role="alert"><span>{error}</span><button className="abtn" type="button" onClick={() => setError(null)}>{t('Dismiss', '关闭')}</button></div>}
      <div className="assistant-layout">
        <aside className="assistant-sessions" aria-label={uiText("Conversations")}>
          <button className="abtn" type="button" onClick={() => newChat()} disabled={busy}>{t('+ New chat', '+ 新建对话')}</button>
          {bootstrap && !index && <p className="assistant-subtle">{t('Loading conversations…', '正在加载对话…')}</p>}
          {index && sessions.length === 0 && <p className="assistant-subtle">{t('Your conversations will stay here.', '你的对话会保存在这里。')}</p>}
          <ul>
            {sessions.map((item) => (
              <li key={item.id}><button type="button" aria-current={selected === item.id ? 'true' : undefined} disabled={busy} onClick={() => {
                sequence.current += 1
                setSelected(item.id)
                setSession(null)
                setLoading(true)
                setDraft('')
                setError(null)
                follow.current = true
              }}><span>{item.title || t('New chat', '新建对话')}</span><small>{providers.find((p) => p.id === item.provider)?.label ?? item.provider} · {language === 'zh' ? statusZh[item.status] ?? item.status : statusCopy[item.status] ?? item.status}</small></button></li>
            ))}
          </ul>
        </aside>
        <section className="assistant-conversation" aria-label={uiText("Conversation")}>
          <div className="assistant-conversation-head">
            <Icon name="assistant" /><h2>{session?.title || t('New chat', '新建对话')}</h2>
            <span role="status">{loading && !session ? t('Loading…', '加载中…') : session ? (language === 'zh' ? statusZh[session.status] : statusCopy[session.status]) : t('Ready when you are', '准备就绪')}</span>
            {working && <button type="button" className="abtn" disabled={busy} onClick={() => void changeSession('cancel')}>{t('Stop', '停止')}</button>}
          </div>
          <div className="assistant-thread" ref={thread} onScroll={() => { const box = thread.current; if (box) follow.current = box.scrollHeight - box.scrollTop - box.clientHeight < 100 }}>
            {!session && !loading && <div className="assistant-empty assistant-empty--templates">
              <h2>{t('What would you like to investigate?', '你想研究什么？')}</h2>
              <p>{t('Start from a template, or describe the research question in your own words.', '从模板开始，或者用自己的话描述研究问题。')}</p>
              <div className="assistant-templates">
                {CHAT_TEMPLATE_GROUPS.map((group) => {
                  const items = CHAT_TEMPLATES.filter((item) => item.group === group.id)
                  if (!items.length) return null
                  return <section className="assistant-template-group" key={group.id} aria-label={t(group.label[0], group.label[1])}>
                    <h3>{t(group.label[0], group.label[1])}</h3>
                    <ul className="factor-card-grid">
                      {items.map((item) => <li className="factor-card" key={item.id}>
                        <header><h3 translate="no">{t(item.title[0], item.title[1])}</h3></header>
                        <p className="factor-card-description">{t(item.description[0], item.description[1])}</p>
                        <footer>
                          <button type="button" className="abtn" onClick={() => setDraft(t(item.prompt[0], item.prompt[1]))} disabled={busy}>{t('Use template', '使用模板')}</button>
                          <span>{t('Fill and confirm', '填入后确认')}</span>
                        </footer>
                      </li>)}
                    </ul>
                  </section>
                })}
              </div>
            </div>}
            <div role="log" aria-label={uiText("Messages")} aria-live="polite" aria-relevant="additions text">
              {(session?.messages ?? []).map((message) => <Fragment key={message.id}><article className={'assistant-message assistant-message--' + (message.role === 'user' ? 'user' : 'agent')}><header><strong>{message.role === 'user' ? t('You', '你') : message.role === 'assistant' ? selectedProvider?.label ?? t('Assistant', '助手') : message.role}</strong><time dateTime={message.at}>{new Date(message.at).toLocaleTimeString()}</time></header><div>{message.content}</div></article>{turnCards.has(message.id) && <TurnCards refs={turnCards.get(message.id) ?? []} snapshots={snapshots} />}</Fragment>)}
              {turnCards.has(null) && <TurnCards refs={turnCards.get(null) ?? []} snapshots={snapshots} />}
            </div>
            {session && <EventTimeline events={session.events} running={session.status === 'running'} />}
            {session?.pendingAction && <Confirmation session={session} busy={busy} snapshot={pendingProject ? snapshots[pendingProject] : undefined} onConfirm={(accepted, second) => void changeSession('confirm', accepted, second)} />}
            {sessionError && <p className="assistant-session-error" role="alert"><DiagnosticText value={sessionError} error /></p>}
            {session?.status === 'cancelled' && <p className="assistant-subtle" role="status">{t('Turn stopped. Retained research evidence remains in the Project.', '本轮已停止，已保留的研究证据仍在项目中。')}</p>}
            {session?.status === 'running' && <p className="assistant-subtle" role="status">{t('The local agent is working. Recorded activity appears above.', '本地智能体正在工作，操作记录显示在上方。')}</p>}
          </div>
          <form className="assistant-compose" onSubmit={(event) => void send(event)}>
            <label htmlFor={composer}>{t('Message', '消息')}</label>
            <textarea id={composer} rows={3} maxLength={16000} value={draft} disabled={busy || working || sealed} placeholder={t('Ask about your research…', '输入你的研究问题…')} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => {
              if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); event.currentTarget.form?.requestSubmit() }
            }} />
            <div><span>{t('Ctrl / ⌘ + Enter to send', 'Ctrl / ⌘ + Enter 发送')}</span><button className="abtn abtn--primary" type="submit" disabled={!canSend}>{busy ? t('Sending…', '发送中…') : t('Send', '发送')}</button></div>
          </form>
        </section>
        <aside className="assistant-inspector" aria-label={uiText("Research context")}>
          <SectionBar as="h2" icon="analysis" micro="OVERVIEW">{t('Research overview', '研究概览')}</SectionBar>
          <div className="assistant-stage" role="status"><span>{t('Current step', '当前步骤')}</span><strong>{uiValue(stage)}</strong><p>{session?.pendingAction ? t('Review the proposed action in the conversation before it runs.', '运行前请在对话中审阅提议的操作。') : session?.status === 'running' ? t('Follow the recorded activity in the conversation.', '在对话中查看操作过程。') : session?.status === 'error' ? t('See the conversation for the error and next action.', '在对话中查看错误和下一步。') : session?.messages.length ? t('Review the response and any recorded results below.', '查看回复和下方记录的结果。') : t('Choose a project and tell the assistant what you want to investigate.', '选择项目，告诉助手你想研究什么。')}</p></div>
          <SectionBar as="h2" icon="params" micro="CONTEXT">{t('Research context', '研究上下文')}</SectionBar>
          <label htmlFor={projectField}>{t('Project', '项目')}
            <select id={projectField} value={boundProject ?? ''} disabled={!!context || !!session || busy} onChange={(event) => setProject(event.target.value)}>
              <option value="">{t('Workspace', '工作区')}</option>
              {projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              {sealed && boundProject && <option value={boundProject}>{t('Sealed holdout · unavailable', '封存留出集 · 不可用')}</option>}
            </select>
          </label>
          {context?.study && <p>{t('Study', '研究')} <span className="mono">{context.study}</span></p>}
          {context?.run && <p>{t('Run', '运行')} <span className="mono">{context.run}</span></p>}
          <p className="assistant-subtle">{t('Only these object identifiers are attached. Evidence is queried through the governed aq tools.', '这里只附带对象标识；研究证据通过受约束的 aq 工具查询。')}</p>
          <SectionBar as="h2" icon="params" micro="INTAKE">{t('Intake fields', '六项清单')}</SectionBar>
          <IntakeFields value={intake} onChange={setIntake} disabled={!!session || busy} />
          <label htmlFor={budgetField}>{t('Trial budget', '试验预算')}
            <input id={budgetField} type="number" min={0} max={100} step={1} value={session?.trialBudget ?? budget} disabled={!!session || busy} onChange={(event) => setBudget(Math.max(0, Math.min(100, Math.floor(Number(event.target.value) || 0))))} />
          </label>
          <p className="assistant-subtle">{session ? (language === 'zh' ? `已使用或预留 ${session.usedTrials} / ${session.trialBudget} 次试验。` : session.usedTrials + ' of ' + session.trialBudget + ' trials spent or reserved.') : t('Fixed when the chat starts. Each proposed trial still requires your confirmation.', '对话开始时固定预算；每次试验仍需你确认。')}</p>
          <SectionBar as="h2" icon="doc" micro="ARTIFACTS">{t('Artifacts', '研究成果')}</SectionBar>
          <ArtifactLinks session={session} />
          <p className="assistant-subtle">{t('Unsupported execution is blocked by the server. Provider and isolation errors appear in the conversation.', '不受支持的执行会被服务端阻止；智能体和隔离错误会显示在对话中。')}</p>
        </aside>
      </div>
    </div>
  )
}

/** OpenAlice first; the local Claude Code / Codex surface stays available, folded, as a developer fallback. */
function LocalAgentFallback({ children }: { children: ReactNode }) {
  return (
    <details className="oa-local">
      <summary>{uiText('Local agent (developer fallback)')}</summary>
      {children}
    </details>
  )
}

export function AssistantPage({ workspace }: { workspace: WorkspaceSummary | null; go?: (href: string) => void }) {
  return (
    <div className="pg oa-page">
      <OpenAliceHandoff />
      <LocalAgentFallback><AssistantSurface workspace={workspace} /></LocalAgentFallback>
    </div>
  )
}

export function AssistantDrawer({ workspace, context, onClose }: {
  workspace: WorkspaceSummary | null
  context: AssistantContext
  onClose: () => void
}) {
  const language = useLanguage()
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => { if (element?.open) element.close() }
  }, [])
  return (
    <dialog ref={dialog} className="assistant-drawer" aria-labelledby={title} onCancel={(event) => { event.preventDefault(); onClose() }}>
      <div className="assistant-drawer-head"><h2 id={title}>{language === 'zh' ? `向助手询问这个${context.page === 'portfolio' ? '策略' : '因子'}` : uiTemplate("Ask Assistant about this {0}", [context.page === 'portfolio' ? 'strategy' : 'factor'])}</h2><button type="button" className="abtn" onClick={onClose}>{translate(language, 'Close', '关闭')}</button></div>
      <OpenAliceHandoff />
      <LocalAgentFallback><AssistantSurface workspace={workspace} context={context} drawer /></LocalAgentFallback>
    </dialog>
  )
}
