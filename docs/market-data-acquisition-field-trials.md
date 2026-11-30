# Market-data acquisition Skill field trials

Status: accepted `0.8.31` daily-route evidence for the explicitly named venue
matrix below, plus released `0.9.20` evidence for one bounded Yahoo XNYS
hourly route.

Related: [[plans/market-data-acquisition-skills]],
[[plans/truthful-us-equity-intraday-acquisition]],
[[docs/design/research-intake-and-dataset-snapshots]], and
[[docs/design/workspace-project-boundaries]].

## Evidence rule

A successful network request is not accepted market coverage. A coverage row
requires the two-source, market-semantic, packaging, strict-intake, and
fresh-worker evidence defined by [[plans/market-data-acquisition-skills]].
Development trials remain visible because they expose reusable Skill and Core
friction, but they do not silently satisfy that gate.

## Development trials

| Trial | Route | Result | Coverage authority |
| --- | --- | --- | --- |
| `us-yahoo-v1` | U.S. split-and-dividend-adjusted Yahoo Chart → V1 aligned package → Factor Project | passed | superseded single-source development proof |
| `us-dual-source-v3` | U.S. split-adjusted daily Nasdaq.com + Yahoo → comparison → selected Yahoo V4 → Factor Project | passed with disclosed volume anomalies | same-semantics dual-source, strict intake, and fresh-worker handoff pass |
| `cn-dual-source-v1` | XSHG/XSHE raw Tencent + Yahoo quote-history diagnostic → selected Tencent V4 → Factor Project | superseded comparison semantics | strict Tencent intake is valid, but Yahoo was later identified as split-adjusted; no raw cross-source agreement claim remains |
| `cn-dual-source-v3` | XSHG/XSHE/XBSE raw Sina + Sohu → comparison → selected Sina V4 → Factor Project | passed with disclosed XBSE volume differences | six-asset same-semantics price comparison, strict intake, and fresh-worker handoff pass |
| `cn-eastmoney-v1` | Eastmoney observable historical K-line | degraded | five retries ended in remote connection closure; no package or coverage claim |
| `tw-dual-source-v1` | official TWSE raw + FinMind raw → exact comparison → selected FinMind V4 → Factor Project; Yahoo diagnostic | passed with authority and aggregator boundaries | official-first overlap, strict intake, and fresh-worker handoff pass; TPEx remains |
| `kr-dual-source-v1` | XKRX raw Naver + Daum → comparison → selected Daum V4 → Factor Project | passed with material volume disagreement | same-semantics price comparison, strict intake, and fresh-worker handoff pass; KRX authority remains |
| `jp-dual-source-v1` | recent raw Nikkei + split-adjusted Yahoo → selected research-length Yahoo V4 → Factor Project | passed with distinct history/adjustment contracts | two routes, strict intake, and fresh-worker handoff pass; JPX authority remains |
| `vn-dual-source-v1` | VNDIRECT raw + Yahoo split-adjusted → selected VNDIRECT V4 → Factor Project | passed with distinct contracts and disclosed provider anomalies | two routes, strict intake, and fresh-worker handoff pass; venue authority remains |
| `xpar-dual-source-v1` | official Euronext XPAR raw + Yahoo split-adjusted → selected Euronext V4 → Factor Project | passed for named XPAR venue | two routes, strict official intake, and fresh-worker handoff pass; other EU venues remain |
| `crypto-binance-v1` | Binance Spot exact closed UTC hourly V2 package | passed | executable provider-Skill smoke; crypto is outside the first equity coverage matrix |
| `crypto-dual-source-v1` | BTC/ETH `1h` and `1d`, Coinbase USD + Binance.US USD numeric pair, Binance USDT coverage peer, Kraken spot check → V2/V3/V5 → strict Factor intake | passed with disclosed provider halts and Binance.US dispersion | framework-developer trial; two same-quote routes, raw pages, strict intake; no fresh-worker handoff yet |

### Fresh installed-wheel handoffs

Two isolated Grok Build coworkers received only an installed `0.8.31` wheel,
a newly initialized Workspace, ordinary assignments, the materialized Skill
bundle, and public provider access used by those Skills. They had no source
checkout, repository docs/tests/plans, prior field-trial paths, memory,
subagents, web search, or live coaching.

The first worker independently completed:

- U.S. Yahoo/Nasdaq split-adjusted acquisition and comparison for AAPL, MSFT,
  NVDA, QQQ, and SPY;
- strict Project `us-market-data-handoff`, request hash
  `e81df16eb5c55831d875eb97508ab41c5d5f1891eb1616c84c03835bee5d7adf`,
  snapshot hash
  `ac8c6d077f0658ba3333613bfaaca62e33be7f5be12929b987b9a1bd3999f80c`,
  and `aq validate: valid`;
- XSHG Tencent/Sina, XBSE Sina/Sohu, official-TWSE/FinMind, and
  official-Euronext/Yahoo smokes;
