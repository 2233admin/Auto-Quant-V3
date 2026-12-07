export const STYLE_METRICS = {
  assetRankCorrelation: {
    label: { en: 'Rank correlation', zh: '秩相关' },
    definition: {
      en: 'For one asset, the time-series Spearman correlation between its factor values and its forward returns within the split.',
      zh: '单个资产在数据划分内，其因子值与前瞻收益的时间序列 Spearman 相关。',
    },
    read: {
      en: 'Shows whether the edge comes from a few assets. It is not the cross-sectional IC.',
      zh: '用来查看优势是否只来自少数资产。它不是横截面 IC。',
    },
    core: {
      en: 'Primary horizon, purged split mask, at least 10 observations per asset.',
      zh: '主预测周期、剔除边界后的数据划分，每个资产至少 10 个观测。',
    },
  },
  styleMeanRankCorrelation: {
    label: { en: 'Mean rank correlation', zh: '平均秩相关' },
    definition: {
      en: 'The average per-bar cross-sectional Spearman correlation between the candidate and a known style.',
      zh: '候选因子与已知风格之间逐K线横截面 Spearman 相关的平均值。',
    },
    read: {
      en: 'Near +1 or −1: the candidate is largely that style (or its mirror). Near 0: little overlap.',
      zh: '接近 +1 或 −1：候选因子基本就是该风格（或其反向）。接近 0：重叠很少。',
    },
    core: {
      en: 'Styles momentum_20, reversal_5, realized_volatility_20 and relative_volume_20, at the primary horizon’s split mask.',
      zh: '风格包括 momentum_20、reversal_5、realized_volatility_20 和 relative_volume_20，按主预测周期的数据划分计算。',
    },
  },
  styleMeanAbsRankCorrelation: {
    label: { en: 'Mean |rank correlation|', zh: '平均 |秩相关|' },
    definition: {
      en: 'The average of the absolute per-bar rank correlation with the style.',
      zh: '与风格逐K线秩相关绝对值的平均值。',
    },
    read: {
      en: 'Catches overlap that changes sign over time and would average out in the plain mean.',
      zh: '能发现随时间变号、在普通均值中被抵消的重叠。',
    },
    core: {
      en: 'Same bars and styles as the mean rank correlation, absolute value taken per bar.',
      zh: '与平均秩相关使用相同的K线和风格，每根K线先取绝对值。',
    },
  },
  styleNeutralIcRetention: {
    label: { en: 'Style-neutral IC retention', zh: '风格中性 IC 保留率' },
    definition: {
      en: 'The share of the candidate’s validation IC kept after removing the dominant style.',
      zh: '去除主导风格后，候选因子保留下来的验证集 IC 比例。',
    },
    read: {
      en: 'Near 1: the edge is mostly the candidate’s own. Near 0 or negative: it was mostly the style.',
      zh: '接近 1：优势主要来自候选因子本身。接近 0 或为负：主要来自风格。',
    },
    core: {
      en: 'Residual IC ÷ raw IC. Each bar the candidate’s percentile rank is regressed on the style’s (OLS) and the residual is scored; the target never enters; the style is chosen on train.',
      zh: '残差 IC ÷ 原始 IC。每根K线把候选因子的百分位排名对风格排名做 OLS 回归，用残差评分；目标不参与；风格在训练集上选定。',
    },
  },
  styleNeutralIcDelta: {
    label: { en: 'Style-neutral IC delta', zh: '风格中性 IC 差值' },
    definition: {
      en: 'The style-neutral IC minus the candidate IC on validation.',
      zh: '验证集上风格中性 IC 减去候选因子 IC。',
    },
    read: {
      en: 'Negative: removing the style cost IC. Around 0: the style explained little.',
      zh: '为负：去除风格损失了 IC。接近 0：风格解释得很少。',
    },
    core: {
      en: 'Primary-horizon validation mean rank IC of the residual minus that of the raw candidate.',
      zh: '主预测周期验证集上，残差的平均秩 IC 减去原始候选的平均秩 IC。',
    },
  },
  blendUpliftVsStyle: {
    label: { en: 'Blend uplift vs style', zh: '混合相对风格的提升' },
    definition: {
      en: 'The IC of an equal-rank blend of candidate and style, minus the style’s own IC.',
      zh: '候选因子与风格等权排名混合后的 IC，减去风格自身的 IC。',
    },
    read: {
      en: 'Positive: adding the candidate improves on the style alone.',
      zh: '为正：加入候选因子优于单用风格。',
    },
    core: {
      en: 'Blend = (percentile rank of candidate + percentile rank of style) ÷ 2 where both exist; validation, primary horizon.',
      zh: '混合 = (候选百分位排名 + 风格百分位排名) ÷ 2，仅在两者都有值时计算；验证集、主预测周期。',
    },
  },
  blendUpliftVsCandidate: {
    label: { en: 'Blend uplift vs candidate', zh: '混合相对候选的提升' },
    definition: {
      en: 'The IC of the equal-rank blend minus the candidate’s own IC.',
      zh: '等权排名混合的 IC 减去候选因子自身的 IC。',
    },
    read: {
      en: 'Positive: the style adds information the candidate lacks.',
      zh: '为正：风格提供了候选因子缺少的信息。',
    },
    core: {
      en: 'Same blend as above; validation, primary horizon.',
      zh: '与上一项相同的混合；验证集、主预测周期。',
    },
  },
}
