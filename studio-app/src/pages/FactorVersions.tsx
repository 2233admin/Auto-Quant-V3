import { Fragment, useState } from 'react'
import type { ProjectSnapshot } from '../api'
import { MetricInfo } from '../components/MetricInfo'
import { Section } from '../design/layout'
import { Icon } from '../design/icons'
import { signedNumber, signRole } from '../design/signConvention'
import { num, when } from '../format'
import { translate, uiText, uiValue, useLanguage } from '../i18n'
import { isSignedMetric } from '../library/runColumns'
import { useRead } from '../library/runHistoryApi'
import { bi, metricEntry } from '../metrics/catalogue'
import { routeHref } from '../route'
import { primaryMetricId } from './compare/comparisonMetrics'
import { comparedWith, experimentSourcesUrl, factorVersions, otherFactorStudies, validationValue, valueColumn, type ExperimentSources, type FactorVersion, type FactorVersionSet } from './factorVersionsData'
import { FileDiff } from './VersionDiff'
import './versions.css'

/** Column head for the headline validation value: the catalogue label of the metric and its "?" (the generic objective when rows differ). */
export function HeadlineHead({ metric }: { metric: string | null }) {
  const id = primaryMetricId(metric ?? '')
  return <th scope="col" className="r">{bi(metricEntry(id).label)} <MetricInfo id={id} align="end" /></th>
}

/** A published value, signed and coloured only for metrics with a sign convention; never recomputed. `named` prints the row's metric under it. */
export function HeadlineValue({ metric, value, named = false }: { metric: string | null; value: number | null; named?: boolean }) {
  const signed = !!metric && isSignedMetric(metric)
  const id = primaryMetricId(metric ?? '')
  return (
    <td className="r mono">
      <span data-sign={signed && value !== null ? signRole(value) : undefined}>{signed ? signedNumber(value, 4) : num(value, 4)}</span>
      {named && metric && (id === 'primaryObjective' ? <span className="fv-metric" translate="no">{metric}</span> : <span className="fv-metric">{bi(metricEntry(id).label)}</span>)}
    </td>
  )
}

const shortSession = (id: string) => id.slice(-12)

function Detail({ project, set, version, shownRunId }: { project: ProjectSnapshot; set: FactorVersionSet; version: FactorVersion; shownRunId: string }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const read = useRead<ExperimentSources>(experimentSourcesUrl(project.id, version))
  const e = version.experiment
  const run = project.runs.find(r => r.id === e.runId)
  const base = read?.data ? comparedWith(set, read.data) : null
  const baseName = !base ? null : base.kind === 'baseline' ? tr('the Session baseline', '会话基线') : base.kind === 'version' ? base.label : base.runId
  const missingRoute = !!read?.error && /\b404\b/.test(read.error)
  return (
    <div className="fv-detail">
      <h3 className="h-small fv-detail-h">
        <span translate="no">{version.label}</span> · {uiValue(e.verdict)}
        {version.isLeader && <span className="fv-badge">{tr('Leader', '领先版本')}</span>}
      </h3>
      <p className="fv-hyp-full">{e.hypothesis}</p>
      <p className="small muted">
        {baseName ? tr(`Code compared with ${baseName}: the leader this version was judged against.`, `代码对比对象：${baseName}，即评估此版本时的领先版本。`) : tr('Code compared with the leader this version was judged against.', '代码对比对象：评估此版本时的领先版本。')}{' '}
        {run?.status !== 'succeeded' ? (
          <span className="muted">{uiText('Factor diagnostics require a successful Run.')}</span>
        ) : e.runId === shownRunId ? (
          <span className="fv-shown">{tr('Its evidence is shown above.', '其证据显示在上方。')}</span>
        ) : (
          <a href={routeHref({ view: 'factor', id: project.id, run: e.runId })}>{tr('Show its evidence', '查看其证据')}</a>
        )}
      </p>
      {!read ? (
        <p className="small muted" role="status">{tr('Loading the two source texts…', '正在加载两版源代码…')}</p>
      ) : read.error ? (
        <p className="small sig" role="alert">
          {missingRoute ? tr('This server does not publish version sources; restart Studio on the current build.', '此服务器不提供版本源代码；请用当前版本重新启动 Studio。') : tr(`Could not load the source texts. ${read.error}`, `无法加载源代码。${read.error}`)}
        </p>
      ) : read.data && read.data.files.length === 0 ? (
        <p className="small muted">{tr('Core recorded no changed file for this version.', 'Core 没有记录此版本改动的文件。')}</p>
      ) : (
        read.data?.files.map((file) => <FileDiff key={`${read.data?.experimentId}:${file.path}`} file={file} />)
      )}
    </div>
  )
}

/** Other factor Studies number their own versions; the page's Run selection switches to one of their Runs. */
function OtherStudies({ project, studyId }: { project: ProjectSnapshot; studyId: string }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const others = otherFactorStudies(project, studyId)
  if (others.length === 0) return null
  return (
    <p className="small muted fv-others">
      {others.length === 1
        ? tr('This Project has one other factor Study; it numbers its own versions. Open one of its Runs to see them:', '本项目还有 1 个其他因子研究，其版本单独编号。打开它的一次运行即可查看：')
        : tr(`This Project has ${others.length} other factor Studies; each numbers its own versions. Open one of their Runs to see them:`, `本项目还有 ${others.length} 个其他因子研究，各自单独编号版本。打开其中一次运行即可查看：`)}{' '}
      {others.map((other, index) => (
        <Fragment key={other.id}>
          {index > 0 && ', '}
          {other.run ? (
            <a href={routeHref({ view: 'factor', id: project.id, run: other.run.id })} translate="no">{other.id}</a>
          ) : (
            <span translate="no">{other.id}</span>
          )}
        </Fragment>
      ))}
    </p>
  )
}

