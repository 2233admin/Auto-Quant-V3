export const TRIAL_METRICS = {
  trialsCounted: {
    label: { en: 'Trials counted', zh: '计入的试验' },
    definition: {
      en: 'How many candidate evaluations this Project’s research family has recorded.',
      zh: '本项目研究族记录的候选评估次数。',
    },
    read: {
      en: 'More trials raise the bar: the family-wise rule multiplies the raw p by the number of distinct candidate sources. Ideas tried outside this Project are not counted.',
      zh: '试验越多，门槛越高：族错误率规则把原始 p 值乘以不同候选源码的数量。项目之外尝试过的想法不计入。',
    },
    core: {
      en: 'Executions = every Run in the family; the adjustment uses distinct candidate source hashes under the same Study, Judge, dataset and objective, failed sources included.',
      zh: '执行次数 = 研究族中的全部运行；校正使用同一研究、评判器、数据集和目标下不同的候选源码哈希数，失败的源码也计入。',
    },
  },
  adjustedP: {
    label: { en: 'Adj. p', zh: '校正 p 值' },
    definition: {
      en: 'The validation HAC p multiplied by the number of distinct candidate sources tried (Bonferroni), capped at 1.',
      zh: '验证集 HAC p 值乘以尝试过的不同候选源码数量（Bonferroni），上限为 1。',
    },
    read: {
      en: 'The family-wise rule passes when the mean IC is positive and the adjusted p is at most 0.05. Conservative when trials are similar.',
      zh: '平均 IC 为正且校正 p 值不超过 0.05 时，族错误率规则通过。候选彼此相似时该校正偏保守。',
    },
    core: {
      en: 'Method bonferroni-hac-v1 from the Session ledger: min(1, p × max(1, distinct sources)).',
      zh: '方法 bonferroni-hac-v1，来自会话记录：min(1, p × max(1, 不同源码数))。',
    },
    caveat: {
      en: 'It describes the Session’s selected leader, which may be a different Run from the one on screen. Factor evidence uses no deflated Sharpe ratio.',
      zh: '它描述的是会话选出的领先候选，可能不是当前显示的运行。因子证据不使用缩减夏普比率（DSR）。',
    },
  },
  chronologicalFolds: {
    label: { en: 'Chronological folds', zh: '时间分折' },
    definition: {
      en: 'Each split cut into two consecutive halves in time order, each scored on its own.',
      zh: '每个数据划分按时间顺序切成前后两半，分别评分。',
    },
    read: {
      en: 'A decision-signal claim needs a positive mean rank IC in every validation fold; one negative half shows the edge is not stable in time.',
      zh: '决策信号主张要求每个验证分折的平均秩 IC 都为正；任一半为负说明优势在时间上不稳定。',
    },
    core: {
      en: 'Halves of train, validation and test, each purged at the primary horizon; minimum 3 observations per fold.',
      zh: '训练、验证、测试各分两半，均按主预测周期剔除边界；每个分折至少 3 个观测。',
    },
  },
  qualificationStage: {
    label: { en: 'Qualification stage', zh: '资格阶段' },
    definition: {
      en: 'Core’s ordered diagnosis of the Factor evidence: the first check that fails names the stage.',
      zh: 'Core 对因子证据的顺序诊断：第一个未通过的检查决定阶段名称。',
    },
    read: {
      en: 'decision-signal-positive means every required check passed on validation. Any other stage is not established; it is not a refutation of the idea.',
      zh: 'decision-signal-positive 表示验证集上所有必需检查都通过。其他阶段表示尚未成立，并不等于否定这个想法。',
    },
    core: {
      en: 'In order: validation mean IC above 0, HAC t ≥ 1.96, every validation fold positive; Portfolio factor claims also test the style-neutral residual and the blend.',
      zh: '依次检查：验证集平均 IC 大于 0、HAC t ≥ 1.96、每个验证分折为正；组合因子主张还要检查风格中性残差和混合因子。',
    },
  },
}
