import { ALPHALENS, JQFACTOR } from './references'

const SPREAD_CORE = {
  en: 'Each bar, assets are sorted by factor and split into three equal-weight groups (low, middle, high); the spread is high minus low at the primary horizon, gross of costs. These headline figures always read this fixed three-group evidence.',
  zh: '每根K线按因子值排序，把资产分成低、中、高三个等权组；价差为主预测周期上高组减低组，未扣成本。这些核心数字始终读取这份固定三分组证据。',
}
const SPREAD_CAVEAT = {
  en: 'Alphalens and jqfactor_analyzer default to five quantile groups. An AutoQuant Study can declare 3, 5 or 10 groups (default 3) for the full tear sheet, whose long-short rows use the top and bottom of those groups; the figures here stay on the fixed low, middle and high groups, so the two can differ when the Study declares 5 or 10. With a horizon above 1 bar, overlapping multi-bar returns are compounded bar by bar, which overstates totals and drawdowns. Not available in single-asset temporal mode.',
  zh: 'Alphalens 与 jqfactor_analyzer 默认五分组。AutoQuant 的 Study 可以为完整因子报告声明 3、5 或 10 个分组（默认 3），报告中的多空行使用这些分组的最高组与最低组；此处的数字仍使用固定的低、中、高三组，因此 Study 声明 5 或 10 组时两者可能不同。预测周期大于 1 根K线时，重叠的多周期收益被逐K线复利，会夸大总收益和回撤。单资产时间序列模式下不提供。',
}

const SPREAD_ANNUALIZED_CORE = {
  en: 'With P the bars per year frozen in the Study and h the primary horizon in bars: return = mean per bar x P / h, volatility = sample volatility per bar x sqrt(P / h), Sharpe = return / volatility. Published only when the Study declares P and the outcome is a forward return.',
  zh: '设 P 为冻结在 Study 中的每年K线数，h 为以K线计的主预测周期：收益 = 每K线均值 × P / h，波动率 = 每K线样本波动率 × sqrt(P / h)，夏普 = 收益 / 波动率。仅当 Study 声明 P 且结果为前瞻收益时发布。',
}
const SPREAD_ANNUALIZED_CAVEAT = {
  en: 'The figure is only as right as the declared bars per year, which the caller owns and Core never infers. For h > 1 the per-bar spreads overlap, so the scaling is an approximation that assumes independent bars. It reads the same fixed three-group spread as the other headline figures.',
  zh: '该数字是否正确取决于声明的每年K线数，这个数由调用方负责，Core 从不推断。h 大于 1 时逐K线价差相互重叠，这种换算是假设各K线相互独立的近似。它与其他核心数字一样读取固定三分组价差。',
}

