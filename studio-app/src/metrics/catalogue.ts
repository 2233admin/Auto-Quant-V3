import { getLanguage } from '../i18n'
import { TEAR_SHEET_METRICS } from './tearSheetCatalogue'
import { IC_METRICS } from '../locales/metrics/informationCoefficient'
import { TRIAL_METRICS } from '../locales/metrics/trialQualification'
import { SPREAD_METRICS } from '../locales/metrics/longShortSpread'
import { STYLE_METRICS } from '../locales/metrics/styleAttribution'
import { PORTFOLIO_METRICS } from '../locales/metrics/portfolioLedger'

/**
 * The one place Studio defines the numbers it displays. Every entry describes how AutoQuant Core actually computes the
 * value (autoquant/project_templates/ohlcv_factor_lab/{factor_diagnostics,judge}.py, autoquant/factor_explorer.py,
 * autoquant/selection.py, autoquant/project_templates/ohlcv_portfolio_lab/portfolio_core.py). Wording is our own;
 * `sources` name reference libraries whose conventions a reader may know, so differences can be stated, not copied.
 * Static text only: no entry may quote a Run value, so an explanation can never reveal a hidden test number.
 */
export type Bi = { en: string; zh: string }
export type MetricSource = { name: string; url: string; license: string }
export type MetricEntry = {
  /** Short label as Studio shows it. */
  label: Bi
  /** One sentence: what the number is. */
  definition: Bi
  /** Direction, typical ranges and what they do and do not mean. */
  read: Bi
  /** One line, accurate to Core. */
  core: Bi
  caveat?: Bi
  sources?: MetricSource[]
}

const CROSS_SECTION_ACCOUNTING: Bi = {
  en: 'This describes how the declared protocol treated the sample. It is diagnostic accounting, not a factor quality score.',
  zh: '这项统计说明声明的协议如何处理样本，仅用于诊断，不是因子质量评分。',
}

