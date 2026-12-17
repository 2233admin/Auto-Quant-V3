import type { ProjectSnapshot } from '../api'
import { Section } from '../design/layout'
import { Icon } from '../design/icons'
import { when } from '../format'
import { translate, uiText, uiValue, useLanguage } from '../i18n'
import { routeHref } from '../route'
import { factorRuns, factorVersions, runHeadline, valueColumn, versionOfRun } from './factorVersionsData'
import { HeadlineHead, HeadlineValue } from './FactorVersions'
import { CompactSpark, compactCurveDrawable } from '../library/LibraryCards'
import { runPoints } from '../library/runColumns'
import { useHistory, type HistoryRun } from '../library/runHistoryApi'
import './versions.css'

/** The Run's compact curve as the Run history table draws it; a dash when Core published none, nothing while loading. */
export function RunCurve({ row, loading }: { row: HistoryRun | undefined; loading: boolean }) {
  if (loading) return null
  const points = row ? runPoints(row) : []
  return row && compactCurveDrawable(row.curveKind, points) ? <CompactSpark kind={row.curveKind} points={points} partition={row} /> : <span className="faint">—</span>
}

/**
 * Every Factor Run of this Project, newest first, each with its compact curve from this Project's Run history; successful
 * Runs can open their diagnostics. Read-only.
 */
export function FactorAnalysisHistory({ project, shownRunId }: { project: ProjectSnapshot; shownRunId: string }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const runs = factorRuns(project)
  // Version labels are numbered within each Study, as the Versions tab numbers them.
  const sets = new Map(project.studies.map((s) => [s.id, factorVersions(project, s.id)]))
  const versionsOf = (studyId: string) => sets.get(studyId) ?? factorVersions(project, studyId)
  const column = valueColumn(null, runs.map((r) => runHeadline(r).metric))
  const history = useHistory(`${runs.length}:${runs[0]?.startedAt ?? ''}`, project.id)
  const curves = new Map(history.rows.map((r) => [r.id, r]))
  return (
    <Section
      title={tr('Analysis history', '分析历史')}
      id="sec-analyses"
      icon={<Icon name="runs" />}
      micro="ANALYSES"
    >
      {runs.length === 0 ? (
        <p className="small muted">{tr('This Project has no Factor Run yet.', '本项目还没有因子运行。')}</p>
      ) : (
        <div className="tablewrap fv-wrap">
          <table className="tbl fv-t">
            <caption className="sr-only">{tr('Factor Runs of this Project', '本项目的因子运行')}</caption>
            <thead>
              <tr>
                <th scope="col">{tr('Started (UTC)', '开始时间（UTC）')}</th>
                <th scope="col">{tr('Study', '研究')}</th>
                <th scope="col">{tr('Status', '状态')}</th>
                <th scope="col">{tr('Decision', '决定')}</th>
                <HeadlineHead metric={column.metric} />
                <th scope="col" className="fv-curve">{uiText('Curve')}</th>
                <th scope="col"><span className="sr-only">{tr('Evidence', '证据')}</span></th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => {
                const shown = r.id === shownRunId
                const origin = versionOfRun(versionsOf(r.studyId), r.id)
                const headline = runHeadline(r)
                return (
                  <tr key={r.id} className={shown ? 'is-selected' : undefined} aria-current={shown ? 'true' : undefined}>
                    <th scope="row" className="mono small" title={r.id}>{when(r.startedAt)}</th>
                    <td className="mono small" translate="no">{r.studyId}</td>
                    <td>{uiValue(r.status)}</td>
                    <td>
                      {origin?.kind === 'version' ? (
                        <><span translate="no">{origin.version.label}</span> · {uiValue(origin.version.experiment.verdict)}</>
                      ) : origin?.kind === 'baseline' ? (
                        tr('Session baseline', '会话基线')
                      ) : (
                        <span className="faint">{tr('Not evaluated in a Session', '未在会话中评估')}</span>
                      )}
                    </td>
                    <HeadlineValue metric={headline.metric} value={headline.value} named={column.perRow} />
                    <td className="fv-curve"><RunCurve row={curves.get(r.id)} loading={history.loading} /></td>
                    <td>
                      {r.status !== 'succeeded' ? (
                        <span className="muted">{uiText('Factor diagnostics require a successful Run.')}</span>
                      ) : shown ? (
                        <span className="fv-shown">{tr('Shown above', '已在上方显示')}</span>
                      ) : (
                        <a href={routeHref({ view: 'factor', id: project.id, run: r.id })} aria-label={tr(`Show the evidence of the Run started ${when(r.startedAt)} UTC`, `查看 ${when(r.startedAt)} UTC 开始的运行的证据`)}>
                          {tr('Show', '查看')}
                        </a>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  )
}