export const SPREAD_METRICS = {
  spreadTotalReturn: {
    label: { en: 'Total return', zh: '总收益' },
    definition: {
      en: 'The compounded return of the per-bar long-short spread (high group minus low group) over the split.',
      zh: '数据划分内逐K线多空价差（高组减低组）的复利收益。',
    },
    read: {
      en: 'Positive: the high-factor group beat the low group. It is gross of costs and not a tradable portfolio result.',
      zh: '为正：高因子组跑赢低因子组。未扣成本，不是可交易组合的结果。',
    },
    core: SPREAD_CORE,
    caveat: SPREAD_CAVEAT,
    sources: [ALPHALENS, JQFACTOR],
  },
  spreadMaxDrawdown: {
    label: { en: 'Max drawdown', zh: '最大回撤' },
    definition: {
      en: 'The largest peak-to-trough fall of the compounded long-short spread within the split.',
      zh: '数据划分内复利多空价差从峰值到谷底的最大跌幅。',
    },
    read: {
      en: 'Closer to 0 is better. Compare it with the total return to judge the path, not just the end point.',
      zh: '越接近 0 越好。与总收益对照，判断路径而不只看终点。',
    },
    core: SPREAD_CORE,
    caveat: SPREAD_CAVEAT,
  },
  spreadSharpePerBar: {
    label: { en: 'Sharpe per bar', zh: '每K线夏普' },
    definition: {
      en: 'Mean of the per-bar spread divided by its standard deviation.',
      zh: '逐K线价差的均值除以其标准差。',
    },
    read: {
      en: 'Per bar, so it is much smaller than an annual Sharpe; when the Study declares bars per year the annualised ratio is shown beside it. Above 0 means the spread was positive on average.',
      zh: '按K线计，因此远小于年化夏普；Study 声明每年K线数时，旁边另有年化比率。大于 0 表示价差平均为正。',
    },
    core: {
      en: 'Arithmetic mean divided by the sample standard deviation (ddof 1) of the gross spread.',
      zh: '毛价差的算术均值除以样本标准差（ddof 为 1）。',
    },
    caveat: SPREAD_CAVEAT,
  },
  spreadAnnualizedReturn: {
    label: { en: 'Annualized return', zh: '年化收益' },
    definition: {
      en: 'The mean per-bar long-short spread scaled to a year with the bars per year the Study declares.',
      zh: '用 Study 声明的每年K线数，把逐K线多空价差的平均值换算到一年。',
    },
    read: {
      en: 'A simple yearly rate of the gross spread, not compounded and not a tradable portfolio result. Shown only when the Study declares bars per year. Diagnostic only; it does not change the verdict.',
      zh: '毛价差的简单年化比率，不复利，也不是可交易组合的结果。仅在 Study 声明每年K线数时显示。仅供诊断，不改变判决。',
    },
    core: SPREAD_ANNUALIZED_CORE,
    caveat: SPREAD_ANNUALIZED_CAVEAT,
  },
  spreadAnnualizedSharpe: {
    label: { en: 'Annualized Sharpe', zh: '年化夏普' },
    definition: {
      en: 'The annualized long-short return divided by its annualized volatility.',
      zh: '多空价差的年化收益除以其年化波动率。',
    },
    read: {
      en: 'It equals the Sharpe per bar x sqrt(P / h); above 0 means the spread was positive on average. No risk-free rate is subtracted. Diagnostic only; it does not change the verdict.',
      zh: '它等于每K线夏普 × sqrt(P / h)；大于 0 表示价差平均为正。不扣除无风险利率。仅供诊断，不改变判决。',
    },
    core: SPREAD_ANNUALIZED_CORE,
    caveat: SPREAD_ANNUALIZED_CAVEAT,
  },
  spreadHitRate: {
    label: { en: 'Hit rate', zh: '命中率' },
    definition: {
      en: 'The share of bars on which the long-short spread was above 0.',
      zh: '多空价差大于 0 的K线占比。',
    },
    read: {
      en: '0.5 is a coin flip. A high hit rate with a negative total means rare large losses.',
      zh: '0.5 相当于抛硬币。命中率高但总收益为负，说明有少数大额亏损。',
    },
    core: SPREAD_CORE,
  },
  spreadMeanPerBar: {
    label: { en: 'Mean per bar', zh: '每K线均值' },
    definition: {
      en: 'The arithmetic mean of the per-bar long-short spread.',
      zh: '逐K线多空价差的算术平均值。',
    },
    read: {
      en: 'The average gap between high and low groups each bar, before costs. Compare with the cost per trade before calling it tradable.',
      zh: '每根K线高组与低组的平均差距，未扣成本。判断能否交易前请与单次交易成本比较。',
    },
    core: SPREAD_CORE,
    caveat: SPREAD_CAVEAT,
  },
  spreadObservations: {
    label: { en: 'Observations', zh: '观测数' },
    definition: {
      en: 'The number of bars with a long-short spread in the split.',
      zh: '数据划分内有多空价差的K线数量。',
    },
    read: {
      en: 'A bar needs at least 4 assets and 3 distinct factor values to form groups.',
      zh: '一根K线至少需要 4 个资产和 3 个不同的因子值才能分组。',
    },
    core: SPREAD_CORE,
  },
}
