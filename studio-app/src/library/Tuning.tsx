import { coreWord, translate, uiTemplate, uiText, uiValue, useLanguage } from '../i18n'
import { useMemo, useState } from 'react'
import type { ProjectSnapshot, ProjectSummary, SessionSnapshot, TrialRow, WorkspaceSummary } from '../api'
import { Info } from '../components/Info'
import { MetricTile } from '../components/MetricTile'
import { Section } from '../design/layout'
import { num, plural, pct, ret, when } from '../format'
import { Notice } from '../Notice'
import type { NeighborConfig } from '../pages/portfolio/portfolioTypes'
import { routeHref } from '../route'
import { loadState, sessionOf, useAllProjects, type Loaded } from './data'
import { useReservedRows } from '../components/reserve'
import { DataTable, type Col } from './DataTable'
import { Empty, LoadNote, PageHead } from './parts'
import { Loading } from '../components/States'
import { AttemptMatrix, MatrixLegend, selectionSplitNote, TrialSpend } from './TuningMatrix'
import { AttemptRunChart, OverlaidCurves } from './TuningCurves'
import { attemptsOf, currentPicks, declaredSelectionSplit, togglePick } from './tuningAttempts'
/** Trial as the Session decision matrix publishes it; `metrics` is only read for display. */
type Trial = TrialRow & { metrics?: Record<string, number | null> }
type Matrix = {
  /** Core's metric family of the Session (`factor`, `portfolio`, `rl-policy`, `generic`). */
  metricFamily?: string
  objective?: { direction?: string; metric?: string; minimumImprovement?: number }
  scope?: { trialLimit: number; totalCandidateTrials: number; displayedCandidateTrials: number; omittedCandidateTrials: number }
  trials?: Trial[]
}

type Phase = 'queued' | 'running' | 'done' | 'failed'

/** Maps the server's trial status string to a counter. Unknown words count as failed so nothing is silently dropped. */
export function phaseOf(t: Pick<TrialRow, 'status' | 'verdict'>): Phase {
  const s = t.status.toLowerCase()
  if (s === 'succeeded' && t.verdict !== 'CRASH') return 'done'
  if (s === 'queued' || s === 'pending' || s === 'proposed') return 'queued'
  if (s === 'running' || s === 'started' || s === 'in-progress') return 'running'
  return 'failed'
}

const matrixOf = (s: SessionSnapshot): Matrix | null => (s.decisionMatrix as Matrix | null | undefined) ?? null
const trialsOf = (s: SessionSnapshot): Trial[] => matrixOf(s)?.trials ?? []

// ----------------------------------------------------------------------------------------------- index

type Task = { key: string; project: ProjectSummary; session: SessionSnapshot; id: string; status: string; studyId: string; metric: string | null; trials: Trial[]; updated: string | null }

function tasksOf(all: Loaded[]): Task[] {
  return all.flatMap((l) =>
    (l.project?.sessions ?? []).map((session) => {
      const s = sessionOf(session)
      return {
        key: `${l.summary.id}/${s.id}`,
        project: l.summary,
        session,
        id: s.id,
        status: s.status,
        studyId: s.studyId,
        metric: matrixOf(session)?.objective?.metric ?? null,
        trials: trialsOf(session),
        updated: session.session?.updatedAt ?? null,
      }
    }),
  )
}