- truthful Eastmoney degradation and refusal to compare XPAR raw against
  split-adjusted history.

That worker exposed a real orientation defect: V4 daily Factor intake
validated, but `aq orient` incorrectly required a V2/V3/V5 interval surface.
Core now represents V4 as a content-locked `1d` surface with no feature
intervals and has a deterministic regression test.

The second worker used the rebuilt final candidate wheel
`auto_quant-0.8.31-py3-none-any.whl` with SHA-256
`c365da953d458699b5be7e6eef030400f1309a951e916493ccae8311eadaa2f0`.
It independently:

- acquired five Korean assets from Naver and Daum, found exact OHLC agreement
  across 383 sessions and material volume disagreement;
- selected Naver under an explicitly non-authoritative volume claim;
- created Project `kr-market-data-handoff`, request hash
  `894909378a7f9a211e7bc36836c8d50d2e692553a3b128e0b555f69c54c9900d`,
  snapshot hash
  `288d5c810cad1e4e3151eec32f02334e297039690666f5df88bbd66f904cfba2`;
- passed both `aq validate` and the repaired `aq orient`, which exposed
  `baseInterval: 1d`, no feature intervals, and `tradingAuthority: none`;
- completed Nikkei/Yahoo and VNDIRECT/Yahoo dual-route smokes without
  comparing unlike adjustment contracts.

Together these handoffs cover the required XNYS-style, mainland-China,
non-U.S. Asian, and named-EU paths plus the remaining Japan, Korea, and
Vietnam rows. No long backtest or trading action was run.

### U.S. XNYS hourly release handoff

Date: 2026-08-01. Release: `0.9.20`.

This route is deliberately narrower than the accepted daily matrix. Yahoo
Chart is the only installed historical-hourly source; Nasdaq remains daily and
is not counted as peer confirmation. The Skill accepts fixed XNYS regular-
session `1h` requests, maps provider bucket-start labels to canonical completed
bar closes, and emits aligned split-adjusted V3 only when every requested asset
contains every expected observation. Raw JSON, events, request parameters,
response metadata, hashes, and the transformation audit remain beside either
the successful package or structured failure.

The unchanged negative request covered SPY, QQQ, IWM, TLT, and GLD from
2024-08-01 through 2026-07-31. Installed-candidate Grok session
`019fbd8e-57c1-7352-a3e0-445b23bdf1bf` retained the caller's exact two-year
question and stopped on `provider.range-preflight`: 501 requested sessions and
3,492 expected hourly rows per asset required a provider start outside Yahoo's
observed trailing range. No package, Project intake, Run, Session, Report, or
Dossier was manufactured. A later clean installed smoke reproduced that
no-package failure with SHA-256
`3ce2bd937b19beeae0ac89bf5b237b55536341646769f05ecf2a1a280804e0cf`.

The positive caller-fixed trial used the same five ETFs from 2026-04-01 through
2026-05-29 inclusive, one-hour base bars, and causal completed daily context.
Two earlier candidate workers exposed and preserved real Workbench defects: a
Pandas 3 datetime-storage-unit false mismatch, then a public Factor-program gap
that let missing daily warm-up become neutral zero. Neither artifact counts as
release proof.

Fresh Grok session `019fbdae-2611-7870-b313-2c3e0a97d5a7` used only installed
candidate wheel SHA-256
`c27999af29517c5829b206052013bef6431a4053150f0fb8968d8ef796a7785a`,
public CLI/Skills, and zero staged data. In Pandas 3.0.5 it completed:

- one aligned package with 287 `1h` bars and 41 completed `1d` bars per ETF;
- package hash
  `bae6c48f3c1f8e03f62dd9f0aeee2433457da0ef4863f1bf96b266ae7654bbaa`,
  dataset hash
  `2acb1d351eb3aab7910ea49909a86bcad59ad8963ffb7cc30c45117d800c5a88`,
  and snapshot hash
  `1518e57e23de3cde546f207cc451f4f73aa165449e8418a2258c4284b479c164`;
- Project `intraday-reversal-regime`, one immutable Factor Run
  `run-20260801T141917043136Z-de42b2037d16`, zero Sessions, one Report, and
  one Factor-only Dossier;
- exact candidate/component missing-state parity at `0.8571428571` coverage
  for every asset;
- validation four-bar rank IC `-0.08449258433998387`, versus
  `-0.1584905660377358` for plain two-hour reversal.

The daily gate mitigated a harmful score but did not establish positive edge.
The worker therefore refused Portfolio and RL, retained
`tradingAuthority: none`, and completed public validation, Orientation, Studio,
and terminal handoff. Independent reconstruction reproduced the 53-observation
validation IC exactly and all candidate prefixes at three fixed cut points.
This proves the successful acquisition/intake/research path without claiming
general U.S. hourly completeness, an independent hourly peer, dividend-adjusted
intraday OHLC, or a useful trading signal.

