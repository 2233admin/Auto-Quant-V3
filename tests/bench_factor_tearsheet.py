"""Reproduce whole-call timings/digests: python -m tests.bench_factor_tearsheet.

Use --real PATH for a *trusted* captured judge pickle (factors, closes),
--compare to interleave the retained pandas oracle with the optimized call,
and --profile for a separate cProfile pass. Fix PYTHONHASHSEED to compare
printed digests across processes; parity is always checked in-process.
"""

import argparse
import cProfile
import hashlib
import json
import pstats
from time import perf_counter

import numpy as np
import pandas as pd

from autoquant.factor.factor_tearsheet import compute_tearsheet
from tests import factor_tearsheet_oracle as oracle


def seeded(rows=32482, width=30):
    rng = np.random.default_rng(817)
    index = pd.date_range("2020-01-01", periods=rows, freq="h", tz="UTC")
    assets = [f"A{i}" for i in range(width)]
    f = rng.normal(size=(rows, width))
    c = 100 * np.exp(np.cumsum(rng.normal(0, 0.002, f.shape), axis=0))
    f[::23, :5] = 0.5
    f[::97, 1:12] = np.nan
    c[::71, :3] = np.nan
    f[1::131] = 1
    return (pd.DataFrame(x, index=index, columns=assets) for x in (f, c))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--real")
    parser.add_argument("--rows", type=int, default=32482)
    parser.add_argument("--repeat", type=int, default=1)
    parser.add_argument("--compare", action="store_true")
    parser.add_argument("--oracle-only", action="store_true")
    parser.add_argument("--profile", action="store_true")
    opts = parser.parse_args()
    if opts.real:
        data = pd.read_pickle(opts.real)
        f, c = (data[k].iloc[: opts.rows] for k in ("factors", "closes"))
        del data
    else:
        f, c = seeded(opts.rows)
    args = (
        {"judge": {"quantiles": 5}},
        f,
        c,
        {"primaryForwardBars": 4, "diagnosticForwardBars": [1, 4, 12, 24, 48]},
        "forward-return",
        "cross-sectional",
    )
    funcs = [compute_tearsheet]
    if opts.compare or opts.oracle_only:
        funcs.insert(0, oracle.compute_tearsheet)
    if opts.oracle_only:
        funcs.pop()
    expect = None
    for _ in range(opts.repeat):
        for func in funcs:
            profiler = cProfile.Profile() if opts.profile else None
            if profiler:
                profiler.enable()
            t = perf_counter()
            result = func(*args)
            elapsed = perf_counter() - t
            if profiler:
                profiler.disable()
                pstats.Stats(profiler).strip_dirs().sort_stats("cumtime").print_stats(
                    30
                )
            assert result["status"] == "available"
            paths = [len(d["path"]) for d in result["splits"].values()]
            assert all(paths)
            digest = hashlib.sha256(
                json.dumps(result, allow_nan=False).encode()
            ).hexdigest()
            print(
                func.__module__, f.shape, paths, round(elapsed, 3), digest, flush=True
            )
            assert expect is None or digest == expect, "artifact differs"
            expect = digest
            del result


if __name__ == "__main__":
    main()