export function TuningIndex({ all, go }: { all: Loaded[]; go: (href: string) => void }) {
  const language = useLanguage()
  const t = (en: string, zh: string) => translate(language, en, zh)
  const rows = useMemo(() => tasksOf(all), [all])
  const { loading } = loadState(all)
  const reserved = useReservedRows('tuning-index', loading > 0 ? null : rows.length, 4)
  const href = (t: Task) => routeHref({ view: 'tuning', id: t.project.id })
  const count = (t: Task, p: Phase) => t.trials.filter((x) => phaseOf(x) === p).length
  const cols: Col<Task>[] = [
    {
      id: 'session',
      label: t('Tuning task (Session)', '调优任务（会话）'),
      rowHeader: true,
      sort: (t) => t.id,
      render: (t) => (
        <>
          <a href={href(t)} className="mono" translate="no">{t.id.replace(/^session-/, '')}</a>
          <span className="faint small" translate="no">{t.project.name}</span>
        </>
      ),
    },
    { id: 'study', label: t('Study', '研究'), sort: (t) => t.studyId, render: (t) => <span className="mono small" translate="no">{t.studyId}</span> },
    { id: 'status', label: t('Status', '状态'), sort: (t) => t.status, render: (t) => t.status ? uiText(t.status) : '—' },
    { id: 'objective', label: t('Objective', '目标'), sort: (t) => t.metric, render: (row) => (row.metric ? <span className="mono small" translate="no">{row.metric}</span> : <span className="faint small">{t('not published', '未发布')}</span>) },
    { id: 'trials', label: uiText('Session evaluated Runs (including baseline)'), align: 'r', sort: (t) => t.session.selectionIntegrity?.evaluatedRuns ?? null, render: (t) => t.session.selectionIntegrity?.evaluatedRuns ?? '—' },
    { id: 'done', label: uiText('Done (displayed rows)'), align: 'r', sort: (t) => count(t, 'done'), render: (t) => count(t, 'done') },
    { id: 'failed', label: uiText('Failed (displayed rows)'), align: 'r', sort: (t) => count(t, 'failed'), render: (t) => count(t, 'failed') },
    { id: 'updated', label: t('Updated (UTC)', '更新时间 (UTC)'), sort: (t) => t.updated, render: (t) => <span className="mono">{when(t.updated)}</span> },
  ]
  return (
    <div className="pg">
      <PageHead
        icon="tuning" micro="TUNING"
        title={t('Tuning tasks', '调优任务')}
        lede={language === 'zh' ? `共 ${rows.length} 个会话，来自 ${new Set(rows.map((r) => r.project.id)).size} 个项目。点击行以查看详情。` : uiTemplate("{0} across {1}. Click a row to open it.", [plural(rows.length, 'Session'), plural(new Set(rows.map((r) => r.project.id)).size, 'Project')])}
        info={<p>{t('A Session is the closest thing here to a tuning task: a baseline and its recorded candidate trials.', '会话包含一个基线及其记录的候选试验。')}</p>}
      />
      <LoadNote all={all} />
      {loading > 0 ? (
        // Rows arrive one Project at a time; showing them as they come re-sorted and pushed the list down on every
        // reply. The placeholder is as tall as the table was last time, and the table replaces it in one step.
        <Loading minHeight={84 + 49 * reserved} />
      ) : rows.length === 0 ? (
        <Empty kind="message">{t('No Session was found in this Workspace, so there are no trials to list.', '此工作区没有会话，因此没有可列出的试验。')}</Empty>
      ) : (
        <DataTable rows={rows} cols={cols} rowKey={(t) => t.key} href={href} go={go} initial={{ id: 'updated', dir: -1 }} caption={uiText("Sessions across all Projects")} />
      )}
    </div>
  )
}

// ----------------------------------------------------------------------------------------------- detail

type Ranked = Trial & { rank: number | null }

function rankTrials(trials: Trial[], direction: string | undefined): Ranked[] {
  const sign = direction === 'minimize' ? 1 : -1
  const valued = trials.filter((t) => typeof t.primaryValue === 'number' && Number.isFinite(t.primaryValue)).sort((a, b) => ((a.primaryValue as number) - (b.primaryValue as number)) * sign)
  const rank = new Map(valued.map((t, i) => [t.runId, i + 1]))
  return trials.map((t) => ({ ...t, rank: rank.get(t.runId) ?? null }))
}

