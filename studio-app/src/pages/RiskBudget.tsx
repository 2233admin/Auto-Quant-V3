import { useEffect, useState } from 'react'
import { getJson } from '../api'
import { translate, useLanguage } from '../i18n'
import { PageHead } from '../library/parts'
import { Notice } from '../Notice'
import './riskBudget.css'

/** `aq rck budget --json` data, served unchanged by `/api/v1/rck-budget`. */
export type RckBudget = {
  kind: 'autoquant-rck-budget'
  budget: { alpha: number; beta: number; budgetLoss: number; lambda: number }
  lossDefinition: string
  bounds: { loss: number; minimumWealthFraction: number; probabilityBound: number }[]
  limitations: { code: string; text: string }[]
  tradingAuthority: 'none'
}

const LIMIT_ZH: Record<string, string> = {
  'loss-is-from-initial-wealth': '这里的亏损是 1 − min W/W0，相对初始财富计算，不是相对历史高点的最大回撤（MDD）。先涨后跌时，从高点回落同样幅度不受这个上界约束。',
  'iid-assumption': '概率上界假设各期收益是从给定分布中独立同分布抽取的。实盘收益不保证满足这一点，真实路径可能突破这个上界。',
  'optimal-is-not-correct': '凸优化对给定情景求出的是精确最优解，但这不代表情景本身是对的；用历史收益拟合出的权重照样会过拟合。',
}

const pct = (value: number, digits: number) => `${(value * 100).toFixed(digits)}%`

export function rckBudgetUrl(alpha: string, beta: string, losses: string): string {
  const params = new URLSearchParams({ alpha, beta })
  for (const part of losses.split(/[,\s]+/).filter(Boolean)) params.append('loss', String(Number(part) / 100))
  return `/api/v1/rck-budget?${params}`
}

export function RiskBudgetPage() {
  const language = useLanguage()
  const t = (en: string, zh: string) => translate(language, en, zh)
  const [alpha, setAlpha] = useState('0.8')
  const [beta, setBeta] = useState('0.05')
  const [losses, setLosses] = useState('10, 15, 20, 30, 50')
  const [state, setState] = useState<{ url?: string; data?: RckBudget; error?: string }>({})
  const url = rckBudgetUrl(alpha, beta, losses)

  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      getJson<RckBudget>(url, controller.signal)
        .then((data) => setState({ url, data }))
        .catch((reason: unknown) => {
          if (!controller.signal.aborted) setState({ url, error: reason instanceof Error ? reason.message : String(reason) })
        })
    }, 150)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [url])

  const data = state.data
  // A result from earlier inputs stays visible but is marked until the current request answers.
  const stale = state.url !== url
  return (
    <div className="pg rck">
      <PageHead
        icon="params"
        title={t('Risk budget (risk-constrained Kelly)', '风险预算（风险约束凯利）')}
        lede={t(
          'Fix the risk budget before looking at results: the probability that wealth ever falls below a fraction of where it started.',
          '先定风险预算，再看结果：财富在任意时刻跌破初始财富某个比例的概率。',
        )}
      />
      <section className="rck-inputs">
        <label>
          <span>{t('α — minimum wealth fraction', 'α — 最低财富比例')}</span>
          <input type="number" min="0" max="1" step="0.01" value={alpha} onChange={(e) => setAlpha(e.target.value)} />
        </label>
        <label>
          <span>{t('β — probability of ever falling below α', 'β — 跌破 α 的概率')}</span>
          <input type="number" min="0" max="1" step="0.01" value={beta} onChange={(e) => setBeta(e.target.value)} />
        </label>
        <label>
          <span>{t('Loss levels (%)', '亏损阈值（%）')}</span>
          <input type="text" value={losses} onChange={(e) => setLosses(e.target.value)} />
        </label>
      </section>
      {stale && <p className="muted small rck-pending" role="status">{t('Updating for the new inputs…', '正在按新输入重新计算…')}</p>}
      {state.error && !stale && <Notice kind="error" label={t('Error', '错误')} title={t('Could not compute this budget', '无法计算这个预算')} subtitle={state.error} />}
      {data && !state.error && (
        <div className={stale ? 'rck-result rck-stale' : 'rck-result'} aria-busy={stale}>
          <p className="rck-lambda">
            <span className="muted" translate="no">λ = ln β / ln α =</span> <strong className="mono" translate="no">{data.budget.lambda.toFixed(3)}</strong>
            <span className="muted small">{t(
              ` · constraint E[(rᵀb)^−λ] ≤ 1 bounds Prob(min W/W0 < ${data.budget.alpha}) ≤ ${data.budget.beta}`,
              ` · 约束 E[(rᵀb)^−λ] ≤ 1 保证 Prob(min W/W0 < ${data.budget.alpha}) ≤ ${data.budget.beta}`,
            )}</span>
          </p>
          <div className="rck-table-scroll">
          <table className="tbl rck-table">
            <thead>
              <tr>
                <th>{t('Loss from initial wealth', '相对初始财富的亏损')}</th>
                <th>{t('Minimum wealth W/W0', '最低财富 W/W0')}</th>
                <th>{t('Probability bound α′^λ', '概率上界 α′^λ')}</th>
              </tr>
            </thead>
            <tbody>
              {data.bounds.map((row) => (
                <tr key={row.loss} className={Math.abs(row.minimumWealthFraction - data.budget.alpha) < 1e-12 ? 'rck-budget-row' : undefined}>
                  <td className="mono">{pct(row.loss, 1)}</td>
                  <td className="mono">{row.minimumWealthFraction.toFixed(3)}</td>
                  <td className="mono">{pct(row.probabilityBound, 3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          <section className="rck-limits">
            <h2>{t('What this bound does not say', '这个上界不能说明什么')}</h2>
            <ol>
              {data.limitations.map((item) => (
                <li key={item.code}>{language === 'zh' ? LIMIT_ZH[item.code] ?? item.text : item.text}</li>
              ))}
            </ol>
            <p className="muted small">{t(
              'Trading authority: none. This is a calculation over the numbers above; it reads no data, creates no Run and counts no trial. To size a book over a scenario table, run aq rck solve.',
              '交易授权：无。这里只是对上面数字的计算，不读数据、不产生 Run、不计入试验次数。要在情景表上给出仓位权重，请运行 aq rck solve。',
            )}</p>
          </section>
        </div>
      )}
    </div>
  )
}
