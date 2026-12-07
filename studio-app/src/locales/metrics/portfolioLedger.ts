const PORTFOLIO_LEDGER = {
  en: 'Per bar: executed weights at close t times the next bar’s close-to-close return, minus modelled cost; cash earns 0. Annualised with bars per year inferred from timestamps (252 for date-only daily data).',
  zh: '逐K线：t 收盘的成交后权重乘以下一根K线收盘到收盘收益，再减去模型成本；现金收益为 0。年化所用的每年K线数由时间戳推断（只有日期的日频数据取 252）。',
}

export const PORTFOLIO_METRICS = {
  netTotalReturn: {
    label: { en: 'Net total return', zh: '净总收益' },
    definition: {
      en: 'The compounded return over the split after modelled trading costs.',
      zh: '数据划分内扣除模型交易成本后的复利收益。',
    },
    read: {
      en: 'Above 0 made money in this window after costs. Compare it with the benchmark; one split is a short sample.',
      zh: '大于 0 表示该窗口扣成本后盈利。请与基准比较；单个数据划分样本较短。',
    },
    core: PORTFOLIO_LEDGER,
  },
  netAnnualReturn: {
    label: { en: 'Net annual return', zh: '净年化收益' },
    definition: {
      en: 'The net total return converted to a yearly compound rate.',
      zh: '把净总收益换算成年复合收益率。',
    },
    read: {
      en: 'Short windows annualise noisily: a few good months can look like a large annual rate.',
      zh: '短窗口年化噪声大：几个月的好表现可能显得年化很高。',
    },
    core: {
      en: 'growth^(A ÷ bars) − 1, with A = bars per year inferred from timestamps; −100% if the book is wiped out.',
      zh: '增长倍数^(A ÷ K线数) − 1，A 为由时间戳推断的每年K线数；组合归零时为 −100%。',
    },
  },
  netSharpe: {
    label: { en: 'Net Sharpe', zh: '净夏普' },
    definition: {
      en: 'Annualised mean net return divided by annualised volatility.',
      zh: '年化平均净收益除以年化波动率。',
    },
    read: {
      en: 'Above 1 over a long window is good; short windows are noisy. It is not deflated for the number of trials on this page.',
      zh: '长窗口下大于 1 算好；短窗口噪声大。本页未按试验次数做缩减。',
    },
    core: {
      en: 'mean ÷ population std × √A of per-bar net returns; no risk-free rate is subtracted (cash earns 0).',
      zh: '逐K线净收益的均值 ÷ 总体标准差 × √A；不扣无风险利率（现金收益为 0）。',
    },
  },
  netSortino: {
    label: { en: 'Net Sortino', zh: '净索提诺' },
    definition: {
      en: 'Like the Sharpe ratio, but only losses count as risk.',
      zh: '类似夏普比率，但只把亏损算作风险。',
    },
    read: {
      en: 'Higher than the Sharpe when losses are smaller than gains in size.',
      zh: '亏损幅度小于盈利幅度时，它会高于夏普。',
    },
    core: {
      en: 'mean ÷ √(mean of min(r, 0)²) × √A, target 0, averaged over all bars.',
      zh: '均值 ÷ √(min(r, 0)² 的均值) × √A，目标收益为 0，对全部K线取平均。',
    },
  },
  maxDrawdown: {
    label: { en: 'Max drawdown', zh: '最大回撤' },
    definition: {
      en: 'The largest peak-to-trough fall of compounded net equity within the split.',
      zh: '数据划分内复利净值从峰值到谷底的最大跌幅。',
    },
    read: {
      en: 'Closer to 0 is better; it is the pain a holder would have sat through in this window.',
      zh: '越接近 0 越好；它是持有者在该窗口内要承受的最大损失。',
    },
    core: {
      en: 'Measured on the compounded net return path of the split.',
      zh: '在数据划分的复利净收益路径上计算。',
    },
  },
  calmar: {
    label: { en: 'Calmar', zh: '卡玛比率' },
    definition: {
      en: 'Net annual return divided by the size of the max drawdown.',
      zh: '净年化收益除以最大回撤的幅度。',
    },
    read: {
      en: 'Higher is better. Computed over this split only, not the usual 36-month window, so short splits overstate it.',
      zh: '越高越好。只在本数据划分上计算，而不是常见的 36 个月窗口，短窗口会高估。',
    },
    core: {
      en: 'annual return ÷ |max drawdown|; 0 when there was no drawdown.',
      zh: '年化收益 ÷ |最大回撤|；没有回撤时为 0。',
    },
  },
  annualVolatility: {
    label: { en: 'Volatility (ann.)', zh: '年化波动率' },
    definition: {
      en: 'The standard deviation of per-bar net returns, scaled to a year.',
      zh: '逐K线净收益的标准差，换算到年。',
    },
    read: {
      en: 'Size of typical swings, not direction. Compare it with the mandate’s risk ceiling.',
      zh: '表示常见波动幅度，不表示方向。可与授权的风险上限比较。',
    },
    core: {
      en: 'Population std (ddof 0) × √A.',
      zh: '总体标准差（ddof 为 0）× √A。',
    },
  },
  expectedShortfall95: {
    label: { en: 'Exp. shortfall 95%', zh: '95% 预期亏损' },
    definition: {
      en: 'The average loss on the worst 5% of bars in the split.',
      zh: '数据划分内最差 5% 的K线上的平均亏损。',
    },
    read: {
      en: 'Reported as a positive loss per bar; larger means a heavier bad tail. It is historical, not a forecast.',
      zh: '以正数表示每根K线的亏损；越大说明坏尾部越重。它是历史值，不是预测。',
    },
    core: {
      en: 'Minus the mean of the worst ceil(5% × bars) per-bar net returns.',
      zh: '最差 ceil(5% × K线数) 个逐K线净收益均值的相反数。',
    },
  },
  positiveRate: {
    label: { en: 'Positive-day rate', zh: '正收益日占比' },
    definition: {
      en: 'The share of bars with a net return above 0.',
      zh: '净收益大于 0 的K线占比。',
    },
    read: {
      en: 'Counted per bar: it equals days only on daily bars. A high rate with a poor total means rare large losses.',
      zh: '按K线计数：只有日频K线时才等于天数。占比高但总收益差说明有少数大额亏损。',
    },
    core: {
      en: 'Count of per-bar net returns above 0 divided by bars.',
      zh: '逐K线净收益大于 0 的次数除以K线数。',
    },
  },
  activeReturn: {
    label: { en: 'Active return', zh: '主动收益' },
    definition: {
      en: 'The annualised average of net return minus benchmark return.',
      zh: '净收益减去基准收益后的年化平均值。',
    },
    read: {
      en: 'Above 0 beat the benchmark. It is an arithmetic average, not the difference of two compound rates.',
      zh: '大于 0 表示跑赢基准。它是算术平均，不是两个复合收益率之差。',
    },
    core: {
      en: 'mean(net − benchmark) × A; the benchmark (cash or a named asset) comes from the mandate.',
      zh: 'mean(净收益 − 基准) × A；基准（现金或指定资产）来自授权。',
    },
  },
  informationRatio: {
    label: { en: 'Information ratio', zh: '信息比率' },
    definition: {
      en: 'Active return divided by its volatility (tracking error).',
      zh: '主动收益除以其波动率（跟踪误差）。',
    },
    read: {
      en: 'Higher means the benchmark was beaten more consistently. Above 0.5 sustained over years is good.',
      zh: '越高说明跑赢基准越稳定。多年持续高于 0.5 算好。',
    },
    core: {
      en: 'mean(active) ÷ population std(active) × √A.',
      zh: 'mean(主动收益) ÷ 总体标准差(主动收益) × √A。',
    },
  },
  turnover: {
    label: { en: '1-way turnover / yr', zh: '年单边换手' },
    definition: {
      en: 'How much of the book is traded in a year, counting one side of each trade.',
      zh: '一年内组合被交易的比例，每笔交易只计一边。',
    },
    read: {
      en: '1.0x means the book is replaced about once a year. Higher turnover makes the result more sensitive to costs.',
      zh: '1.0x 表示每年大约换仓一次。换手越高，结果对成本越敏感。',
    },
    core: {
      en: 'Per bar 0.5 × Σ|Δw| from post-drift weights to executed weights; mean × A.',
      zh: '逐K线 0.5 × Σ|Δw|（从漂移后权重到成交后权重）；均值 × A。',
    },
  },
  costDrag: {
    label: { en: 'Total cost drag', zh: '总成本拖累' },
    definition: {
      en: 'The total modelled trading cost over the split, as a fraction of the book.',
      zh: '数据划分内模型交易成本的总和，以组合价值的比例表示。',
    },
    read: {
      en: 'Compare it with the gross return: a drag close to the gross edge leaves little after costs.',
      zh: '与毛收益比较：成本拖累接近毛优势时，扣成本后所剩无几。',
    },
    core: {
      en: 'Sum of per-bar costs Σ|Δw| × bps ÷ 10,000 (default 10 bps on every traded unit), not compounded.',
      zh: '逐K线成本 Σ|Δw| × bps ÷ 10,000 的总和（默认每个成交单位 10 bps），不复利。',
    },
  },
}