### `us-yahoo-v1`

Date: 2026-07-30.

Purpose: prove that Skills materialized by a newly initialized Workspace can
produce and strictly bind one real daily panel without accessing the AutoQuant
source tree during acquisition.

Input and execution:

- Workspace:
  `/Users/ame/2607AutoQuant/market-data-field-trials/us-yahoo-v1/desk`;
- materialized Skill bundle:
  `a1da64d709cee97b88e2bd7e306ed6e729afb394faff9e52b66ba23c8a20d413`;
- Harness version reported by the candidate Workspace: `0.8.30`;
- provider route: `fetch-yahoo-ohlcv`;
- assets: AAPL, MSFT, NVDA, QQQ, and SPY;
- requested interval/window: completed daily observations, 2024-01-01 through
  the 2026-07-30 end-exclusive boundary;
- transformation: Yahoo adjusted-close/quote-close ratio applied to already
  split-adjusted quote OHLC, producing split-and-dividend-adjusted history;
  provider volume unchanged;
- panel: exact common observed dates.

Evidence:

- original provider retrieval time:
  `2026-07-30T12:11:39+00:00`;
- normalized rows: 645 per asset, 2024-01-02 through 2026-07-29;
- zero-volume rows: zero in every normalized asset;
- dataset package hash:
  `78032c28f8c14256565260ade5c2616e61e915f7ac34eff57e91a7118aa15790`;
- strict request hash:
  `95a6f2478d7ab6c2368755732f62b081e879244d5141332a764218024ac6c6c0`;
- Project snapshot hash:
  `2be2639a2fc946c06867c879be40fb0703fec0d80a2814dd93a7cc4e44ff134e`;
- Project: `us-yahoo-skill-v1`;
- `aq validate` returned `valid: true` with no diagnostics.

The provider audit preserves each raw JSON and normalized CSV hash. The
separate package audit re-derived 645 union and intersection timestamps and
basic OHLCV invariants before intake.

Observed friction and disposition:

- the host had `python3` but no `python` command; every bundled executable
  example now uses `python3`;
- this was a framework-developer execution, not an isolated fresh-worker
  trial;
- the old package used the historical label `provider-adjusted`; the current
  Skill replaces that ambiguous label with
  `split-and-dividend-adjusted`;
- Yahoo remains one broad delayed external provider and does not authenticate
  venue or adjustment claims;
- no second provider was compared, so U.S. coverage remains unaccepted.

### `cn-dual-source-v1`

Date: 2026-07-30.

Purpose: prove that source plurality changes route choice rather than merely
duplicating downloads.

Routes and evidence:

- Tencent raw daily route:
  `fetch-tencent-ohlcv`;
- Yahoo quote-history route (later identified as split-adjusted):
  `fetch-yahoo-ohlcv`;
- assets: 600519, 601318, and 600036 on XSHG; 000001 and 000858
  on XSHE;
- both routes returned the same 622 session dates from 2024-01-02 through
  2026-07-29 for all five assets;
- Tencent converted observed provider lots to shares by the explicit
  multiplier 100; per-asset median Tencent/Yahoo share-volume ratios ranged
  from `0.9999997559` to `1.0000001442`;
- Tencent package hash:
  `4f103dd066f0b6abf2b8fdecb75a342ec8d88be8269e46fd6ed8246496054d2e`;
- Yahoo package hash:
  `3bed6aa244d5ae881951803a908590387b0e24185aa474ea8987604756a639f2`;
- comparison audit hash:
  `e909d3102788876772460503129e319b96c4633f203e6f53c6d22269f3448fff`.

The diagnostic exposed isolated Yahoo anomalies rather than suppressing them.
On 2024-07-05, Yahoo reported zero volume and a flat price for 600519,
601318, and 600036 while Tencent retained ordinary OHLCV; on 2024-03-29,
Yahoo volume differed materially for all five assets. Ordinary rows visually
matched over much of the bounded period, including the expected sub-100-share
difference from Tencent's lot quantization. However, the current Yahoo
semantic audit establishes that Chart quote OHLC is split-adjusted, while the
Tencent package is raw. The old comparison therefore cannot support a
same-semantics price-agreement claim. Tencent remains the valid selected raw
package for intake; the comparison is retained as historical diagnostic
evidence.

Strict intake evidence:

- materialized candidate Skill bundle:
  `2b8541fa871238ead003f66f78ef51ee0ccc7a42bf35d1604d076ab342bfd0d2`;
- Project: `cn-dual-source-raw-v1`;
- request hash:
  `3717618588a291acd8a24cbe7a7339deca2893ad789d34bb765c229240c0d619`;
- snapshot hash:
  `b0142c5d822e56dcb7444d883a49a2504f7eb86cb4ba5410d7026942de139b2d`;
- `aq validate` returned `valid: true` with no diagnostics.