export const METRIC_CATALOGUE = {
  ...TEAR_SHEET_METRICS,
  xsObservedCells: {
    label: { en: 'Observed cells', zh: '有行情的取值数' },
    definition: { en: 'Prediction asset–bar pairs with an observed close, before membership, exclusions or missing candidate values are considered.', zh: '预测资产在某根 K 线上有收盘价即计一次；此时尚未检查成分资格、剔除规则或因子值缺失。' },
    read: CROSS_SECTION_ACCOUNTING,
    core: { en: 'Core publishes the starting count in splits.<split>.observedCells.', zh: 'Core 在 splits.<split>.observedCells 发布起始取值数。' },
  },
  xsNotMember: {
    label: { en: 'Outside the universe', zh: '非成分' },
    definition: { en: 'Observed cells removed because the asset was not a member of the declared universe on the signal date.', zh: '有行情但资产在信号日不属于声明股票池，因此被剔除的取值数。' },
    read: CROSS_SECTION_ACCOUNTING,
    core: { en: 'The first removal rule is reported in splits.<split>.removed.notMember.', zh: '第一条剔除规则的计数见 splits.<split>.removed.notMember。' },
  },
  xsSuspended: {
    label: { en: 'Suspended', zh: '停牌' },
    definition: { en: 'Remaining observed cells removed because the caller’s table marks the asset as suspended on the signal date. A missing price row is not counted here.', zh: '在此前规则之后仍有行情，但调用方表将资产标记为信号日停牌，因此被剔除的取值数。没有行情行的不计入此项。' },
    read: CROSS_SECTION_ACCOUNTING,
    core: { en: 'Core publishes this first-matching exclusion in splits.<split>.removed.suspended.', zh: '首次因停牌被剔除的计数见 splits.<split>.removed.suspended。' },
  },
  xsSpecialTreatment: {
    label: { en: 'Special treatment', zh: '风险警示' },
    definition: { en: 'Remaining cells removed because the caller’s table places the asset under special treatment on the signal date.', zh: '此前尚未被剔除，但调用方表将资产标记为信号日处于风险警示状态，因此被剔除的取值数。' },
    read: CROSS_SECTION_ACCOUNTING,
    core: { en: 'Core publishes this first-matching exclusion in splits.<split>.removed.specialTreatment.', zh: '首次因风险警示被剔除的计数见 splits.<split>.removed.specialTreatment。' },
  },
  xsLimitLocked: {
    label: { en: 'Limit-locked (table)', zh: '涨跌停（按表）' },
    definition: { en: 'Remaining cells removed because the caller’s table flags the asset as limit-locked on the signal date, not because Core inferred a limit price.', zh: '此前尚未被剔除，但调用方表将资产标记为信号日封涨跌停，因此被剔除的取值数；Core 不推断涨跌停价。' },
    read: CROSS_SECTION_ACCOUNTING,
    core: { en: 'Core publishes this first-matching exclusion in splits.<split>.removed.limitLocked.', zh: '首次因表内涨跌停标记被剔除的计数见 splits.<split>.removed.limitLocked。' },
  },
  xsNewlyListed: {
    label: { en: 'Newly listed', zh: '次新' },
    definition: { en: 'Remaining cells removed because fewer than the declared number of calendar days had elapsed since listing on the signal date, or the listing date was missing.', zh: '此前尚未被剔除，但截至信号日上市未满声明的自然日数，或表中缺少上市日期，因此被剔除的取值数。' },
    read: CROSS_SECTION_ACCOUNTING,
    core: { en: 'Core applies min_listed_days and reports splits.<split>.removed.newlyListed.', zh: 'Core 按 min_listed_days 检查上市天数，在 splits.<split>.removed.newlyListed 发布计数。' },
  },
  xsOnePriceBar: {
    label: { en: 'One-price bars', zh: '一字价' },
    definition: { en: 'Remaining cells removed because the asset’s own high equalled its low on the signal bar. This need not be a limit-up or limit-down day.', zh: '此前尚未被剔除，但该资产在信号 K 线上的最高价等于最低价，因此被剔除的取值数。单一成交价不代表一定涨跌停。' },
    read: CROSS_SECTION_ACCOUNTING,
    core: { en: 'Core publishes this price-based exclusion in splits.<split>.removed.onePriceBar.', zh: '按行情判定的一字价剔除数见 splits.<split>.removed.onePriceBar。' },
  },
  xsCandidateMissing: {
    label: { en: 'No candidate value', zh: '无因子值' },
    definition: { en: 'Remaining observed cells for which the candidate supplied no factor value after membership and declared exclusions were applied.', zh: '通过成分资格和声明的剔除规则后，虽有行情、候选因子却没有给出取值的数量。' },
    read: CROSS_SECTION_ACCOUNTING,
    core: { en: 'Core publishes the missing-value exclusion in splits.<split>.removed.candidateMissing.', zh: '因候选因子缺值被剔除的计数见 splits.<split>.removed.candidateMissing。' },
  },
  xsUnlabelled: {
    label: { en: 'No group label', zh: '无分组标签' },
    definition: { en: 'When group demeaning is declared, remaining cells removed because the named label set has no label for that asset on the signal date.', zh: '声明组内去均值时，此前尚未被剔除，但指定标签集没有提供该资产在信号日的标签，因此被剔除的取值数。' },
    read: CROSS_SECTION_ACCOUNTING,
    core: { en: 'Core publishes the missing-label exclusion in splits.<split>.removed.unlabelled.', zh: '因缺少标签被剔除的计数见 splits.<split>.removed.unlabelled。' },
  },
  xsSmallGroup: {
    label: { en: 'Single-name group', zh: '单成员分组' },
    definition: { en: 'When group demeaning is declared, cells removed because only one surviving asset had that label on its bar.', zh: '声明组内去均值时，同一根 K 线的同一标签下只剩一个资产，因此被剔除的取值数。' },
    read: CROSS_SECTION_ACCOUNTING,
    core: { en: 'Core publishes the affected cells, not the size of the original groups, in splits.<split>.removed.smallGroup.', zh: 'splits.<split>.removed.smallGroup 记录被剔除的取值数，而非原始分组大小。' },
  },
  xsBelowMinimum: {
    label: { en: 'Bar below 4 names', zh: '不足 4 只' },
    definition: { en: 'Surviving asset–bar cells discarded when fewer than four assets remained on their bar. This counts cells, not bars.', zh: '前序剔除后，一根 K 线上剩余资产不足四只时，该线上剩余的取值全部被剔除。此项计取值数，不计 K 线根数。' },
    read: CROSS_SECTION_ACCOUNTING,
    core: { en: 'Core publishes discarded cells in splits.<split>.removed.belowMinimum.', zh: '此步剔除的取值数见 splits.<split>.removed.belowMinimum。' },
  },
  xsBarsBelowMinimum: {
    label: { en: 'Bars below 4 names', zh: '不足 4 只的期数' },
    definition: { en: 'Bars on which fewer than four assets survived, including bars with none left. Each such bar counts once.', zh: '前序剔除后剩余资产不足四只的 K 线根数。即使一个资产也没剩下，该根 K 线也计一次。' },
    read: CROSS_SECTION_ACCOUNTING,
    core: { en: 'Core counts bars with no evaluated cells in splits.<split>.barsBelowMinimum.', zh: 'Core 在 splits.<split>.barsBelowMinimum 发布没有实际评估取值的 K 线根数。' },
  },
  xsEvaluatedCells: {
    label: { en: 'Evaluated cells', zh: '实际评估取值数' },
    definition: { en: 'Asset–bar cells that survived every removal rule, including the four-name minimum, whether or not a forward outcome was available.', zh: '通过所有剔除规则（包括每根 K 线至少四只资产）而保留的取值数，无论是否有可配对的前瞻结果。' },
    read: CROSS_SECTION_ACCOUNTING,
    core: { en: 'Core publishes the surviving cells in splits.<split>.evaluatedCells.', zh: '保留的取值数见 splits.<split>.evaluatedCells。' },
  },
  xsPairedCells: {
    label: { en: 'Evaluated with an outcome', zh: '有收益配对的取值数' },
    definition: { en: 'Evaluated asset–bar cells that also have a non-missing outcome at the primary forward horizon.', zh: '实际评估的取值中，在主预测周期上还有非缺失前瞻结果可配对的数量。' },
    read: CROSS_SECTION_ACCOUNTING,
    core: { en: 'Core publishes the primary-horizon pair count in splits.<split>.pairedCells.', zh: '主预测周期上的配对数见 splits.<split>.pairedCells。' },
  },
  xsLossShare: {
    label: { en: 'Share not evaluated', zh: '未评估占比' },
    definition: { en: 'Share of observed cells removed before evaluation: one minus evaluated cells divided by observed cells. Undefined when none were observed.', zh: '有行情的取值中在评估前被剔除的比例，即 1 减去实际评估取值数除以有行情的取值数。没有观测时无此比例。' },
    read: CROSS_SECTION_ACCOUNTING,
    core: { en: 'Core publishes the ratio or null in splits.<split>.lossShare.', zh: 'Core 在 splits.<split>.lossShare 发布该比例，无观测时为 null。' },
  },
  xsMembershipCoverage: {
    label: { en: 'Member-days covered', zh: '成分日覆盖率' },
    definition: { en: 'Of all member-days in the caller’s roster on this split’s bars, the share belonging to prediction assets. Membership does not require an observed close.', zh: '在该划分各根 K 线上，调用方表内全部成分日中属于预测资产的比例。成分日并不要求该资产当天有收盘价。' },
    read: CROSS_SECTION_ACCOUNTING,
    core: { en: 'Core publishes coveredMemberCells divided by tableMemberCells in splits.<split>.membership.coverage, or null if there are no member-days.', zh: 'Core 在 splits.<split>.membership.coverage 发布 coveredMemberCells 除以 tableMemberCells 的比例；没有成分日时为 null。' },
  },
  xsClipped: {
    label: { en: 'Clipped values', zh: '缩尾截断数' },
    definition: { en: 'Evaluated values strictly below the final lower bound or above the final upper bound of their bar. Each tail is reported separately; clipping used only to fit group means is not counted.', zh: '实际评估的取值中，严格低于该根 K 线最终缩尾下界或高于最终上界的数量。两端分别计数；仅为计算组均值而做的缩尾不计入。' },
    read: CROSS_SECTION_ACCOUNTING,
    core: { en: 'Core publishes splits.<split>.clippedLow and splits.<split>.clippedHigh separately.', zh: 'Core 分别在 splits.<split>.clippedLow 和 splits.<split>.clippedHigh 发布下端与上端计数。' },
  },
  xsTied: {
    label: { en: 'Tied values', zh: '并列取值数' },
    definition: { en: 'Paired assets whose final factor value equals another paired asset’s value on the same bar. Every asset in a tie counts, not just the extra copies.', zh: '同一根 K 线上，与另一只有主周期配对结果的资产具有相同最终因子值的配对资产数。并列的每只资产都计入，而非只计重复次数。' },
    read: CROSS_SECTION_ACCOUNTING,
    core: { en: 'Core uses the undelayed primary-horizon paired set and publishes splits.<split>.tied.', zh: 'Core 使用主预测周期未经信号延迟的配对集合，在 splits.<split>.tied 发布计数。' },
  },
  xsTieCutBars: {
    label: { en: 'Bars with a tie on a group edge', zh: '分组边界并列的期数' },
    definition: { en: 'Bars on which equal final factor values fall on both sides of a quantile-group boundary among primary-horizon pairs. Each affected bar counts once, even if several boundaries cut ties.', zh: '在主预测周期的配对资产中，相同的最终因子值落在分位组边界两侧的 K 线根数。一根 K 线即使有多个边界切开并列值，也只计一次。' },
    read: CROSS_SECTION_ACCOUNTING,
    core: { en: 'Core reports splits.<split>.tieCutBars; a bar with fewer distinct paired values than groups has no group edge to count.', zh: '计数见 splits.<split>.tieCutBars。若配对取值的不同值数少于分组数，该根 K 线没有可计的分组边界。' },
  },
  xsZeroed: {
    label: { en: 'Residuals set to zero', zh: '置零残差数' },
    definition: { en: 'Group-demeaned residuals set to zero because their absolute size was at most one trillionth of the largest absolute input used to fit their group mean, including exact zeros.', zh: '组内去均值后，残差绝对值不超过该组计算均值所用输入的最大绝对值的万亿分之一，因而置零的数量；含原本就为零的残差。' },
    read: CROSS_SECTION_ACCOUNTING,
    core: { en: 'Core counts this step before the final clip in splits.<split>.zeroed.', zh: 'Core 在最终缩尾前统计置零残差，见 splits.<split>.zeroed。' },
  },
  xsExitBarFlagged: {
    label: { en: 'Flagged on the exit bar', zh: '退出日被标记' },
    definition: { en: 'Evaluated cells whose asset is flagged by a declared membership or exclusion rule on the primary-horizon exit bar. That later flag does not remove the signal.', zh: '实际评估的取值中，对应资产在主预测周期退出日触发成分资格或声明的剔除规则的数量。这个事后标记不会剔除信号。' },
    read: CROSS_SECTION_ACCOUNTING,
    core: { en: 'Core publishes splits.<split>.exitBarFlagged for evaluated signal cells, without requiring an outcome pair.', zh: 'Core 在 splits.<split>.exitBarFlagged 发布实际评估信号的退出日标记数，不要求有可配对的前瞻结果。' },
  },
  overlapCorrelation: {
    label: { en: 'Overlap correlation', zh: '重叠相关性' },
    definition: { en: 'Validation-only rank association with another published Workspace factor on the same evaluation basis.', zh: '在相同评估基础上，与工作区另一个已发布因子之间仅使用验证集计算的秩相关性。' },
    read: { en: 'Near +1 or −1 indicates strong overlap. Possible duplicate is a display heuristic: |correlation| ≥ 0.7 and |residual IC| < half |target validation IC|. It never changes a verdict.', zh: '接近 +1 或 −1 表示高度重叠。“可能重复”仅为展示启发式：|相关性| ≥ 0.7 且 |剩余 IC| < |目标验证集 IC| 的一半。它不改变判决。' },
    core: { en: 'Core matches exact dataset id/hash, prediction population, Judge, split/purge windows, outcome and numerical horizon. It averages per-bar cross-sectional Spearman correlations on common published validation pairs (at least 4 assets). Single-asset Runs use within-validation temporal Spearman correlation.', zh: 'Core 匹配精确的数据集 id/哈希、预测总体、Judge、划分/剔除窗口、结果和数值周期；在共同已发布验证配对上，平均逐 K 线横截面 Spearman 相关性（至少 4 个资产）。单资产运行使用验证集内时间序列 Spearman 相关性。' },
    caveat: { en: 'Latest successful Run per Project/Study/source; sorted by absolute mean correlation, not mean absolute correlation. Historical Runs without published pairs are unavailable. Negative correlation can still indicate duplication.', zh: '每个项目/研究/源代码仅取最近成功运行；按平均相关性的绝对值排序，并非绝对相关性的均值。缺少配对证据的历史运行不可用。负相关也可能重复。' },
  },
  residualRankIc: {
    label: { en: 'Residual rank IC', zh: '剩余秩 IC' },
    definition: { en: 'Validation rank IC remaining after removing one peer factor from the target cross-sectionally at each bar.', zh: '逐 K 线在横截面上去除一个已有因子后，目标因子剩余的验证集秩 IC。' },
    read: { en: 'Small magnitude with high overlap suggests repetition. Possible duplicate uses |correlation| ≥ 0.7 and |residual IC| < half |target validation IC|, solely as a display heuristic, never a verdict.', zh: '高重叠且剩余幅度小提示可能重复。展示启发式为 |相关性| ≥ 0.7 且 |剩余 IC| < |目标验证集 IC| 的一半，绝不是判决。' },
    core: { en: 'Core reuses component diagnostics: average-tie percentile ranks, centered-rank OLS of target on peer (with intercept), then Spearman of residual against the Judge-published primary forward outcome, averaged over validation bars. Exact zero residual (tolerance 1e−12) contributes 0 rather than ranking floating-point noise.', zh: 'Core 复用组件诊断：并列取平均的百分位秩，对目标和已有因子中心化后做含截距 OLS，再计算残差与 Judge 已发布主周期前瞻结果的 Spearman 相关性，最后平均验证集各 K 线。绝对值不超过 1e−12 的零残差贡献 0，避免对浮点噪声排名。' },
    caveat: { en: 'Cross-sectional residualization does not apply to single-asset temporal Runs; residual IC is unavailable there. Counts disclose valid bars/pairs and residual bars separately. No test or holdout values enter this diagnostic.', zh: '单资产时间序列运行不适用横截面残差化，其剩余 IC 不可用。有效 K 线/配对数与残差 K 线数分别披露。本诊断不使用测试集或留出集数值。' },
  },
  deflatedSharpe: {
    label: { en: 'Deflated Sharpe probability', zh: '折减 Sharpe 概率' },
    definition: { en: 'Core probability that the selected validation Sharpe exceeds the trial-family expected maximum.', zh: 'Core 估计所选验证集 Sharpe 超过试验族预期最大值的概率。' },
    read: { en: 'Read with minimum track record and the family trial count; it is development evidence, not independent confirmation.', zh: '需结合最小样本长度和研究族试验数阅读；这是开发阶段证据，不是独立确认。' },
    core: { en: 'Core deflates the period Sharpe against the expected maximum from unique source trials and their dispersion, with skewness and kurtosis corrections.', zh: 'Core 根据不同候选源码试验数及其离散度计算预期最大值，对逐周期 Sharpe 做折减，并校正偏度和峰度。' },
    caveat: { en: 'The fixed parameter neighborhood has no cell-level adjustment; this probability belongs only to the base Run source family.', zh: '固定参数邻域没有逐配置校正；此概率仅属于基准运行的源码试验族。' },
  },
  minimumTrackRecord: {
    label: { en: 'Minimum track record', zh: '最小样本长度' },
    definition: { en: 'The observations required by Core for the selected Sharpe to clear the family expected maximum at its fixed confidence level.', zh: '在固定置信水平下，所选 Sharpe 超过试验族预期最大值所需的观测数，由 Core 计算。' },
    read: { en: 'Compare with the actual validation observations; a large requirement signals insufficient history.', zh: '与实际验证集观测数比较；要求很高意味着历史证据不足。' },
    core: { en: 'Core minimum-track-record calculation uses the same period Sharpe, expected maximum and return moments as its deflated-Sharpe adjustment.', zh: 'Core 使用与折减 Sharpe 校正相同的逐周期 Sharpe、预期最大值和收益矩计算最小样本长度。' },
  },
  primaryObjective: {
    label: { en: 'Primary validation objective', zh: '验证集主目标' },
    definition: { en: 'The immutable Study objective measured on validation, when explicitly declared.', zh: '固定研究明确声明的验证集主目标数值。' },
    read: { en: 'Read the Study direction and protocol; a difference does not grant selection or trading authority.', zh: '请结合研究的优化方向和协议阅读；差值不授予选择或交易权限。' },
    core: { en: 'The verified RunResult objective metric. An objective without an explicit validation scope is unavailable here.', zh: '来自已验证 RunResult 的目标指标；未明确声明验证集范围的目标在此不展示。' },
  },
  ...IC_METRICS,
  ...TRIAL_METRICS,
  ...SPREAD_METRICS,
  ...STYLE_METRICS,
  ...PORTFOLIO_METRICS,
} satisfies Record<string, MetricEntry>

