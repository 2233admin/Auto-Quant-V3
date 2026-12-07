import { Fragment } from 'react'
import type { StrategyMandate } from '../api'
import { translate, useLanguage } from '../i18n'
import { POLICY_FIELDS, type Bi, type PolicyKey } from './strategyMandate'

const SCALARS: Exclude<PolicyKey, 'bars'>[] = ['baseCostBps', 'noTradeOneWay', 'grossLimit', 'maxAbsWeight', 'annualizedVolatilityCeiling', 'referenceNav']
const pairs = (values: Record<string, unknown>) => Object.entries(values).map(([key, value]) => `${key} ${String(value)}`).join(' · ')

/** Every fact of the mandate exactly as it is sent and frozen; values are printed as sent, never rounded or reformatted. */
export function MandateSummary({ mandate }: { mandate: StrategyMandate }) {
  const language = useLanguage()
  const t = (text: Bi) => translate(language, text.en, text.zh)
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const p = mandate.portfolioPolicy
  const b = mandate.benchmarkPolicy
  const s = p.decisionSchedule
  const caps = Object.keys(p.assetMaxAbsWeights)
  return <dl className="convert-mandate">
    <dt>{tr('Strategy question', '策略问题')}</dt><dd translate="no">{mandate.question}</dd>
    <dt>{tr('Direction', '方向')}</dt><dd className="mono" translate="no">{mandate.direction}</dd>
    <dt>{tr('Position roles', '持仓角色')}</dt><dd className="mono" translate="no">{Object.entries(mandate.positionRoles).map(([symbol, role]) => `${symbol} ${role}`).join(' · ')}</dd>
    <dt>{tr('Benchmark', '基准')}</dt><dd><span className="mono" translate="no">{b.kind}</span>{b.kind === 'asset' ? <> · <span className="mono" translate="no">{b.symbol}</span></> : b.kind === 'fixed-weights' ? <> · <span className="mono" translate="no">{pairs(b.weights)}</span></> : null}</dd>
    <dt>{tr('Decision schedule', '决策时间表')}</dt><dd className="mono" translate="no">{s.kind === 'every-bars' ? `every-bars · bars ${s.bars} · anchor ${s.anchor}` : s.kind}</dd>
    {SCALARS.map(key => <Fragment key={key}><dt>{t(POLICY_FIELDS[key].label)}</dt><dd><span className="mono" translate="no">{String(p[key])}</span> {t(POLICY_FIELDS[key].unit)}</dd></Fragment>)}
    <dt>{tr('Per-asset position caps', '单资产持仓上限')}</dt><dd>{caps.length ? <span className="mono" translate="no">{pairs(p.assetMaxAbsWeights)}</span> : tr('None: every tradable asset uses the maximum weight per asset.', '无：每个可交易资产都使用单资产最大权重。')}</dd>
    <dt>{tr('Caller confirmed', '调用方已确认')}</dt><dd className="mono" translate="no">{String(mandate.callerConfirmed)}</dd>
  </dl>
}