This is not yet accepted mainland-China coverage. It has no isolated worker,
no XBSE symbol proof, no second proved raw route, and neither observable route
is exchange authority.

### `cn-dual-source-v3`

Sina and Sohu independently acquired the same six raw daily equities:
600519, 601318, and 600036 on XSHG; 000001 and 000858 on XSHE; and
post-migration 920019 on XBSE. Across 439 common sessions from 2024-10-11
through 2026-07-30, every open, high, low, and close value matched exactly.
Shanghai and Shenzhen volume differed by at most 64 shares and passed the
configured lot-rounding tolerance. The XBSE series retained three material
volume differences, including a maximum `1,350,001` shares, so only price
agreement is claimed.

- selected Sina package hash:
  `ec9cd6aff3442a33d880a4006f4fa2314ba77e5d8cbb831a65d6dd19f4b2d7cc`;
- independent Sohu package hash:
  `d7c30179c7231a31b7c738d66610d8e7883433fe7286ba9fcad3713a93b07b8f`;
- comparison hash:
  `eddfc66ce171cb7be2983d6f5a840518ec20f72c1614500f44af6870c031171f`;
- Project: `cn-dual-source-raw-v3`;
- request hash:
  `dffd60dc273318c956ac1860036f9dd717badbf2feab90ba57f09f715e68571f`;
- snapshot hash:
  `fed51691d6f15fbd871ecfa69c9772fa0eef99346c28a5798bb2336c9cd17d57`.

`aq validate` returned `valid: true`. Sohu converts its displayed
100-share lots to shares and checks the reported ten-thousand-CNY traded
value; both routes remain observable providers rather than exchange
authority. This supersedes the earlier “XBSE has one route” limitation.

### Degraded Eastmoney route

At 2026-07-30 20:21 Asia/Shanghai, the checked-in Eastmoney script attempted
the named five-asset XSHG/XSHE raw request. All five bounded retries for the
first asset ended in `RemoteDisconnected: Remote end closed connection
without response`. No package was created, no alternate endpoint was silently
selected, and the route remains visible as degraded provider-access evidence.

The deterministic parser test still proves that an accepted Eastmoney
response must convert `f56` lots to shares and validate that conversion using
`f57 amount / shares` inside the reported daily low/high range.

### Taiwan development evidence

The first official TWSE attempts exposed two reusable CDN constraints: the
newer `/rwd` path returned an incomplete 307 security response, and the
working official `/exchangeReport/STOCK_DAY` route was sensitive to query
parameter order and bursty access. The Skill now preserves the observed
`response=json`, `stockNo`, `date` order, defaults to a three-second delay, and
audits exact request URIs. It also records and omits rows whose official OHLC
fields are `--` rather than filling them.

The corrected route acquired 61 official raw daily observations from
2026-05-04 through 2026-07-29 for TWSE-listed 2330, 2317, 2454, 2881, and
2308. The package hash is
`7945d36dd01416de6a3f04a4b90fb1774255fa30e570bbe5a3486c184692d9bb`.
FinMind independently acquired a research-length raw panel from 2024-01-02
through 2026-07-30. Across the 61-date official overlap, every OHLC and volume
value matched exactly for all five assets:

- FinMind package hash:
  `98f8b2756737301b7ee46ccd5237b5ded3691341bf1ae58c16c463ea83023151`;
- TWSE/FinMind comparison hash:
  `5ef2c66e93719f67099b7f1e0e5319be3364ae7bd57ed82ace90a3ded3d76713`;
- selected Project: `tw-raw-v1`;
- request hash:
  `c82aadcbf25ed391deaf5c8c53e51f7a1f81a705da26e5594ba5a29fa6e2169e`;
- snapshot hash:
  `cb53ab84073d99425a908808c8ba20744b18de24a0ea2e968677027be30afc56`.

Strict intake and `aq validate` passed. FinMind remains an aggregator rather
than exchange authority. Its audit omits one explicit all-zero no-trade
placeholder for 2317 and records five dates where `Trading_money / volume`
falls outside displayed OHLC, plausibly because the money field covers a
broader trade scope. None is repaired or hidden.

Yahoo remains a third, different-semantics route. Its short overlap package
contained a flat zero-volume 2026-07-10 row for every asset; its longer
2024-2026 package was correctly rejected by strict intake for a zero-volume
row. Official TWSE is therefore first for authority, FinMind supplies the
independently executable raw research panel, and Yahoo remains a
split-adjusted diagnostic. A burst-sensitive attempt to extend official
history ended in a 307 security response and was not silently substituted.
TPEx remains a separate future venue route and is not claimed by this TWSE
acceptance. The later installed-wheel worker completed the Taiwan handoff.

### U.S. dual-source development comparison

Nasdaq.com and Yahoo both returned split-adjusted daily AAPL, MSFT, NVDA, QQQ,
and SPY history from 2024-01-02 through 2026-07-29. Four assets had 645 observations
from each source. Nasdaq omitted one unusable SPY row containing display
`N/A`, leaving 644 SPY observations; the Skill retained the raw response and
counted the complete-row omission rather than coercing volume to zero.