function Counters({ trials }: { trials: Trial[] }) {
  const language = useLanguage()
  const n = (p: Phase) => trials.filter((t) => phaseOf(t) === p).length
  return (
    <dl className="lib-counters">
      <MetricTile label={translate(language, 'Queued', '排队中')} value={String(n('queued'))} />
      <MetricTile label={translate(language, 'Running', '运行中')} value={String(n('running'))} />
      <MetricTile label={translate(language, 'Done', '已完成')} value={String(n('done'))} />
      <MetricTile label={translate(language, 'Failed', '失败')} value={String(n('failed'))} />
    </dl>
  )
}

function Ranking({ trials, direction, projectId, go, picks }: { trials: Trial[]; direction?: string; projectId: string; go: (href: string) => void; picks: string[] }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const rows = useMemo(() => rankTrials(trials, direction), [trials, direction])
  const href = (t: Ranked) => routeHref({ view: 'run', id: projectId, run: t.runId })
  const cols: Col<Ranked>[] = [
    { id: 'rank', label: tr('Rank', '排名'), align: 'r', sort: (t) => t.rank, render: (t) => t.rank ?? '—' },
    {
      id: 'trial',
      label: tr('Trial', '试验'),
      rowHeader: true,
      sort: (t) => t.sequence,
      render: (t) => (
        <>
          <a href={href(t)}>{t.role === 'baseline' ? tr('Baseline', '基线') : language === 'zh' ? `试验 ${t.sequence}` : uiTemplate("Trial {0}", [t.sequence])}</a>
          {t.isCurrentLeader && <span className="faint small">{tr('current leader', '当前最佳')}</span>}
        </>
      ),
    },
    { id: 'hyp', label: tr('Hypothesis', '假设'), render: (t) => <span className="lib-hyp">{t.hypothesis}</span> },
    { id: 'status', label: tr('Status', '状态'), sort: (t) => t.status, render: (t) => uiText(t.status) },
    { id: 'verdict', label: tr('Verdict', '判决'), sort: (t) => t.verdict, render: (t) => <span className="mono small">{uiValue(t.verdict)}</span> },
    { id: 'value', label: tr('Objective value', '目标值'), align: 'r', sort: (t) => t.primaryValue, render: (t) => num(t.primaryValue, 4) },
    { id: 'delta', label: tr('vs baseline', '相对基线'), align: 'r', sort: (t) => t.objectiveImprovementVsBaseline, render: (t) => num(t.objectiveImprovementVsBaseline, 4) },
  ]
  return <DataTable rows={rows} cols={cols} rowKey={(t) => t.runId} href={href} go={go} initial={{ id: 'rank', dir: 1 }} caption={uiText("Trials ranked by the Session objective")} selected={(t) => picks.includes(t.runId)} />
}

const profile = (c: NeighborConfig) => c.signalProfile ?? '—'

