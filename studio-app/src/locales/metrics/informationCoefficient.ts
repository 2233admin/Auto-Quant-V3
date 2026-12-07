import { ALPHALENS, JQFACTOR } from './references'

const TEMPORAL_NOTE = {
  en: 'In single-asset (or two-asset spread) temporal mode the per-bar values are contributions whose mean equals the split’s time-series correlation, not one IC per bar.',
  zh: '在单资产（或双资产价差）时间序列模式下，逐K线数值是“贡献值”，其均值等于该数据划分的时间序列相关系数，而不是每根K线一个 IC。',
}

export const IC_METRICS = {
  meanRankIc: {
    label: { en: 'Mean rank IC', zh: '平均秩 IC' },
    definition: {
      en: 'The average Spearman rank correlation between the factor and the forward return over the next h bars, measured bar by bar.',
      zh: '因子值与未来 h 根K线收益之间 Spearman 秩相关系数的平均值，逐K线计算。',
    },
    read: {
      en: 'Above 0: higher factor values went with higher later returns. In daily cross-sectional stock research, |IC| of about 0.02–0.05 is often called useful and above 0.10 is rare; few assets, short windows or a single asset can give much larger values, so read it with HAC t and observations.',
      zh: '大于 0：因子值越高，后续收益越高。日频横截面股票研究中 |IC| 约 0.02–0.05 常被视为有用，超过 0.10 少见；资产少、窗口短或单资产时数值可能大得多，需结合 HAC t 和观测数阅读。',
    },
    core: {
      en: 'Cross-sectional mode (4+ prediction assets): per-bar Spearman across assets against the simple close-to-close h-bar return; rows whose target crosses a split boundary are purged.',
      zh: '横截面模式（预测资产不少于 4 个）：每根K线在资产间计算与 h 根K线简单收盘到收盘收益的 Spearman 相关；目标跨越数据划分边界的行会被剔除。',
    },
    caveat: TEMPORAL_NOTE,
    sources: [ALPHALENS, JQFACTOR],
  },
  meanPearsonIc: {
    label: { en: 'Mean Pearson IC', zh: '平均 Pearson IC' },
    definition: {
      en: 'The same average correlation computed on raw values instead of ranks (linear correlation).',
      zh: '用原始数值而非排名计算的同一平均相关系数（线性相关）。',
    },
    read: {
      en: 'Compare it with the mean rank IC. A different sign means a few extreme values drive the linear relation; Core then lists the disagreement as a verdict reason.',
      zh: '与平均秩 IC 对照阅读。两者符号不同说明少数极端值主导了线性关系；Core 会把这一分歧列为判决原因。',
    },
    core: {
      en: 'Same bars, purge and forward return as the rank IC, without ranking.',
      zh: '与秩 IC 相同的K线、剔除规则和前瞻收益，只是不做排名。',
    },
    caveat: TEMPORAL_NOTE,
  },
  rankIcStd: {
    label: { en: 'Rank IC std', zh: '秩 IC 标准差' },
    definition: {
      en: 'How much the per-bar rank IC varies within the split.',
      zh: '数据划分内逐K线秩 IC 的波动程度。',
    },
    read: {
      en: 'For the same mean, lower is steadier. It is the denominator of the IC IR.',
      zh: '平均值相同时，越低越稳定。它是 IC IR 的分母。',
    },
    core: {
      en: 'Population standard deviation (ddof 0) of the per-bar values, per bar and not annualised.',
      zh: '逐K线数值的总体标准差（ddof 为 0），按K线计，不年化。',
    },
    caveat: TEMPORAL_NOTE,
  },
  pearsonIcStd: {
    label: { en: 'Pearson IC std', zh: 'Pearson IC 标准差' },
    definition: {
      en: 'How much the per-bar Pearson IC varies within the split.',
      zh: '数据划分内逐K线 Pearson IC 的波动程度。',
    },
    read: {
      en: 'For the same mean, lower is steadier; it is the denominator of the Pearson IC IR. A value far above the rank IC std points to outlier bars. Per bar, not annualised. Diagnostic only; it does not change the verdict.',
      zh: '平均值相同时，越低越稳定；它是 Pearson IC IR 的分母。明显高于秩 IC 标准差说明存在离群K线。按K线计，不年化。仅供诊断，不改变判决。',
    },
    core: {
      en: 'Population standard deviation (ddof 0) of the published per-bar Pearson IC at the primary horizon inside the purged split; bars without a published IC are left out.',
      zh: '剔除边界后的数据划分内，主预测周期上已发布逐K线 Pearson IC 的总体标准差（ddof 为 0）；没有已发布 IC 的K线不计入。',
    },
    caveat: TEMPORAL_NOTE,
  },
  icTailShare: {
    label: { en: 'IC tail shares', zh: 'IC 尾部占比' },
    definition: {
      en: 'The share of bars whose IC is above +0.02, and the share of bars whose IC is below −0.02.',
      zh: 'IC 高于 +0.02 的K线占比，以及 IC 低于 −0.02 的K线占比。',
    },
    read: {
      en: 'A useful factor has clearly more bars above +0.02 than below −0.02. The two shares need not add up to 1: bars between the thresholds count in neither. Per bar, not annualised. Diagnostic only; it does not change the verdict.',
      zh: '有用的因子高于 +0.02 的K线明显多于低于 −0.02 的K线。两个占比之和不一定为 1：落在两个阈值之间的K线两边都不计。按K线计，不年化。仅供诊断，不改变判决。',
    },
    core: {
      en: 'Counts of per-bar IC strictly above +0.02 and strictly below −0.02 at the primary horizon, each divided by the bars with a published IC inside the purged split. Reported for rank IC and Pearson IC separately.',
      zh: '主预测周期上逐K线 IC 严格高于 +0.02 和严格低于 −0.02 的次数，各自除以剔除边界后数据划分内有已发布 IC 的K线数。秩 IC 与 Pearson IC 分别统计。',
    },
    caveat: {
      en: 'The 0.02 threshold is a fixed reading convention, not a significance test; with few assets per bar most ICs fall outside it by chance.',
      zh: '0.02 是固定的阅读惯例，不是显著性检验；每根K线资产很少时，多数 IC 会因偶然落在阈值之外。',
    },
  },
  icHistogram: {
    label: { en: 'IC histogram', zh: 'IC 分布直方图' },
    definition: {
      en: 'How many bars fall in each IC range, for the split and the IC kind shown.',
      zh: '所选数据划分和 IC 类型下，落在各 IC 区间内的K线数量。',
    },
    read: {
      en: 'Mass to the right of 0 supports a positive mean IC; a wide or two-humped shape means the sign changes often. Heights are bar counts, not annualised. Diagnostic only; it does not change the verdict.',
      zh: '重心在 0 右侧支持平均 IC 为正；形状很宽或呈双峰说明方向经常变化。柱高是K线数量，不年化。仅供诊断，不改变判决。',
    },
    core: {
      en: '20 equal-width bins on a range symmetric about 0, whose limit is the largest |IC| rounded up to 0.01. A bin includes its lower edge; the last bin also includes its upper edge.',
      zh: '在关于 0 对称的区间上取 20 个等宽分箱，区间上限为最大 |IC| 向上取整到 0.01。每个分箱包含下边界；最后一个分箱同时包含上边界。',
    },
    caveat: {
      en: 'The bin width changes with the range, so compare shapes rather than bar heights across splits or Runs.',
      zh: '分箱宽度随区间变化，跨数据划分或运行比较时应看形状，而不是柱高。',
    },
    sources: [ALPHALENS, JQFACTOR],
  },
  icAutocorrelation: {
    label: { en: 'IC autocorrelation', zh: 'IC 自相关' },
    definition: {
      en: 'Correlation of the per-bar IC series with itself 1 to 5 rows earlier in the same split.',
      zh: '同一数据划分内，逐K线 IC 序列与其自身前 1 至 5 行的相关系数。',
    },
    read: {
      en: 'Near 0: the IC of one bar says little about the next. Clearly positive: good and bad stretches persist, so the effective sample is smaller than the bar count; with a horizon above 1 bar some positive value is expected from overlapping forward returns. Per bar, not annualised. Diagnostic only; it does not change the verdict.',
      zh: '接近 0：一根K线的 IC 对下一根几乎没有提示。明显为正：好坏阶段会持续，有效样本少于K线数；预测周期大于 1 根K线时，前瞻收益重叠本身就会带来一定的正值。按K线计，不年化。仅供诊断，不改变判决。',
    },
    core: {
      en: 'Pearson correlation of each IC with the IC the stated number of rows earlier, over pairs where both are published, for lags 1 to 5 inside one split. The pair count is shown; fewer than 20 pairs is marked as a short sample.',
      zh: '在同一数据划分内，对滞后 1 至 5，将每个 IC 与此前相应行数的 IC 配对（两者都已发布才计入）并求 Pearson 相关。同时展示配对数；少于 20 对标记为短样本。',
    },
    caveat: {
      en: 'Lags count rows of the published IC series, not calendar days. This is the persistence of the IC, not of the factor ranks (see factor rank autocorrelation in the tear sheet).',
      zh: '滞后按已发布 IC 序列的行数计，不是自然日。这是 IC 的持续性，不是因子排名的持续性（见完整因子报告中的因子秩自相关）。',
    },
  },
  meanRankTurnover: {
    label: { en: 'Mean rank turnover', zh: '平均秩换手' },
    definition: {
      en: 'The average absolute change of an asset’s factor percentile rank from one bar to the next.',
      zh: '资产的因子百分位排名从一根K线到下一根K线的平均绝对变化。',
    },
    read: {
      en: '0 means the ordering never moves; larger values mean it reshuffles faster, which raises the trading cost of anything built on it. Range 0 to 1, per bar, not annualised. Diagnostic only; it does not change the verdict.',
      zh: '0 表示排序从不变化；数值越大说明排序变动越快，基于它构建的任何策略交易成本越高。范围 0 到 1，按K线计，不年化。仅供诊断，不改变判决。',
    },
    core: {
      en: 'Percentile ranks across assets at each bar (through time for a single-asset Run); the absolute bar-to-bar difference is averaged across assets, then across every bar of the Run.',
      zh: '每根K线在资产间计算百分位排名（单资产运行则沿时间计算）；相邻K线之差的绝对值先在资产间平均，再对本次运行的全部K线平均。',
    },
    caveat: {
      en: 'One number for the whole Run, not per split: it covers the test window too, but reads factor values only, never forward outcomes. It is not traded notional and not the per-group name turnover of the tear sheet.',
      zh: '整个运行只有一个数值，不分数据划分：它也覆盖测试窗口，但只读取因子值，从不读取前瞻结果。它不是交易名义金额，也不同于完整因子报告中各分组的标的换手率。',
    },
  },
  rankIcir: {
    label: { en: 'Rank IC IR', zh: '秩 IC 信息比率' },
    definition: {
      en: 'Mean rank IC divided by its standard deviation: how consistently the factor ranks.',
      zh: '平均秩 IC 除以其标准差：衡量因子排序能力的稳定性。',
    },
    read: {
      en: 'Higher is steadier. Values here are per bar; some tools annualise by √(bars per year), so compare across tools only after checking. Useful daily cross-sectional factors often sit roughly between 0.1 and 0.3 per bar.',
      zh: '越高越稳定。此处按K线计；部分工具会乘以 √(每年K线数) 年化，跨工具比较前需先确认。有用的日频横截面因子按K线计通常大约在 0.1 到 0.3 之间。',
    },
    core: {
      en: 'Mean divided by the population standard deviation; empty when the standard deviation is effectively 0.',
      zh: '均值除以总体标准差；标准差近似为 0 时留空。',
    },
    caveat: TEMPORAL_NOTE,
    sources: [ALPHALENS, JQFACTOR],
  },
  pearsonIcir: {
    label: { en: 'Pearson IC IR', zh: 'Pearson IC 信息比率' },
    definition: {
      en: 'Mean Pearson IC divided by its standard deviation.',
      zh: '平均 Pearson IC 除以其标准差。',
    },
    read: {
      en: 'Read like the rank IC IR; a large gap between the two points to outliers.',
      zh: '读法同秩 IC IR；两者差距大说明存在离群值。',
    },
    core: {
      en: 'Mean divided by the population standard deviation, per bar and not annualised.',
      zh: '均值除以总体标准差，按K线计，不年化。',
    },
    caveat: TEMPORAL_NOTE,
  },
  rankHitRate: {
    label: { en: 'Hit rate', zh: '命中率' },
    definition: {
      en: 'The share of bars whose rank IC is strictly above 0.',
      zh: '秩 IC 严格大于 0 的K线占比。',
    },
    read: {
      en: '0.5 is a coin flip; above 0.5 the sign was right more often than not. It says nothing about size.',
      zh: '0.5 相当于抛硬币；高于 0.5 说明方向判断正确的次数更多。它不反映幅度。',
    },
    core: {
      en: 'Count of per-bar values above 0 divided by observations.',
      zh: '逐K线数值大于 0 的次数除以观测数。',
    },
    caveat: TEMPORAL_NOTE,
  },
  hacT: {
    label: { en: 'HAC t', zh: 'HAC t 值' },
    definition: {
      en: 'Mean IC divided by a Newey–West (HAC) standard error that allows for autocorrelated, overlapping observations.',
      zh: '平均 IC 除以 Newey–West（HAC）标准误，该标准误允许观测之间自相关和重叠。',
    },
    read: {
      en: '|t| ≥ 1.96 is roughly two-sided 5% significance. Core’s qualification needs t ≥ 1.96 with a positive mean IC. It is not adjusted for how many candidates were tried.',
      zh: '|t| ≥ 1.96 约相当于双侧 5% 显著性。Core 的资格判定要求 t ≥ 1.96 且平均 IC 为正。它没有按尝试过的候选数量校正。',
    },
    core: {
      en: 'Bartlett-kernel Newey–West; maximum lag min(5, n−1) in cross-sectional mode, min(h, n−1) in single-asset temporal mode.',
      zh: 'Bartlett 核 Newey–West；横截面模式最大滞后 min(5, n−1)，单资产时间序列模式为 min(h, n−1)。',
    },
    caveat: {
      en: 'In cross-sectional mode the lag stays 5 even for longer horizons, so overlap beyond 6 bars is only partly corrected. Alphalens reports a plain one-sample t-test of the IC series, without HAC.',
      zh: '横截面模式下即使预测周期更长，滞后仍为 5，因此超过 6 根K线的重叠只得到部分校正。Alphalens 报告的是 IC 序列的普通单样本 t 检验，不做 HAC。',
    },
    sources: [ALPHALENS],
  },
  hacP: {
    label: { en: 'HAC p', zh: 'HAC p 值' },
    definition: {
      en: 'The two-sided p-value of the HAC t, from the normal approximation.',
      zh: 'HAC t 值的双侧 p 值，基于正态近似。',
    },
    read: {
      en: 'Smaller is stronger evidence that the mean IC is not 0. A raw p ignores how many candidates were tried; see the adjusted p.',
      zh: '越小，平均 IC 不为 0 的证据越强。原始 p 值没有考虑尝试过的候选数量；请看校正 p 值。',
    },
    core: {
      en: 'erfc(|t| / √2); empty when the standard error is effectively 0.',
      zh: 'erfc(|t| / √2)；标准误近似为 0 时留空。',
    },
    caveat: {
      en: 'Two-sided: the positive-direction requirement is checked separately.',
      zh: '双侧检验：“方向为正”的要求单独检查。',
    },
  },
  observations: {
    label: { en: 'Observations', zh: '观测数' },
    definition: {
      en: 'The number of bars with a defined IC inside the purged split.',
      zh: '剔除边界后，数据划分内 IC 有定义的K线数量。',
    },
    read: {
      en: 'Core needs at least 20 per split and horizon (3 for folds and regimes); fewer is marked weak. Overlapping forward returns mean observations are not independent.',
      zh: 'Core 要求每个数据划分和预测周期至少 20 个（分折和市场状态为 3 个）；不足会标记为弱。前瞻收益重叠，观测之间并不独立。',
    },
    core: {
      en: 'Counted after removing rows whose forward target crosses the split end; a cross-sectional bar needs 4+ assets with values.',
      zh: '先剔除前瞻目标跨越数据划分终点的行再计数；横截面的一根K线需要至少 4 个有值的资产。',
    },
  },
}
