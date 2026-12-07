import type { ProjectSnapshot } from '../api'
import { Section } from '../design/layout'
import { Icon } from '../design/icons'
import { when } from '../format'
import { translate, uiText, uiValue, useLanguage } from '../i18n'
import { routeHref } from '../route'
import { factorRuns, factorVersions, runHeadline, valueColumn, versionOfRun } from './factorVersionsData'
import { HeadlineHead, HeadlineValue } from './FactorVersions'
import './versions.css'

/** Every Factor Run of this Project, newest first; successful Runs can open their diagnostics. Read-only. */
export function FactorAnalysisHistory({ project, shownRunId }: { project: ProjectSnapshot; shownRunId: string }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const runs = factorRuns(project)
  // Version labels are numbered within each Study, as the Versions tab numbers them.
  const sets = new Map(project.studies.map((s) => [s.id, factorVersions(project, s.id)]))
  const versionsOf = (studyId: string) => sets.get(studyId) ?? factorVersions(project, studyId)
  const column = valueColumn(null, runs.map((r) => runHeadline(r).metric))
  return (
    <Section
      title={tr('Analysis history', '分析历史')}
      id="sec-analyses"
      icon={<Icon name="runs" />}
      micro="ANALYSES"
      caption={tr('Every Factor Run of this Project, newest first. Showing one opens its evidence above, the same as the Run selector. Version labels count within each Study. Values are on the validation split.', '本项目的每次因子运行，最新的在前。点击查看会在上方打开其证据，与运行选择器相同。版本标签在各研究内分别编号。数值来自验证集。')}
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