function Neighborhood({ project }: { project: ProjectSnapshot }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const nb = project.portfolioExplorer?.parameterNeighborhood
  const data = nb?.validation
  const configs = data?.configurations ?? []
  if (!project.portfolioExplorer) {
    return <p className="muted">{tr('This Project has no Portfolio Run, so no parameter neighborhood is published. Factor and Event Study lanes publish none.', '此项目没有组合运行记录，因此没有发布参数邻域。因子和事件研究方向不会发布此信息。')}</p>
  }
  if (!nb || nb.available === false || configs.length === 0) {
    return <p className="muted">{tr('The Portfolio Run does not publish a parameter neighborhood', '组合运行没有发布参数邻域')} (<span className="mono">{uiText("parameterNeighborhood.available")}</span> {tr('is false or its configuration list is empty', '为 false 或配置列表为空')}).</p>
  }
  const agg = data?.aggregate
  const cols: Col<NeighborConfig>[] = [
    { id: 'id', label: tr('Configuration', '配置'), rowHeader: true, sort: (c) => c.id, render: (c) => <><span className="mono small" translate="no">{c.id}</span>{c.isBase && <span className="faint small">{tr('selected base', '选定基准')}</span>}</> },
    { id: 'profile', label: tr('Signal profile', '信号配置'), sort: (c) => c.signalProfile ?? null, render: (c) => profile(c) },
    { id: 'band', label: tr('No-trade band', '不交易区间'), align: 'r', sort: (c) => c.noTradeOneWay ?? null, render: (c) => num(c.noTradeOneWay, 2) },
    { id: 'sharpe', label: uiText("Net Sharpe"), align: 'r', sort: (c) => c.netSharpe ?? null, render: (c) => num(c.netSharpe, 2) },
    { id: 'delta', label: tr('vs base', '相对基准'), align: 'r', sort: (c) => c.netSharpeDeltaVsBase ?? null, render: (c) => num(c.netSharpeDeltaVsBase, 2) },
    { id: 'ret', label: tr('Total return', '总收益'), align: 'r', sort: (c) => c.totalReturn ?? null, render: (c) => ret(c.totalReturn) },
    { id: 'turn', label: tr('Turnover / yr', '年换手率'), align: 'r', sort: (c) => c.annualizedOneWayTurnover ?? null, render: (c) => `${num(c.annualizedOneWayTurnover, 1)}x` },
    { id: 'cost', label: tr('Cost drag', '成本拖累'), align: 'r', sort: (c) => c.totalCostDrag ?? null, render: (c) => pct(c.totalCostDrag, 2) },
  ]
  return (
    <>
      <p className="small">
        {plural(nb.policy?.configurationCount ?? configs.length, 'predeclared configuration')}{uiText(" around the selected base, validation split, role")}{' '}
        <span className="mono">{coreWord(nb.policy?.role)}</span>{uiText(". The other configurations are context only and never enter selection.")}{agg && <> {pct(agg.positiveNetSharpeRate, 0)}{uiText(" have a positive net Sharpe; ")}{pct(agg.signAgreementWithBaseRate, 0)}{uiText(" share the base sign.")}</>}
      </p>
      <DataTable rows={configs} cols={cols} rowKey={(c) => c.id} initial={{ id: 'sharpe', dir: -1 }} caption={uiText("Parameter neighborhood, validation split")} />
      <p className="small lib-after">
        <a href={routeHref({ view: 'portfolio', id: project.id })}>{uiText("Open the Portfolio page")}</a>{uiText(" for the matrix and the test audit.")}</p>
    </>
  )
}

/**
 * One Session of the tuning view. The page passes `picks` and `onPicks` so the user's picks outlive a remount (the
 * workspace poll shows Loading whenever a new Run lands); without them the view keeps its own picks, as in tests.
 */
