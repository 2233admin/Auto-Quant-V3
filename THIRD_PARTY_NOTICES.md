# Third-party notices

## Factor tear-sheet formula references

`autoquant/factor_tearsheet.py`, its numerical parity tests, and the Studio
metric catalogue use independently written implementations of the methods in
[JoinQuant/jqfactor_analyzer](https://github.com/JoinQuant/jqfactor_analyzer)
(`performance.py`, MIT) and [Alphalens / alphalens-reloaded](https://github.com/stefan-jansen/alphalens-reloaded)
(`performance.py`, Apache-2.0; original Alphalens Copyright 2017 Quantopian, Inc.).
No implementation source was copied or vendored and neither analyzer is a runtime
dependency. Group means, entrants/current-name turnover, rank autocorrelation
and per-horizon Spearman IC follow those reference formulas. Core deliberately
retains its ordinal bins, split purging, unannualized units, raw forward outcomes,
HAC inference and descriptive multi-bar compounding. Exact differences and
cost assumptions are documented in `docs/design/full-factor-tear-sheet.md`.

## Signal-delay half-life method reference

`autoquant/factor_half_life.py` follows the method described in the
documentation of [QuantSkills skill-factor-decay](https://github.com/quantskills/skill-factor-decay)
(GPL-3.0): an exponential fit to an IC decay curve, a bootstrap interval for the
half-life, and separate handling of sign reversal and noise. Only the method
notes were read; no source, documentation text or data was copied, and the
skill is not a dependency. AutoQuant fits the decay over signal delay (the
tear sheet's `signalDelay`) rather than over cumulative forward horizons, and
resamples whole bars in blocks of the primary horizon.

## animate-ui

Studio's motion kit (`studio-app/src/components/motion/`) is adapted from the behaviour of
[animate-ui](https://github.com/imskyleen/animate-ui) (sliding highlight and tabs, auto-height and collapsible, counting
number, progress, copy button, theme toggler). The source was read for how the components behave; the code in this
repository is hand-written for Studio (plain CSS on Studio's design tokens, small React hooks, the Web Animations API and
ResizeObserver). No animate-ui file is copied verbatim, no Tailwind, Radix or Motion dependency is added, and the
components are not redistributed in their original form. Every adapted file carries a header comment naming what was kept
and what was changed.

Licence: MIT + Commons Clause. Permission notice, as published in the project's `LICENSE.md`:

```
MIT + Commons Clause License Condition

Copyright (c) 2025 Elliot Sutton

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, and distribute the Software **as part of an application, website, or product**, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

## Commons Clause Restriction

You may use this Software, including for any commercial purpose, **so long as you do not sell or redistribute the components themselves in their original form—whether alone or in a bundle.**

## No Warranty

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Files adapted: `reducedMotion.ts`, `useSlidingHighlight.ts`, `Collapse.tsx`, `AnimatedDetails.tsx`, `AnimatedValue.tsx`,
`Progress.tsx`, `CopyIcon.tsx`, `themeTransition.ts`, `motion.css`.

## Studio fonts (direction H, 2026-11-04)

All faces are licensed under the SIL Open Font License 1.1. Licence texts for the vendored files sit in
`studio-app/src/design/fonts/`; the Noto Sans SC licence ships in its npm package.

- **Smiley Sans 得意黑** (Chinese headings), Copyright (c) 2022-2024 atelierAnchor,
  [atelier-anchor/smiley-sans](https://github.com/atelier-anchor/smiley-sans), `SmileySans-Oblique.ttf.woff2`
  vendored unmodified (1.15 MB, no subsetting needed).
- **0xProto** (every Latin letter and number: labels, values, ids, code), Copyright (c) 0xType Project Authors,
  [0xType/0xProto](https://github.com/0xType/0xProto) release 2.502; `0xProto-Regular.woff2` and `0xProto-Bold.woff2`
  vendored unmodified.
- **Noto Sans SC** (body), Copyright (c) Google / Adobe, via the `@fontsource-variable/noto-sans-sc` npm package.

## ShinkaEvolve research layer

`autoquant/shinka_research/`, `tests/shinka_research/`, `examples/shinka_quant_research/` and
`docs/shinka-research/` are a direct port of the `shinka/research/` layer, its tests, example and docs from the
[2233admin/ShinkaEvolve](https://github.com/2233admin/ShinkaEvolve) fork (commit `a43eb89`, branch `main`) of
[SakanaAI/ShinkaEvolve](https://github.com/SakanaAI/ShinkaEvolve). Imports (`shinka.research` to
`autoquant.shinka_research`), lazy engine access, test paths and the binding of a direction to an AutoQuant Project
were changed; see `docs/shinka-research/PORT.md`. The fork's web UI was not carried over; Studio draws these pages
with its own code.

Licence: Apache License 2.0, Copyright Sakana AI and contributors; the licence text is shipped as
`autoquant/shinka_research/LICENSE-ShinkaEvolve-Apache-2.0`. The ShinkaEvolve evolution engine itself (`shinka`) is
not vendored; it is an optional dependency (extra `shinka-engine`).

## Lorentzian Classification

`examples/lorentzian_knn/candidate.py` is a pandas/NumPy port of the Lorentzian Classification indicator by Justin
Dehorty ([TradingView script](https://www.tradingview.com/script/WhBzgfDu-Machine-Learning-Lorentzian-Classification/)).
The port follows the Python port in
[artificial-intelligence-edge/lorentzian-classification](https://github.com/artificial-intelligence-edge/lorentzian-classification)
(`ports/python`, commit `6ef4bdcf492d76f9e866f5ee9f91b217636ab70f`, 2026-11-23) operation by operation: feature
recursions, running normalisation, Lorentzian distance, the approximate neighbour scan, filters and the kernel.
`tests/fixtures/lorentzian_knn_upstream_golden.csv` holds that port's outputs on a synthetic series, produced by
`examples/lorentzian_knn/make_upstream_golden.py`. Changes: the neighbour window is rolling and causal instead of
depending on the last bar index, tick quantisation of ADX inputs is not applied, and the display, alert and
trade-statistics code is not ported. Exact differences are recorded in `plans/lorentzian-knn-temporal-factor.md`.

The Pine Script reference (`ports/pinescript/`, MPL-2.0, (c) jdehorty) was read to verify the label and scan
semantics; no Pine file was copied. Neither upstream package is a runtime dependency.

Licence of the Python port: MIT. Permission notice, as published in the project's `LICENSE.md`:

```
MIT License

Copyright (c) 2026 AI Edge

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## WaveTrend 3D

`examples/wavetrend_3d/candidate.py` and `examples/wavetrend_3d/pine_reference.py` are Python ports of the Pine Script v5
indicator [WaveTrend 3D](https://www.tradingview.com/script/clUzC70G-WaveTrend-3D/) and of the `gaussian` function of
the Pine library [KernelFunctions](https://www.tradingview.com/script/e0Ek9x99-KernelFunctions/) v2, both by jdehorty.
The sources were fetched on 2026-11-30 from TradingView (`PUB;ebb205ff839a4131b8bb2520d4bdd08f`, SHA-256
`52efa774f06eda088e6feaf77bbab8a2ce80597e8ca6fba1b5564e2a574641aa`; `PUB;29ad3e11fa7447d3bb82247b5e09288c` version 2,
SHA-256 `789b9405059a1ef3d306b18fe78b948344334559bcd56881b8f86caa31c90fce`). The ports keep the oscillator, filter,
kernel, crossover and divergence logic with the published default inputs. They drop the multi-timeframe input, mirror
mode, display offsets, colours and gradients. Exact semantics are recorded in `plans/wavetrend-3d-factor.md`. No Pine
file is vendored and neither script is a runtime dependency. The GPL-3.0 Python port `artnaz/wavetrend-3d` was not
used.

Licence: Mozilla Public License 2.0, (c) jdehorty. Both source headers read: "This source code is subject to the terms
of the Mozilla Public License 2.0 at https://mozilla.org/MPL/2.0/". MPL-2.0 is file-level copyleft: the two ported files
carry the MPL-2.0 notice and remain under MPL-2.0; other repository files are not affected. The licence text is at
https://mozilla.org/MPL/2.0/.
