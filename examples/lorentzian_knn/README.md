# Lorentzian KNN factor candidate

A causal pandas/NumPy port of the Lorentzian Classification indicator, written
as one `ohlcv-factor-lab` candidate file. Plan, findings and numbers:
[[plans/lorentzian-knn-temporal-factor]]. Attribution:
[[THIRD_PARTY_NOTICES]].

| File | Role |
| --- | --- |
| `candidate.py` | Copy to a Factor Lab Project's `factors/candidate.py`; pick a research variant with `VARIANT`. |
| `make_upstream_golden.py` | Regenerates `tests/fixtures/lorentzian_knn_upstream_golden.csv` from an upstream checkout. |
| `experiments.py` | Method experiments: kernel leakage, exact versus upstream scan, label-shift canary, runtime, cost proxy. |

The candidate is self-contained because a Factor Lab Study hashes exactly
`factors/candidate.py` as its editable source; a helper module next to it
would not be part of Run identity.

Tests: `uv run python -m unittest tests.test_lorentzian_knn -v`.