export function SessionView({ project, session, go, picks: held, onPicks }: { project: ProjectSnapshot; session: SessionSnapshot; go: (href: string) => void; picks?: string[]; onPicks?: (picks: string[]) => void }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const m = matrixOf(session)
  const trials = trialsOf(session)
  const attempts = useMemo(() => attemptsOf(session), [session])
  const [own, setOwn] = useState<string[]>()
  const [released, setReleased] = useState<string | null>(null)
  const picks = currentPicks(onPicks ? held : own, attempts)
  const toggle = (runId: string) => {
    const next = togglePick(picks, runId)
    if (onPicks) onPicks(next.picks)
    else setOwn(next.picks)
    setReleased(next.released)
  }
  const s = sessionOf(session)
  const fam = session.selectionIntegrity?.researchFamily
  const metric = m?.objective?.metric ?? null
  const split = declaredSelectionSplit(session)
  return (
    <>
      <p className="muted small">{uiText("Session ")}<span className="mono" translate="no">{s.id}</span> · {s.status ? uiText(s.status) : uiText("status not published")}{uiText(" · Study ")}<span className="mono" translate="no">{s.studyId}</span>
        {m?.objective && <>{uiText(" · objective: ")}{m.objective.direction ?? '—'} <span className="mono" translate="no">{m.objective.metric ?? '—'}</span>{typeof m.objective.minimumImprovement === 'number' && <>{uiText(", minimum improvement ")}{m.objective.minimumImprovement}</>}</>}
      </p>
      {attempts.length === 0 ? (
        <Empty>{tr('This Session has no recorded trials yet.', '此会话还没有记录试验。')}</Empty>
      ) : (
        <>
          {trials.length > 0 && <Section title={tr('Counters', '试验计数')} id="tn-counters" caption={tr("Counted from each trial's recorded status.", '根据每次试验记录的状态计数。')}>
            <Counters trials={trials} />
            <p className="muted small">
              {tr('Counted from finished trials.', '根据已完成的试验计数。')}
              <Info label={tr('About the counters', '关于计数')}>
                <p>
                  {tr('Trials are written when they finish, so Queued and Running stay at 0 unless the server publishes a live queue.', '试验完成后才会记录，因此除非服务端发布实时队列，排队中和运行中数量会保持为零。')}
                  {m?.scope && m.scope.omittedCandidateTrials > 0 && <> {language === 'zh' ? `此视图省略了 ${m.scope.omittedCandidateTrials} 次候选试验（上限 ${m.scope.trialLimit}）。` : uiTemplate("{0} candidate trials are omitted from this view (limit {1}).", [m.scope.omittedCandidateTrials, m.scope.trialLimit])}</>}
                  {fam && <> {language === 'zh' ? `此研究族共计 ${fam.totalExecutions} 次执行。` : uiTemplate("{0} executions are counted in this research family.", [fam.totalExecutions])}</>}
                </p>
              </Info>
            </p>
          </Section>}
          <Section title={tr('Attempt status', '尝试状态')} id="tn-matrix" caption={tr('One cell per attempt in sequence order, with its decision and objective value; B is the baseline. Click cells to pick up to four attempts for the curves and the ranked table.', '每格代表一次尝试，按顺序排列，显示决定和目标值；B 为基线。点击格子可选取最多四次尝试，用于曲线和排名表。')}>
            <TrialSpend session={session} shown={attempts.length} />
            <MatrixLegend attempts={attempts} picks={picks} />
            <AttemptMatrix attempts={attempts} picks={picks} metric={metric} onToggle={toggle} released={released} />
          </Section>
          <Section title={tr('Curves', '曲线')} id="tn-curves" caption={tr('Published values only; test-split points appear only where Core publishes a visible test audit.', '仅绘制已发布数值；只有 Core 发布了可见的测试审计时，才绘制测试集的点。')}>
            <OverlaidCurves projectId={project.id} attempts={attempts} picks={picks} family={m?.metricFamily ?? null} />
            <AttemptRunChart attempts={attempts} metric={metric} split={split} />
          </Section>
          <Section title={tr('Ranked values', '结果排名')} id="tn-ranking" caption={trials.length > 0 ? tr(`Ordered by the Session objective. ${selectionSplitNote(split, tr)} Picked attempts are highlighted.`, `按会话目标排序。${selectionSplitNote(split, tr)}已选尝试会高亮显示。`) : undefined}>
            {trials.length > 0
              ? <Ranking trials={trials} direction={m?.objective?.direction} projectId={project.id} go={go} picks={picks} />
              : <p className="muted small">{tr('Core published no decision matrix rows for this Session, so there is no ranked table.', 'Core 没有为此会话发布决策矩阵行，因此没有排名表。')}</p>}
          </Section>
        </>
      )}
    </>
  )
}