export type MetricId = keyof typeof METRIC_CATALOGUE

export const METRIC_IDS = Object.keys(METRIC_CATALOGUE) as MetricId[]

export function metricEntry(id: MetricId): MetricEntry {
  return METRIC_CATALOGUE[id]
}

/** The current-language side of a bilingual text. */
export function bi(text: Bi): string {
  return getLanguage() === 'zh' ? text.zh : text.en
}

/** Fill `{0}`-style placeholders in the current-language side of a bilingual template. Values are inserted verbatim. */
export function biTemplate(text: Bi, values: unknown[]): string {
  return bi(text).replace(/\{(\d+)\}/g, (_, index: string) => String(values[Number(index)] ?? ''))
}

// ---------------------------------------------------------------------------------------------
// Fixed reading order of a Factor answer card

export type AdjustmentState = 'passes' | 'fails' | 'none'

const READING_ORDER = {
  verdict: {
    en: 'The verdict word. Supported needs Core’s positive decision-signal diagnosis and a passing trial-family adjustment; Inconclusive means not established and not disproved; Could not be tested means there is no scientific conclusion.',
    zh: '结论词。“支持”需要 Core 的决策信号诊断为正且试验族校正通过；“不确定”表示尚未成立、也未被否定；“无法检验”表示没有科学结论。',
  },
  tested: {
    en: 'What was tested. Your original question, scored on the validation split ({0}) at the {1}-bar horizon. This is development evidence, not independent confirmation.',
    zh: '检验了什么。你的原始问题，在验证集（{0}）上按 {1} 个周期的预测范围评分。这是开发阶段证据，不是独立确认。',
  },
  numbers: {
    en: 'The focal numbers. Rank IC gives the direction and size of the ranking skill; HAC t and p say whether it differs from zero; the long-short tiles compare the high and low groups before costs. Each ? defines one number.',
    zh: '核心数字。秩 IC 表示排序能力的方向和大小；HAC t 和 p 值说明它是否显著异于零；多空指标比较高组和低组，未扣成本。每个问号解释一个数字。',
  },
  trials: {
    en: 'Trials and adjustment. {0} executions from {1} distinct candidate sources are counted; the family-wise rule multiplies the raw p by the distinct sources and needs at most 0.05. {2}',
    zh: '试验与校正。共计入 {0} 次执行、{1} 个不同候选源码；族错误率规则把原始 p 值乘以不同源码数，要求不超过 0.05。{2}',
  },
  hidden: {
    en: 'What is hidden and why. Test-split numbers stay hidden until the Study publishes its test audit, so they cannot steer the next trial; the sealed holdout is not opened by this flow.',
    zh: '隐藏了什么、为什么。测试集数字在研究发布测试审计前保持隐藏，以免影响下一次试验；本流程不会打开封存的留出数据。',
  },
} satisfies Record<string, Bi>