/** One factor Study's evaluated candidates as numbered versions, newest first, with the code diff of the chosen one. Read-only. */
export function FactorVersions({ project, studyId, shownRunId }: { project: ProjectSnapshot; studyId: string; shownRunId: string }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const set = factorVersions(project, studyId)
  const newest = [...set.versions].reverse()
  const [picked, setPicked] = useState<string | null>(null)
  const selected = set.versions.find((v) => v.key === picked) ?? set.versions.find((v) => v.experiment.runId === shownRunId) ?? newest[0]
  // Within one Study the objective is fixed; rows that still differ (a Session started under another Study hash) name their own metric.
  const column = valueColumn(project.studies.find((s) => s.id === studyId)?.primaryMetric, [...set.versions.map((v) => v.metric), ...set.bases.map((b) => b.metric)])
  const many = set.sessions > 1
  return (
    <Section
      title={tr(`Versions of Study ${studyId}`, `研究 ${studyId} 的版本`)}
      id="sec-versions"
      icon={<Icon name="versions" />}
      micro="VERSIONS"
      caption={tr('Every candidate a Session of this Study evaluated, newest first. V1, V2 … are display labels in evaluation order within this Study; Core records each as an Experiment with its KEEP, REVERT or CRASH decision. Values are on the validation split. A version\'s time is when it was evaluated; a Base row\'s is when its Session was created.', '本研究的会话评估过的每个候选，最新的在前。V1、V2 … 是本研究内按评估顺序给出的显示标签；Core 将每个候选记为一次实验，并记录保留、还原或崩溃的决定。数值来自验证集。版本的时间为其评估时间；基线行的时间为其会话的创建时间。')}
    >
      <OtherStudies project={project} studyId={studyId} />
      {set.sessions === 0 ? (
        <p className="small muted">{tr(`No Session of Study ${studyId} has evaluated a candidate yet. Each evaluated candidate becomes a numbered version here.`, `研究 ${studyId} 尚无会话评估过候选。每个被评估的候选都会在这里成为一个编号版本。`)}</p>
      ) : (
        <>
          <div className="tablewrap fv-wrap">
            <table className="tbl fv-t">
              <caption className="sr-only">{tr(`Versions of Study ${studyId}`, `研究 ${studyId} 的版本`)}</caption>
              <thead>
                <tr>
                  <th scope="col">{tr('Version', '版本')}</th>
                  <th scope="col">{tr('Decision', '决定')}</th>
                  <th scope="col">{tr('Hypothesis', '假设')}</th>
                  <HeadlineHead metric={column.metric} />
                  <th scope="col">{tr('Time (UTC)', '时间（UTC）')}</th>
                </tr>
              </thead>
              <tbody>
                {newest.map((v) => {
                  const isSelected = v.key === selected?.key
                  return (
                    <tr key={v.key} className={isSelected ? 'is-selected' : undefined}>
                      <th scope="row">
                        <button type="button" className="linklike fv-pick" aria-pressed={isSelected} onClick={() => setPicked(v.key)} translate="no">{v.label}</button>
                        {v.isLeader && <span className="fv-badge">{tr('Leader', '领先版本')}</span>}
                        {v.experiment.runId === shownRunId && <span className="fv-badge fv-badge--quiet">{tr('Shown', '当前显示')}</span>}
                        {many && <span className="faint small mono fv-session" title={v.sessionId}>{shortSession(v.sessionId)}</span>}
                      </th>
                      <td>{uiValue(v.experiment.verdict)}</td>
                      <td className="fv-hyp" title={v.experiment.hypothesis}>{v.experiment.hypothesis}</td>
                      <HeadlineValue metric={v.metric} value={validationValue(v.metric, v.experiment.candidateValue)} named={column.perRow} />
                      <td className="mono small">{when(v.experiment.completedAt)}</td>
                    </tr>
                  )
                })}
                {set.bases.map((b) => (
                  <tr key={`base:${b.sessionId}`} className="fv-base">
                    <th scope="row">
                      <span>{tr('Base', '基线')}</span>
                      {b.isLeader && <span className="fv-badge">{tr('Leader', '领先版本')}</span>}
                      {b.runId === shownRunId && <span className="fv-badge fv-badge--quiet">{tr('Shown', '当前显示')}</span>}
                      {many && <span className="faint small mono fv-session" title={b.sessionId}>{shortSession(b.sessionId)}</span>}
                    </th>
                    <td>{tr('Baseline', '基线')}</td>
                    <td className="fv-hyp muted">{tr('The Run the Session started from', '会话开始时所用的运行')}</td>
                    <HeadlineValue metric={b.metric} value={validationValue(b.metric, b.value)} named={column.perRow} />
                    <td className="small">{tr('Session created', '会话创建于')} <span className="mono">{when(b.createdAt)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {selected ? (
            <Detail project={project} set={set} version={selected} shownRunId={shownRunId} />
          ) : (
            <p className="small muted">{tr('The Session has evaluated no candidate yet, so there is no version to compare.', '会话尚未评估任何候选，因此没有可对比的版本。')}</p>
          )}
          <p className="small faint fv-readonly">{tr('Read-only. Restoring an older version or saving one by hand is a new research step that would count as a trial, so this page does not offer it.', '只读。恢复旧版本或手动保存版本属于新的研究步骤，会计为一次试验，因此本页不提供。')}</p>
        </>
      )}
    </Section>
  )
}
