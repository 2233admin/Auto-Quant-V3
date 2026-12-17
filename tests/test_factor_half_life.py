import json
import math
import unittest

import numpy as np

from autoquant import factor_half_life as hl

DELAYS = 11  # delays 0..10


def matrix(curve, *, bars=400, noise=0.02, seed=3):
    rng = np.random.default_rng(seed)
    common = rng.normal(0, noise, size=(bars, 1))
    values = np.array([[curve(d) for d in range(DELAYS)]] * bars)
    return values + common + rng.normal(0, noise / 2, size=(bars, DELAYS))


def run(m, primary=1):
    means = [float(np.nanmean(m[:, d])) for d in range(m.shape[1])]
    record = hl.estimate(m, means, primary)
    # Round-trip as the artifact does, then verify like the reader.
    record = json.loads(json.dumps(record, allow_nan=False))
    hl.verify(record, means, primary)
    return record


class DelayHalfLifeTests(unittest.TestCase):
    def test_recovers_known_half_life_with_interval(self):
        tau = 4.0
        record = run(matrix(lambda d: 0.08 * math.exp(-d / tau), noise=0.004))
        self.assertEqual(record["shape"], "decaying")
        self.assertEqual(record["status"], "estimated")
        self.assertAlmostEqual(record["halfLifeBars"], tau * math.log(2), delta=0.4)
        self.assertLessEqual(record["lowerBars"], record["halfLifeBars"])
        self.assertGreaterEqual(record["upperBars"], record["halfLifeBars"])
        self.assertGreater(record["fit"]["r2"], 0.9)
        # exp(-d/4) >= 1/2 for d <= 2.77
        self.assertEqual(record["halfIcDelayBars"], 2)

    def test_persistent_signal_has_no_half_life(self):
        record = run(matrix(lambda d: 0.05 + 0.0005 * d, noise=0.004))
        self.assertEqual(record["shape"], "persistent")
        self.assertIsNone(record["halfLifeBars"])
        self.assertEqual(record["halfIcDelayBars"], DELAYS - 1)

    def test_sign_reversal_and_noise(self):
        reversal = run(matrix(lambda d: 0.04 - 0.008 * d, noise=0.005))
        self.assertEqual(reversal["shape"], "sign-reversal")
        self.assertIsNone(reversal["halfLifeBars"])
        self.assertIsNone(reversal["halfIcDelayBars"])
        noise = run(matrix(lambda d: 0.0, noise=0.05))
        self.assertEqual(noise["shape"], "noise")
        self.assertIsNone(noise["halfIcDelayBars"])

    def test_short_sample(self):
        record = run(matrix(lambda d: 0.05, bars=40))
        self.assertEqual(record["status"], "short-sample")
        self.assertEqual(record["bootstrapSamples"], 0)

    def test_deterministic_with_missing_cells_and_block_length(self):
        m = matrix(lambda d: 0.06 * math.exp(-d / 5.0))
        m[::9, 7] = np.nan
        first, second = run(m, primary=5), run(m, primary=5)
        self.assertEqual(first, second)
        self.assertEqual(first["blockBars"], 5)

    def test_verify_rejects_tampering(self):
        m = matrix(lambda d: 0.08 * math.exp(-d / 4.0), noise=0.004)
        means = [float(np.nanmean(m[:, d])) for d in range(DELAYS)]
        good = json.loads(json.dumps(hl.estimate(m, means, 1)))
        for mutate, message in (
            (lambda r: r.update(halfLifeBars=r["halfLifeBars"] + 1), "point"),
            (lambda r: r.update(shape="persistent"), "shape"),
            (lambda r: r.update(halfIcDelayBars=9), "Half-IC"),
            (lambda r: r["fit"].update(r2=0.1), "fit"),
            (lambda r: r.update(blockBars=3), "block"),
            (lambda r: r["intervals"][0].update(lower=1.0, upper=0.0), "interval"),
        ):
            record = json.loads(json.dumps(good))
            mutate(record)
            with self.subTest(message=message):
                with self.assertRaisesRegex(ValueError, message):
                    hl.verify(record, means, 1)


if __name__ == "__main__":
    unittest.main()