- Nasdaq package hash:
  `7d90e35144b3821f5524898f303d7008598cdde4f63b18c6dbffa4be1aad4342`;
- Yahoo package hash:
  `28e13d5c6ca707789079608de078a9d280efbe24d2b1bcaa0fc673ac9c80bb02`;
- comparison audit hash:
  `6bf597d88a3afed357c2d00488618ccb4c2714a9b64eb0f1ab16ec1d6d5c87e9`;
- 644 dates were common to the full five-asset panel;
- every split-adjusted OHLC comparison passed the configured price tolerance;
- median volume ratios were exactly `1.0`, but isolated volume differences
  remained, including a suspicious Nasdaq SPY value of `9,999,999` on
  2026-04-17 versus Yahoo `70,661,900`.

Yahoo is the selected package for this sample because its panel is complete
and Nasdaq contains the disclosed placeholder-like volume. Strict intake
created Project `us-dual-source-split-v3` with request hash
`68ea6ecd8f18cbd2e4a23c238b30ec92b65624e9a0b1e247789d59e9135ed2a6`
and snapshot hash
`1724d188aadc34061db37da522aa4013b649fd07f44cc1d5246be6f015a02ec8`;
`aq validate` returned `valid: true` with no diagnostics. The later installed-
wheel worker completed the required U.S. handoff.

### South Korea dual-source development comparison

Naver Finance and Yahoo were compared for 005930, 000660, 005380, 035420, and
035720. After the Yahoo Skill's explicit session-date boundary fix:

- Naver returned 382 raw observations per asset from 2025-01-02 through
  2026-07-29;
- Yahoo returned 381 per asset over the same visible endpoints;
- the five-asset common panel contained 381 dates;
- ordinary price and share-volume rows agreed, while each asset retained one
  material volume difference and a small number of isolated price
  discrepancies;
- Naver package hash:
  `c7c8ce1c61d403be34e5390119e50025c52c1c973109fb5ecfd9959a3254e79d`;
- Yahoo package hash:
  `f89403dbdd33a5e0a864e248036fa986e995d64bef187edb22e8b57f52cdac1a`;
- comparison hash:
  `104168b165b174db66b271206de08f0731989dc1ced83eec89d7b1f1f3915404`.

The first Yahoo attempt exposed that provider `period2` is not sufficient to
enforce a non-U.S. session-date end boundary. The reusable Yahoo Skill now
applies the requested Gregorian `[start, end-exclusive)` filter after parsing
and audits removed rows. The later semantic correction also establishes that
Yahoo quote OHLC is split-adjusted, so the prior Naver/Yahoo artifact is a
cross-route diagnostic rather than a same-semantics comparison.

Daum then supplied the second raw route. Naver and Daum covered 382 common
sessions for all five assets from 2025-01-02 through 2026-07-29, with every
OHLC value matching exactly. Daum also supplied the 2026-07-30 session.
Reported volume differed on most dates and materially on isolated sessions,
so the accepted claim is raw price consistency, not volume equivalence.

- Daum package hash:
  `42e9a8a50ae054ee8afac7123bbce5114da9e361bacb42c790979f9b524d6346`;
- Naver/Daum comparison hash:
  `7f0303f7fdd31c5280659d4ebbf2db69d4451bc32628ff66f7d878569088c495`;
- Project: `kr-dual-source-raw-v1`;
- request hash:
  `ba7b6dd55ea194b4327223eb574f8fd6bf38751e9cad1956e8307fc4ec98f1b1`;
- snapshot hash:
  `39e7aa508e8e6323b6b4e5e8d55d7c3875c1bd5445c068f33aa5664f6892c210`.

Daum was selected because its accumulated traded value permits a per-row
consistency check. Strict intake and `aq validate` passed. Neither raw route
is KRX authority. The later installed-wheel worker completed the required
Korean handoff while preserving that limitation.

### Vietnam dual-route development evidence

VNDIRECT acquired VCB, VNM, FPT, HPG, and VIC across named HOSE listings from
2025-01-02 through 2026-07-29. Its raw route converts the provider's
thousand-VND price unit to VND, preserves `nmVolume` as shares, and checks the
reported `nmValue / nmVolume` scale. One VNM row had internally contradictory
OHLC bounds; the Skill retained it in the provider audit and excluded it from
the package without repair. The VNDIRECT raw package hash is
`5ed799a5754a502c5dc8dfb77587c0b2a062fb362627c37f51bff765897bfaa0`.

