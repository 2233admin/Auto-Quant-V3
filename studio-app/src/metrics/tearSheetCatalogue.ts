/** Authored definitions; formula references, no copied implementation. */
const sources = [
  { name: 'JoinQuant jqfactor_analyzer', url: 'https://github.com/JoinQuant/jqfactor_analyzer/blob/master/jqfactor_analyzer/performance.py', license: 'MIT' },
  { name: 'Alphalens / alphalens-reloaded', url: 'https://github.com/stefan-jansen/alphalens-reloaded/blob/main/src/alphalens/performance.py', license: 'Apache-2.0' },
]
const read = { en: 'Diagnostic evidence only; no verdict, selection or trading authority.', zh: '仅为诊断证据；不具有判定、选择或交易权限。' }
export const TEAR_SHEET_METRICS = {
  tearQuantiles: {
    label: { en: 'Frozen quantiles', zh: '固定分组数' }, read,
    definition: { en: 'The Study fixes 3, 5 or 10 equal-name groups.', zh: '研究冻结为 3、5 或 10 个等标的数分组。' },
    core: { en: 'Study judge.quantiles defaults to 3 without rewriting absent fields. Stable ascending factor sort, asset-column tie order, array_split; minimum N=1 per group and at least Q distinct scores. Insufficient bars are refused, not filled.', zh: 'Study 的 judge.quantiles 默认 3，不重写省略字段。因子升序稳定排序，同值按资产列顺序；array_split 分组，每组最低 N=1 且至少 Q 个不同因子值。不足的 K 线拒绝分组，不填充。' },
    caveat: { en: 'Singleton bins are noisy. Stable ordinal ties differ from Alphalens qcut value boundaries; unequal group sizes differ by at most one.', zh: '单成员分组噪声较大。稳定序数同值分配不同于 Alphalens 的 qcut 数值边界；组大小最多相差一个。' }, sources,
  },
  tearQuantileMean: {
    label: { en: 'Quantile mean outcome', zh: '分组平均结果' }, read,
    definition: { en: 'Mean primary-horizon forward outcome for every frozen group.', zh: '每个固定分组的主周期平均前瞻结果。' },
    core: { en: 'At each eligible close, equally average finite paired names in each group, then equally average the bar means within the purged split. Raw outcomes, no market/group demeaning or annualization.', zh: '每个合格收盘时点对各组有限配对标的等权平均，再对剔除边界后的划分内各 K 线均值等权平均。使用原始结果，不做市场或行业去均值，也不年化。' },
    caveat: { en: 'Units are primary-horizon returns or forward realized volatility, as fixed by the request. These are not per-day rates for a multi-bar horizon.', zh: '单位是请求冻结的主周期收益或前瞻已实现波动率。多 K 线预测周期下不表示每日收益率。' }, sources,
  },
  tearGroupGrowth: {
    label: { en: 'Cumulative group index', zh: '分组累计指数' }, read,
    definition: { en: 'All groups compounded from one independently within each split.', zh: '各分组在各自划分内独立从一开始复利累计。' },
    core: { en: 'Product of (1 + each published primary-horizon group mean). Compute full history before sampling. A return <= -1 makes that path unavailable from then on; never clip it.', zh: '对已发布的主周期分组均值逐期连乘 (1 + 均值)。完整历史计算后采样。若收益 <= -1，该路径从该处起不可用，不裁剪。' },
    caveat: { en: 'Overlapping multi-bar returns are compounded each bar; this is a descriptive index and can overstate investable growth. No Alphalens staggered subportfolio adjustment, costs, drift, or fills. Not a risk-outcome curve.', zh: '重叠的多期收益逐 K 线复利，属于描述性指数，可能夸大可投资增长。未使用 Alphalens 交错子组合调整，无成本、漂移或成交。不适用于风险结果。' }, sources,
  },
  tearLongShort: {
    label: { en: 'Gross and cost-adjusted spread', zh: '毛收益与扣成本价差' }, read,
    definition: { en: 'Top minus bottom primary-horizon return, gross and net of a locked cost model when present.', zh: '最高减最低分组的主周期收益；有锁定成本模型时同时提供毛收益和净收益。' },
    core: { en: 'Equal weights +1 in the top group and -1 in the bottom (gross 2). Net = gross - sum(abs(target - prior target))*baseCostBps/10000. Initial entry charged from cash, no terminal liquidation. Exact Study dependency strategies/portfolio-mandate.json supplies the linear-traded-notional-v1 rate, or the fixed Study request explicitly supplies portfolioPolicy.baseCostBps. Absent means no cost model, not zero cost.', zh: '最高组等权 +1，最低组等权 -1（总敞口 2）。净收益 = 毛收益 - sum(abs(目标权重 - 上次目标权重))*baseCostBps/10000。首次从现金建仓收费，不计末期清仓。从 Study 精确固定依赖 strategies/portfolio-mandate.json 读取 linear-traded-notional-v1 费率，或读取固定 Study 请求明确提供的 portfolioPolicy.baseCostBps。缺失表示无成本模型，不表示成本为零。' },
    caveat: { en: 'Target-change diagnostic, not Portfolio accounting: no drift, impact, borrow or financing. Multi-bar outcomes overlap; costs charged once per rebalance, compounded net curve is descriptive. No long-short return for a volatility outcome.', zh: '目标变动诊断并非组合会计：无漂移、冲击、借券或融资。多期结果重叠，成本每次调仓收取一次，净收益复利曲线仅供描述。波动率结果无多空收益。' }, sources,
  },
  tearTurnover: {
    label: { en: 'Group turnover', zh: '分组换手率' }, read,
    definition: { en: 'Share of current group names newly entering since the preceding eligible bar.', zh: '相对前一个合格 K 线，新进入标的占当前分组标的的比例。' },
    core: { en: '|current group minus previous group| / |current group|, averaged per group within the split. First bar and a bar after refused grouping have no turnover observation. Entry/exit names count, no cross-split history.', zh: '|当前组减前组的标的集合| / |当前组|，在划分内按组平均。首根及拒绝分组后的 K 线无换手率观测。纳入进出标的，不跨划分延续。' },
    caveat: { en: 'Range 0..1. Name turnover is not traded notional or existing mean_rank_turnover (absolute percentile rank change).', zh: '范围 0..1。标的换手率不等于交易名义金额，也不同于已有的 mean_rank_turnover（百分位秩变动绝对值）。' }, sources,
  },
  tearIcDecay: {
    label: { en: 'IC decay', zh: 'IC 衰减' }, read,
    definition: { en: 'Mean cross-sectional rank IC at every forward horizon 1..H.', zh: '前瞻周期 1..H 的横截面秩 IC 均值。' },
    core: { en: 'H is max(request diagnosticForwardBars), including the canonical primary horizon. Per bar Spearman with average ties on finite pairs, minimum four names; mean within each horizon-specific purged split. Request-fixed outcome, no inferred return claim.', zh: 'H 为请求 diagnosticForwardBars 的最大值（包含规范化后的主周期）。逐 K 线对有限配对值计算平均同值秩的 Spearman，最低四个标的；在各周期独立剔除边界的划分内求均值。使用请求固定的结果，不推断收益主张。' },
    caveat: { en: 'Horizons have different purged populations. No annualization, smoothing or additional selection objective. Existing HAC inference remains unchanged.', zh: '不同周期的边界剔除后总体不同。不年化、不平滑、不增加选择目标。已有 HAC 推断保持不变。' }, sources,
  },
  tearAutocorrelation: {
    label: { en: 'Factor rank autocorrelation', zh: '因子秩自相关' }, read,
    definition: { en: 'Mean correlation of same-name cross-sectional ranks at lags 1..H.', zh: '滞后 1..H 时同名标的横截面秩相关性的均值。' },
    core: { en: 'Rank each observed cross-section with average ties, shift by observed union bars within the split, Pearson-correlate the two rank vectors on at least four common names, average finite bars. Both endpoints must remain in the same split.', zh: '对每个已观测横截面按平均同值秩排名，在划分内按已观测并集 K 线滞后，对至少四个共同标的的两组秩求 Pearson，再对有限 K 线平均。两端必须位于同一划分。' },
    caveat: { en: 'Rank persistence is not predictiveness. Missing observations are never filled or aligned to a synthetic calendar.', zh: '秩持续性不等于预测能力。不填补缺失观测，不对齐到虚构日历。' }, sources,
  },
  tearSample: {
    label: { en: 'Short-sample warning', zh: '短样本警告' }, read,
    definition: { en: 'A diagnostic has fewer than 20 usable bar observations.', zh: '一项诊断的可用 K 线观测数少于 20。' },
    core: { en: 'Count finite bar means/correlations separately for every group, lag, horizon and split. Fewer than 20 sets shortSample=true; zero observations retains null. The UI warns if any displayed diagnostic is short.', zh: '分别对各分组、滞后、周期、划分统计有限均值或相关性的 K 线数。少于 20 设置 shortSample=true；零观测保留 null。界面对任一展示诊断不足均给出提示。' },
    caveat: { en: 'Twenty is a disclosure threshold, not statistical sufficiency or a verdict gate. Cost absence is distinct from a short return sample.', zh: '20 是披露阈值，不代表统计充分性，也不构成判定门槛。成本缺失不同于收益短样本。' },
  },
  // Derived statistics of the published group path (autoquant/factor_derived.py). Per bar, never annualized.
  tearSeriesMean: {
    label: { en: 'Mean per bar', zh: '每 K 线均值' },
    definition: { en: 'The arithmetic mean of the per-bar primary-horizon outcome of a group, the universe or the long-short spread within the split.', zh: '划分内某一分组、全体均值或多空价差逐 K 线主周期结果的算术平均。' },
    read: { en: 'For a group it includes the market move shared by all groups; the universe row shows that shared part and the long-short rows the gap between the top and bottom group. Per bar, not annualized. Diagnostic only; it does not change the verdict.', zh: '分组均值包含所有分组共有的市场涨跌；全体均值一行给出这一共有部分，多空行给出最高组与最低组的差距。按 K 线计，不年化。仅供诊断，不改变判定。' },
    core: { en: 'Equal-weight mean of the published per-bar values over the full split path. The universe value per bar is the group-size-weighted mean of the group means; the net spread subtracts the locked linear cost.', zh: '对划分完整路径上已发布的逐 K 线数值等权平均。每根 K 线的全体均值是各分组均值按组内标的数加权的平均；扣成本价差减去锁定的线性成本。' },
    caveat: { en: 'With a primary horizon above one bar each value is a multi-bar outcome, not a one-bar rate, and neighbouring values overlap.', zh: '主周期大于一根 K 线时，每个数值都是多 K 线结果而非单根 K 线的收益率，且相邻数值重叠。' },
  },
  tearSeriesVolatility: {
    label: { en: 'Volatility per bar', zh: '每 K 线波动率' },
    definition: { en: 'Standard deviation of the per-bar primary-horizon outcome of a group, the universe or the long-short spread within the split.', zh: '划分内某一分组、全体均值或多空价差逐 K 线主周期结果的标准差。' },
    read: { en: 'Lower means a steadier series. Per bar, not annualized. Diagnostic only; it does not change the verdict.', zh: '越低表示序列越平稳。按 K 线计，不年化。仅供诊断，不改变判定。' },
    core: { en: 'Sample standard deviation (ddof 1) of the published per-bar values over the full split path; empty with fewer than two bars.', zh: '对划分完整路径上已发布的逐 K 线数值取样本标准差（ddof 为 1）；少于两根 K 线时为空。' },
    caveat: { en: 'With a primary horizon above one bar each value is a multi-bar outcome and neighbouring values overlap; it is not a one-bar volatility.', zh: '主周期大于一根 K 线时，每个数值都是多 K 线结果且相邻数值重叠；它不是单根 K 线的波动率。' },
  },
  tearSeriesSharpe: {
    label: { en: 'Sharpe per bar', zh: '每 K 线夏普' },
    definition: { en: 'Mean per-bar outcome divided by its volatility per bar, for a group, the universe or the long-short spread.', zh: '某一分组、全体均值或多空价差的逐 K 线平均结果除以其每 K 线波动率。' },
    read: { en: 'Above 0: the series was positive on average. Per bar and not annualized, so far smaller than an annual Sharpe. Diagnostic only; it does not change the verdict.', zh: '大于 0 表示该序列平均为正。按 K 线计、不年化，因此远小于年化夏普。仅供诊断，不改变判定。' },
    core: { en: 'Mean / sample standard deviation (ddof 1); empty when the deviation is effectively zero or there are fewer than two bars. No risk-free rate is subtracted.', zh: '均值 / 样本标准差（ddof 为 1）；标准差近似为零或少于两根 K 线时为空。不扣除无风险利率。' },
    caveat: { en: 'A group value includes the market move shared by every group; compare it with the universe row. For a risk outcome the values are volatility levels, so the ratio is not a risk-adjusted return.', zh: '分组数值包含所有分组共有的市场涨跌，请与全体均值一行对照。风险结果下数值是波动率水平，该比率不是风险调整后收益。' },
  },
  tearSeriesHacT: {
    label: { en: 'HAC t of the mean', zh: '均值的 HAC t 值' },
    definition: { en: 'The mean per-bar outcome of a group, the universe or the long-short spread divided by its Newey-West (HAC) standard error.', zh: '某一分组、全体均值或多空价差的逐 K 线平均结果除以其 Newey-West（HAC）标准误。' },
    read: { en: '|t| >= 1.96 is roughly two-sided 5% significance for that one series. It is not adjusted for how many groups, splits or candidates were looked at. Per bar, not annualized. Diagnostic only; it does not change the verdict.', zh: '|t| >= 1.96 大致相当于该单一序列的双侧 5% 显著性。它没有按查看过的分组、划分或候选数量校正。按 K 线计，不年化。仅供诊断，不改变判定。' },
    core: { en: 'Bartlett-kernel Newey-West over the full split path with lag max(5, primary horizon - 1), capped at n - 1; empty with fewer than two bars or a zero standard error.', zh: '在划分完整路径上使用 Bartlett 核 Newey-West，滞后为 max(5, 主周期 - 1)，且不超过 n - 1；少于两根 K 线或标准误为零时为空。' },
    caveat: { en: 'The Factor verdict reads the HAC t of the validation rank IC, never this value.', zh: '因子判定读取的是验证集秩 IC 的 HAC t 值，从不读取本数值。' },
  },
  tearSeriesHitRate: {
    label: { en: 'Hit rate', zh: '命中率' },
    definition: { en: 'Share of bars on which the outcome of the group, the universe or the long-short spread is strictly above 0.', zh: '某一分组、全体均值或多空价差的结果严格大于 0 的 K 线占比。' },
    read: { en: '0.5 is a coin flip; it says nothing about size. For a single group it mostly follows the market direction; the long-short rows isolate the factor. Per bar. Diagnostic only; it does not change the verdict.', zh: '0.5 相当于抛硬币；它不反映幅度。单个分组的命中率主要跟随市场方向，多空行才体现因子本身。按 K 线计。仅供诊断，不改变判定。' },
    core: { en: 'Count of published per-bar values above 0 divided by the bars of the full split path.', zh: '已发布逐 K 线数值大于 0 的次数除以划分完整路径的 K 线数。' },
  },
  tearMonthlyHitRate: {
    label: { en: 'Monthly hit rate', zh: '月度命中率' },
    definition: { en: 'Share of calendar months in the split whose summed per-bar outcome is above 0.', zh: '划分内逐 K 线结果之和大于 0 的自然月占比。' },
    read: { en: 'A coarser consistency check than the per-bar hit rate: a high per-bar rate with a low monthly rate means losses cluster in a few months. Read it with the month count; a handful of months says little. Not annualized. Diagnostic only; it does not change the verdict.', zh: '比逐 K 线命中率更粗的一致性检查：逐 K 线命中率高而月度命中率低，说明亏损集中在少数月份。需结合月份数阅读，月份很少时参考价值有限。不年化。仅供诊断，不改变判定。' },
    core: { en: 'Bars are grouped by the year and month of their timestamp; the per-bar outcomes of a month are summed, not compounded, and months with a sum above 0 are counted over all months present.', zh: '按时间戳的年月归组；同一月份的逐 K 线结果直接求和（不复利），和大于 0 的月份数除以出现过的月份总数。' },
    caveat: { en: 'The first and last month are usually partial. With a primary horizon above one bar the summed outcomes overlap, so a monthly sum is not a monthly return.', zh: '首尾月份通常不完整。主周期大于一根 K 线时被求和的结果相互重叠，因此月度之和不是月度收益。' },
  },
  tearSeriesTotalReturn: {
    label: { en: 'Total return', zh: '总收益' },
    definition: { en: 'The compounded per-bar outcome of a group, the universe or the long-short spread over the split.', zh: '某一分组、全体均值或多空价差在划分内逐 K 线结果的复利累计。' },
    read: { en: 'The end value of the published index minus 1. Not annualized and not an investable return. Diagnostic only; it does not change the verdict.', zh: '已发布指数的期末值减 1。不年化，也不是可投资收益。仅供诊断，不改变判定。' },
    core: { en: 'Product of (1 + per-bar outcome) from a start of 1, minus 1, over the full split path. Empty when the outcome is not a return, or when any bar is at or below -100%.', zh: '从 1 开始在划分完整路径上连乘 (1 + 逐 K 线结果) 后减 1。结果不是收益，或任一 K 线不高于 -100% 时为空。' },
    caveat: { en: 'Overlapping multi-bar returns are compounded every bar, which overstates totals when the primary horizon exceeds one bar. Gross rows carry no costs.', zh: '重叠的多 K 线收益逐 K 线复利，主周期大于一根 K 线时会夸大总收益。毛收益行不含成本。' },
  },
  tearSeriesDrawdown: {
    label: { en: 'Max drawdown', zh: '最大回撤' },
    definition: { en: 'The largest peak-to-trough fall of the same compounded index within the split.', zh: '同一复利指数在划分内从峰值到谷底的最大跌幅。' },
    read: { en: 'At most 0; closer to 0 is steadier. Compare it with the total return to judge the path, not only the end point. Not annualized. Diagnostic only; it does not change the verdict.', zh: '不大于 0；越接近 0 越平稳。与总收益对照，判断路径而不只看终点。不年化。仅供诊断，不改变判定。' },
    core: { en: 'Minimum of index / running peak - 1 on the index compounded from 1 over the full split path; the starting value counts as a peak. Empty whenever the total return is empty.', zh: '在划分完整路径上从 1 开始复利的指数，取 指数 / 历史峰值 - 1 的最小值；起始值计为一个峰值。总收益为空时同样为空。' },
    caveat: { en: 'Overlap between multi-bar outcomes overstates drawdowns as it overstates totals.', zh: '多 K 线结果的重叠会像夸大总收益一样夸大回撤。' },
  },
  tearMeanExcess: {
    label: { en: 'Mean excess over universe', zh: '相对全体均值的平均超额' },
    definition: { en: 'The mean per-bar outcome of a group minus the universe mean on the same bars.', zh: '某一分组的逐 K 线平均结果减去同一批 K 线上的全体均值。' },
    read: { en: 'Positive: the group beat the equal-weight average of every grouped name. A useful factor shows the excess rising from the lowest to the highest group. Per bar, not annualized. Diagnostic only; it does not change the verdict.', zh: '为正表示该分组跑赢全部入组标的的等权平均。有用的因子表现为超额从最低组到最高组逐级上升。按 K 线计，不年化。仅供诊断，不改变判定。' },
    core: { en: 'Per bar, the group mean minus the universe mean, then averaged over the full split path. The universe mean is the group-size-weighted mean of the group means, which equals the equal-weight mean of every grouped name.', zh: '逐 K 线用分组均值减全体均值，再在划分完整路径上平均。全体均值是各分组均值按组内标的数加权的平均，等于全部入组标的的等权平均。' },
    caveat: { en: 'The universe is the names grouped on that bar, not a market index or the Study benchmark. Weighted by group size, the excesses of all groups offset one another.', zh: '全体指当根 K 线上被分组的标的，不是市场指数，也不是 Study 的基准。按组内标的数加权后，各分组的超额相互抵消。' },
  },
  tearRelativeIndex: {
    label: { en: 'Group index relative to universe', zh: '分组相对全体均值指数' },
    definition: { en: 'The cumulative index of each group divided by the cumulative index of the universe, bar by bar.', zh: '逐 K 线用各分组的累计指数除以全体均值的累计指数。' },
    read: { en: '1.0 means level with the universe; a line rising above 1 is a group outgrowing the average name. Lines fanning out in group order show the factor separating names beyond the market move they share. Not annualized. Diagnostic only; it does not change the verdict.', zh: '1.0 表示与全体均值持平；高于 1 并上升的曲线表示该分组跑赢平均标的。曲线按分组顺序发散，说明因子在共同的市场涨跌之外区分了标的。不年化。仅供诊断，不改变判定。' },
    core: { en: 'Published group index (compounded from 1) / universe index compounded the same way from the per-bar universe mean, on the full path before sampling. Empty from the bar at which either index becomes unavailable.', zh: '已发布的分组指数（从 1 开始复利）/ 以逐 K 线全体均值同样复利得到的全体指数，在采样前的完整路径上计算。任一指数不可用的 K 线起为空。' },
    caveat: { en: 'A ratio of two descriptive indices: overlapping multi-bar returns are compounded every bar and no costs are charged. Not drawn for a risk outcome.', zh: '两个描述性指数之比：重叠的多 K 线收益逐 K 线复利，且不计成本。风险结果下不绘制。' },
  },
  tearMonotonicity: {
    label: { en: 'All-group monotonicity', zh: '全分组单调性' },
    definition: { en: 'Signed rank correlation between the mean outcome of each group and its group number, over every frozen group.', zh: '各固定分组的平均结果与其分组序号之间的带符号秩相关，使用全部分组。' },
    read: { en: '+1: group means rise from the lowest to the highest factor group without exception; -1: they fall; near 0: no ordering. With only 3, 5 or 10 points it is coarse. Per-bar means, not annualized. Diagnostic only; it does not change the verdict.', zh: '+1 表示分组均值从最低因子组到最高因子组无一例外地上升；-1 表示下降；接近 0 表示没有次序。只有 3、5 或 10 个点，因此较粗糙。使用逐 K 线均值，不年化。仅供诊断，不改变判定。' },
    core: { en: 'The group means over the full split path are ranked with average ties and Pearson-correlated with the group numbers 1..Q; empty when the means do not differ.', zh: '对划分完整路径上的各分组均值按平均同值秩排名，与分组序号 1..Q 求 Pearson 相关；各均值没有差异时为空。' },
    caveat: { en: 'It ignores how far apart the groups are. It differs from the monotonicity in the quantile-return table, which always reads the fixed low, middle and high groups.', zh: '它不考虑分组之间差距的大小。它不同于分组收益表中的单调性，后者始终读取固定的低、中、高三组。' },
  },
}