const ADJUSTMENT_STATE: Record<AdjustmentState, Bi> = {
  passes: { en: 'For this Run the adjustment passes.', zh: '本次运行的校正已通过。' },
  fails: { en: 'For this Run the adjustment does not pass.', zh: '本次运行的校正未通过。' },
  none: { en: 'No adjustment is recorded for this Run.', zh: '本次运行没有记录校正结果。' },
}

const NO_RANGE: Bi = { en: 'no validated range', zh: '无已验证区间' }

/**
 * The five reading steps of the answer card, in their fixed order. Inputs are only values the card already shows
 * (validation window, horizon, trial counts, adjustment state): no test-split number can enter.
 */
export function readingOrder({ range, horizon, executions, sources, adjustment }: { range: string | null; horizon: number | string; executions: number; sources: number; adjustment: AdjustmentState }): string[] {
  return [
    bi(READING_ORDER.verdict),
    biTemplate(READING_ORDER.tested, [range ?? bi(NO_RANGE), horizon]),
    bi(READING_ORDER.numbers),
    biTemplate(READING_ORDER.trials, [executions, sources, bi(ADJUSTMENT_STATE[adjustment])]),
    bi(READING_ORDER.hidden),
  ]
}

/** Every bilingual text the catalogue owns, for completeness tests. */
export const READING_TEXTS: Bi[] = [...Object.values(READING_ORDER), ...Object.values(ADJUSTMENT_STATE), NO_RANGE]