Yahoo independently acquired the same named assets and exposed additional
flat zero-volume rows. Its corrected package is split-adjusted, with hash
`d1e81eaa85726c626880a13cd552d5cd92bf8dc2207062ceed180d7b23b719ed`.
The large historical price differences are expected from unlike corporate
action contracts and do not support a price-equivalence claim. Vietnam now
has two executable provider routes. The VNDIRECT package was strictly bound
to Project `vn-raw-v1`; request hash
`98de9755c38895195a204cff823c22083e79b12bda3fb7498b99716e91cf1b39`,
snapshot hash
`596da6b3413b286eb838eaca97d37a5896992a3bcdebccfa011d3ffef2d7a32c`,
and `aq validate` returned `valid: true`. Coverage is accepted only for these
named provider-observed HOSE listings, not as venue-authoritative history; the
later installed-wheel worker completed the required handoff.

### Japan dual-route development evidence

Nikkei's displayed one-month history independently acquired raw daily OHLCV
for 7203, 6758, 9984, 8306, and 6861 from 2026-07-01 through 2026-07-30.
Yahoo acquired the same recent sample with a split-adjusted contract. Every
recent close and volume value happened to match, but unlike adjustment
contracts are not promoted to semantic equivalence.

- Nikkei recent raw package hash:
  `0d7136dc1f82aa6a03c4bbb018a95641399b7e6d140f207401f22c94b50451aa`;
- Yahoo research-length split-adjusted package hash:
  `110c1aae3f65e4af9687d8e4e181df9c5ee56a6d54f2146649d9e7dc7e015a91`;
- selected Project: `jp-split-v1`;
- request hash:
  `7f560bfdcc586705b3c5b3e7715c83fe8bbede626f78236a61e2c460387141f0`;
- snapshot hash:
  `d31862f6c2e116fac8aa9ebe12c8ee0d0d3a58f2c666338d4169f68663ff1040`.

Nikkei is useful as a recent independent freshness route but deliberately too
short for Factor intake. Yahoo's 2024-01-04 through 2026-07-30 panel was
therefore selected for strict intake, which passed validation. Neither route
is JPX authority. Credentialed J-Quants remains a documented future
authoritative option; the later installed-wheel worker completed the required
handoff without overstating authority.

### Euronext Paris dual-route development evidence

Official Euronext Live acquired raw daily XPAR history for MC, TTE, SAN, SU,
and AI from 2025-01-02 through 2026-07-29. Yahoo independently acquired the
same named assets under its split-adjusted contract. The two sources prove
route plurality but are not numerically compared as equivalent.

- official Euronext package hash:
  `aeb75b386fdd455a10c368e84d2bed45da20ee3f3cbe25c3924d398558f581e0`;
- Yahoo package hash:
  `ccdbf375c07b83d796e284a33420a30d93a2d3c4a487f2356d6faae4b1fc0dda`;
- selected Project: `xpar-official-raw-v1`;
- request hash:
  `74f10ba5d7186970278aa4e8e523a4fc5fc88bbc6cbf143fbd6e71afaf87c347`;
- snapshot hash:
  `5aa4dc9b409d5556557e7173decdc5f0165ae30b7e3ddee6ffe3d07e6437fea2`.

The official raw package passed strict intake and `aq validate`. This proves
only the explicitly named XPAR venue; “EU equities” is not treated as one
calendar, venue, or data contract. Other named European venues remain future
coverage; the installed-wheel worker completed the required XPAR handoff.

### Binance executable smoke

The Binance provider Skill acquired 24 exact continuous UTC hourly closes for
BTCUSDT and ETHUSDT from 2026-07-29T12:00Z through 2026-07-30T11:00Z. The V2
package hash is
`3a6fe25a9129a3dbbe10960378ca85a9086e6777f2c68f16834f9a844d740158`;
the package audit confirmed a 3,600-second grid, no missing rows, and no
zero-volume observations.

### Crypto spot dual-source trial

Date: 2026-11-30. Plan: [[plans/crypto-exchange-ohlcv-routes]].
Framework-developer execution from the repository Workspace; no
fresh-worker handoff yet.

Request: BTC and ETH spot, one year of completed bars. `1h` closes
2025-11-30T01:00Z through 2026-11-30T00:00Z (8,760 expected per asset);
`1d` closes 2025-12-01T00:00Z through 2026-11-30T00:00Z (365). Retrieved
2026-11-30 08:37–08:49 UTC. Every provider command ran through
`run_route_attempt.py`. Staging lives under `staging/market-data/` (ignored,
not committed): 41 dated API probes with headers and an `index.tsv` of
time, status, SHA-256 and URI in `crypto-route-probes-2026-11-30/`, one
directory per dataset id below, the executed runner scripts and logs, and
`crypto-field-trial-comparisons/` with the comparison audits and the
`analyze_field_trial.py` summary. The trial made about 270 public requests.

#### Measured provider contracts