function Detail({ workspace, all, id, go }: { workspace: WorkspaceSummary | null; all: Loaded[]; id: string; go: (href: string) => void }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const item = all.find((l) => l.summary.id === id)
  const [chosen, setChosen] = useState('')
  // Picks per Session live here: Detail stays mounted while a new Run reloads the Project, SessionView does not.
  const [picksBySession, setPicksBySession] = useState<Record<string, string[]>>({})
  if (!workspace || (item && item.state === 'loading')) return <div className="pg"><Loading label={uiText("Loading…")} minHeight={240} /></div>
  if (!item) return <div className="pg"><Notice kind="error" label={uiText("Error")} title={uiText("Unknown Project.")} subtitle={id} /><p><a href={routeHref({ view: 'tuning' })}>{uiText("Back to tuning tasks")}</a></p></div>
  const project = item.project
  if (!project) return <div className="pg"><Notice kind="error" label={uiText("Error")} title={uiText("Could not load this Project")} subtitle={id} /></div>
  const sessions = project.sessions
  const session = sessions.find((s) => sessionOf(s).id === chosen) ?? sessions[0]
  return (
    <div className="pg">
      <PageHead icon="tuning" micro="TUNING" title={`${tr('Tuning', '调优')} · ${project.name}`} lede={language === 'zh' ? `${sessions.length} 个会话。仅供查看。` : uiTemplate("{0}. Read-only.", [plural(sessions.length, 'Session')])} info={<p>{tr('The per-trial view reads the Session decision matrix; nothing is run or changed from here.', '逐次试验视图读取会话决策矩阵；此处不会运行或修改内容。')}</p>} />
      {sessions.length > 1 && (
        <label className="lib-field">
          <span>{tr('Session', '会话')}</span>
          <select value={sessionOf(session).id} onChange={(e) => setChosen(e.target.value)}>
            {sessions.map((s) => <option key={sessionOf(s).id} value={sessionOf(s).id}>{sessionOf(s).id} ({uiValue(sessionOf(s).status)})</option>)}
          </select>
        </label>
      )}
      {session ? <SessionView key={sessionOf(session).id} project={project} session={session} go={go} picks={picksBySession[sessionOf(session).id]} onPicks={(picks) => setPicksBySession((all) => ({ ...all, [sessionOf(session).id]: picks }))} /> : <Empty>{tr('This Project has no Session, so there is no tuning task to show.', '此项目没有会话，因此没有可显示的调优任务。')}</Empty>}
      <Section title={tr('Parameter neighborhood', '参数邻域')} id="tn-neighborhood" caption={tr('Published by the Portfolio lane only.', '仅由组合研究方向发布。')}>
        <Neighborhood project={project} />
      </Section>
      <Section title={tr('Not available', '暂不可用')} id="tn-na" caption={tr('The reference tuning view shows these; this Studio does not, and says so instead of drawing something.', '以下功能在当前 Studio 中不可用。')}>
        <ul className="lib-na">
          <li><strong>{tr('Declared parameter grid.', '声明的参数网格。')}</strong> <span className="muted">{tr('Core records attempts as free-form hypotheses, not as cells of a grid declared before the first trial, so the matrix is laid out in sequence order, not on parameter axes.', 'Core 把尝试记录为自由形式的假设，而不是在第一次试验前声明的网格单元，因此矩阵按顺序排列，而不是按参数轴排列。')}</span></li>
          <li><strong>{tr('Per-attempt curves outside the Factor lane.', '因子方向以外的逐次曲线。')}</strong> <span className="muted">{tr('Only Factor Runs publish a curve through the Run comparison; other lanes publish one objective value per attempt, drawn in the run chart instead.', '只有因子运行通过运行对比发布曲线；其他方向每次尝试只发布一个目标值，改在序列图中绘制。')}</span></li>
          <li><strong>{tr('Live queue and parallel workers.', '实时队列和并行任务。')}</strong> <span className="muted">{tr('Trials are recorded after they finish; there is no queued or running state in the payload.', '试验完成后才记录，数据中没有排队中或运行中状态。')}</span></li>
          <li><strong>{tr('Apply best parameters.', '应用最佳参数。')}</strong> <span className="muted">{tr('Studio is read-only here. Selecting a trial is a recorded Session step, not a button.', '此处为只读。选择试验是会话中记录的步骤。')}</span></li>
        </ul>
      </Section>
    </div>
  )
}

export function TuningPage({ workspace, id, go }: { workspace: WorkspaceSummary | null; id?: string; go: (href: string) => void }) {
  const all = useAllProjects(workspace)
  return id ? <Detail workspace={workspace} all={all} id={id} go={go} /> : <TuningIndex all={all} go={go} />
}
