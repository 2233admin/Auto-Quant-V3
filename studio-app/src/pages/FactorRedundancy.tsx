import { Info } from '../components/Info'
import { MetricExplanation } from '../components/MetricExplanation'
import { translate, uiTemplate, useLanguage } from '../i18n'
import type { FactorRedundancy } from '../api'
import { SectionBar } from '../design/marks'

const number = (v: number | null) => v === null ? '—' : v.toFixed(2).replace('-', '−')
const peerLabel = (projectId: string, peer: FactorRedundancy['peers'][number]) =>
  peer.projectId === projectId ? uiTemplate('another Run of this Project ({0})', [peer.runId]) : peer.label

/** Presentation heuristic only; never feeds Core qualification or a verdict. */
export const possibleDuplicate = (correlation: number | null, residual: number | null, validationIc?: number | null) =>
  correlation !== null && residual !== null && validationIc != null &&
  Math.abs(correlation) >= 0.7 && Math.abs(residual) < Math.abs(validationIc) / 2

export function OverlapLine({ projectId, redundancy, validationIc }: { projectId: string; redundancy?: FactorRedundancy | null; validationIc?: number | null }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const peer = redundancy?.status === 'available' ? redundancy.peers[0] : undefined
  const line = peer
    ? uiTemplate('Overlap with {0}: {1}, residual IC {2}', [peerLabel(projectId, peer), number(peer.correlation), number(peer.residualRankIc)])
    : redundancy?.status === 'no-comparable-peers' ? tr('No comparable factors', '暂无可比因子')
      : tr('Overlap unavailable: published validation pairs are required', '查重不可用：需要已发布的验证集配对证据')
  return <div className="factor-overlap small muted" data-measure="overlap">
    <span>{line}{peer && possibleDuplicate(peer.correlation, peer.residualRankIc, validationIc) && ` · ${tr('Possible duplicate', '可能重复')}`}</span>
    <Info metric="overlapCorrelation" label={tr('Factor overlap', '因子重叠')} extra={<MetricExplanation id="residualRankIc" />} />
  </div>
}

export function RedundancyTable({ projectId, redundancy }: { projectId: string; redundancy?: FactorRedundancy | null }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  return <section className="redundancy-evidence" aria-label={tr('Comparable factors', '可比因子')}>
    <SectionBar as="h2" icon="factors" micro="OVERLAP">{tr('Comparable factors · validation only', '可比因子 · 仅验证集')}</SectionBar>
    {redundancy?.status === 'available' ? <div className="tablewrap"><table className="tbl">
      <thead><tr><th scope="col">{tr('Factor', '因子')}</th><th scope="col" className="r">{tr('Overlap correlation', '重叠相关性')} <Info metric="overlapCorrelation" /></th><th scope="col" className="r">{tr('Residual rank IC', '剩余秩 IC')} <Info metric="residualRankIc" /></th><th scope="col" className="r">{tr('Observations / residual', '观测数 / 残差')}</th></tr></thead>
      <tbody>{redundancy.peers.map(p => <tr key={`${p.projectId}/${p.studyId}/${p.sourceHash}`}>
        <td><span translate="no">{peerLabel(projectId, p)}</span><details><summary>{tr('Run identity', '运行标识')}</summary><span className="mono small" translate="no">{p.projectId} / {p.studyId} / {p.runId}</span></details></td>
        <td className="r">{number(p.correlation)}</td><td className="r" title={p.residualReason ? tr('Cross-sectional residualization does not apply to temporal Runs.', '时间序列运行不适用横截面残差化。') : undefined}>{number(p.residualRankIc)}</td>
        <td className="r">{p.observations} / {p.residualObservations}</td>
      </tr>)}</tbody></table></div> : <p className="small muted">{redundancy?.status === 'no-comparable-peers' ? tr('No factors share this exact evaluation basis.', '没有因子共享此精确评估基础。') : tr('No published validation pairs are available for this comparison.', '此比较缺少已发布的验证集配对证据。')}</p>}
    {redundancy?.reason && <details><summary>{tr('Evidence limitation', '证据限制')}</summary><code translate="no">{redundancy.reason}</code></details>}
    {!!redundancy?.excluded.length && <details><summary>{tr('Excluded evidence', '排除的证据')}</summary><pre translate="no">{JSON.stringify(redundancy.excluded, null, 2)}</pre></details>}
  </section>
}