| Property | Binance Spot | Binance.US | Coinbase Exchange |
| --- | --- | --- | --- |
| Pair and quote | `BTCUSDT`, USDT | `BTCUSD`, USD | `BTC-USD`, USD |
| Rows per request | 1,000 (a larger `limit` is silently capped) | 1,000 (same) | 301 (`(end - start) / granularity` ≤ 300, both ends inclusive); 350 without a range |
| Time label | open, ms; `closeTime` = open + interval − 1 ms | same | bucket start, s |
| Order | ascending | ascending | newest first; row is `[time, low, high, open, close, volume]` |
| Granularities used | `15m`, `1h`, `4h`, `1d` | same | `15m`, `1h`, `1d`; `4h` and `2h` return HTTP 400 |
| Forming last bar | returned | returned | returned, behind a 300 s shared cache (`Cache-Control: public, max-age=300`, `Age`) |
| No-trade bar | zero-trade row flat at prior close | same (54 of 300 BTCUSD minutes) | omitted (BTC-GBP: 133 of 301 minutes present) |
| Halt or maintenance | 2023-03-24: 12:00 hour ends 12:39:41, 13:00 absent | 2026-08-31: 03:00 hour ends 03:56:00, opens 04:00–12:00 absent | 2026-05-08: BTC-USD opens 02:00–06:00 absent; ETH-USD five zero-volume flat rows |
| Rate headers | `x-mbx-used-weight-1m`, 2 per request | same; 6,000 per minute | none; Cloudflare cache headers |

Binance.US did not share Binance's 2023-03-24 outage: it is a separate venue.
A recheck of Coinbase `BTC-USD` on 2026-11-30 returned the same 2026-05-08
omission at `1h` and an empty `1m` window, so the gap is persistent provider
history, not a transient page.

#### Grid reconciliation

| Dataset id | Panel | Asset | Expected | Actual | Absent | Placeholders | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `crypto-coinbase-1h-aligned-v1` | aligned | BTC | 8,760 | 8,755 | 5 | 0 | provider failure |
| | | ETH | 8,760 | 8,760 | 0 | 5 | (would pass) |
| `crypto-binanceus-1h-aligned-v1` | aligned | BTC / ETH | 8,760 | 8,751 | 9 | 9 / 110 | provider failure (truncated bar and gap) |
| `crypto-binance-1h-aligned-v1` | aligned V2 | BTC, ETH | 8,760 | 8,760 | 0 | 0 | package |
| `crypto-coinbase-1h-observed-v1` | V5 | BTC / ETH | 8,760 | 8,755 / 8,760 | 5 / 0 | 0 / 5 | package |
| `crypto-binanceus-1h-observed-v1` | V5, `--drop-truncated-bars` | BTC / ETH | 8,760 | 8,750 | 10 | 9 / 110 | package |
| `crypto-binance-1h-observed-v1` | V5 | BTC, ETH | 8,760 | 8,760 | 0 | 0 | package |
| `crypto-{coinbase,binanceus,binance}-1d-observed-v1` | V5 | BTC, ETH | 365 | 365 | 0 | 0 | package |
| `crypto-binance-4h-aligned-v1` | aligned V3 | BTC, ETH | 2,190 | 2,190 | 0 | 0 | package |

Gap list: Coinbase BTC-USD closes 2026-05-08T03:00Z–07:00Z (5 bars).
Binance.US BTCUSD and ETHUSD close 2026-08-31T04:00Z (truncated at 03:56,
dropped by the explicit policy) and closes 05:00Z–13:00Z (9 bars). Binance
Spot: none in the year. Placeholders are zero-trade or zero-volume rows flat
at the prior close; they stay in the packages and are counted.

The aligned failures are the intended behavior: each wrote
`provider-failure.json` with raw pages and missing ranges, the wrapper wrote
`route-failure.json` with exit 1, and no package exists. The same windows
were then re-acquired observed-only.

#### Numerical comparison (same quote, USD)

Coinbase against Binance.US with the packaging comparison; close difference
is |a − b| / max(|a|, |b|) in basis points.

| Asset, interval | Common bars | p50 | p99 | max (close) | Coinbase/Binance.US median volume |
| --- | --- | --- | --- | --- | --- |
| BTC `1h` | 8,745 | 3.39 | 31.58 | 70.61 (2026-03-11T15:00Z) | 735× |
| ETH `1h` | 8,750 | 4.85 | 42.33 | 105.64 (2026-02-17T08:00Z) | 433× |
| BTC `1d` | 365 | 3.20 | 28.32 | 40.95 (2026-01-05) | 488× |
| ETH `1d` | 365 | 4.77 | 34.53 | 46.77 (2026-03-22) | 274× |

Binance Spot USDT was compared with Coinbase in coverage-only mode: 8,755
common BTC hours (the five Binance-only hours are the Coinbase halt), 8,760
ETH hours, and 365 common days for each asset. Before this change the
comparison script also accepted a numerical USDT-versus-USD comparison of the
same packages and emitted price differences; it now refuses with
`packages quote common symbols in different currencies (BTC, ETH); compare
with --mode coverage-only`.

#### Kraken spot check

Kraken public OHLC (`XBTUSD`, `ETHUSD`) returns only the latest 720 committed
bars plus the forming one, so the `1h` sample covers closes
2026-10-31T09:00Z–2026-11-30T00:00Z (712 bars) and the `1d` sample covers the
whole trial year. Kraken had no gap and no zero-volume row in either sample.
Close differences in bps (p50 / p99 / max):

| Sample | Coinbase vs Kraken | Binance.US vs Kraken | Coinbase vs Binance.US |
| --- | --- | --- | --- |
| BTC `1h` | 0.79 / 4.23 / 18.66 | 2.36 / 11.13 / 15.61 | 2.97 / 12.57 / 15.32 |
| ETH `1h` | 0.88 / 5.93 / 11.99 | 2.38 / 12.65 / 30.20 | 2.69 / 13.19 / 29.49 |
| BTC `1d` | 0.90 / 4.27 / 10.68 | 2.84 / 27.90 / 42.36 | 3.20 / 28.32 / 40.95 |
| ETH `1d` | 0.94 / 6.21 / 30.07 | 4.75 / 35.53 / 50.68 | 4.77 / 34.53 / 46.77 |

The excess dispersion belongs to Binance.US: it sits as far from Kraken as
from Coinbase, while Coinbase and Kraken agree three to four times more
tightly.

#### Route-pair decision

For numerical dual-source comparison of USD crypto spot, use Coinbase
Exchange as the anchor and Binance.US as the installed peer. It is the only
installed same-quote pair, and it shared 8,745 of 8,760 BTC hours and 8,750
ETH hours. Set its disagreement threshold from the measured quantiles (about
32 bps BTC and 42 bps ETH at the `1h` p99), not from zero, and treat a breach
as a Binance.US liquidity question first. Binance Spot stays a coverage and
freshness peer because it quotes USDT. Coinbase and Kraken measured as the
tighter pair (p50 0.8–0.9 bps, p99 4–6 bps), but Kraken's public OHLC cannot
supply a year of `1h` history, so it stays a spot check until a full-history
Kraken route exists.

#### Intake

Every package passed `audit_ohlcv_package.py`. Strict intake ran in a
throwaway Workspace outside the repository with `--template ohlcv-factor-lab`,
BTC as the long-only prediction asset and ETH as context:

| Project | Package schema and SHA-256 | Snapshot hash | `aq validate` |
| --- | --- | --- | --- |
| `coinbase-btc-1h` | V5 `f0b9b2db08e2245166a8728743f57d88df253370fcc0cb4f259be68934274719` | `339212b4f5c61a29ebf7b8380335e466f9d6c3b4cece6c70e3d471078e89c004` | valid |
| `coinbase-btc-1d` | V5 `6ca100405c2784a54b964b1edc5ecac8bba4f46c3b43cbdcc82c9be6fe2709b4` | `a571cfa9182adbae13ea16127187653f6906af17dd1ec5239c1629797f419544` | valid |
| `binance-btc-1h-v2` | V2 `5c0633662534bdf3309eadb1b272a9d3ebf56803d3865d29f0eeb7c4d4fc454d` | `9cfc131240e49a32c2f09760927a7a6641d9d06e3425233767f8064712f358dd` | valid |
| `binance-btc-4h-v3` | V3 `ab21c303cd44363bacca5d41af7d5444af045053d42bb13c386c0d0cb1abe6a6` | `ff28d715c608c8887a93ed4dd9d2312f6070209470c074f682261b74fa9ee1ae` | valid |

The Coinbase request hashes were
`7ddec4d79ae6b77301764b13d64d3ca1ae78e9836a9fa4402ba45ab3058d4e2f` (`1h`)
and `f6b4dd1e9b6f9071b5b4c0ec5f39bc8709bfabe364427d53941ab15fd0f580dd`
(`1d`). Other package hashes: Binance.US `1h` V5
`9a6efcf085358f38a4b08807c2fc6263be1d105d98c2eb023dcfea9a0757cdc8`,
Binance `1h` V5
`a299a42aa1e248dbf79482b645aa4eae65aa0c2536a317ea11bc6178852f8b81`,
Binance.US `1d` V5
`b7a9cfbd8c45786341c1fc735164d6677c4dec46385be5bcac2dab8f8d856a7f`,
Binance `1d` V5
`e39d4857b61916173c75bc1ee2e4fd4eb745aa41808fd4ea9401422be8338fa8`.
No Run, Session, or research claim was made.

#### Friction

- The first runner passed a relative `.venv/Scripts/aq-python.exe` inside the
  wrapped command. On Windows the wrapper could not launch it and wrote six
  `route-failure.json` records with exit 127; absolute paths fixed it. Those
  records are kept under `crypto-field-trial-launch-failures/`. The Skill
  examples already use `aq-python` from `PATH` with absolute script paths.
- The aligned `1h` year failed on two of three routes. Observed-only V5 was
  the truthful package for those routes; it is Factor-only.
