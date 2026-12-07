"""Serialized (not tolerance-based) parity against the pre-optimization code."""

import json
import unittest

import numpy as np
import pandas as pd

from autoquant import factor_tearsheet as tear
from tests import factor_tearsheet_oracle as oracle
from tests.bench_factor_tearsheet import seeded


class ExactTearSheetTests(unittest.TestCase):
    def test_group_path_order_and_state(self):
        # Unequal sizes and rotating names expose set-order-sensitive sums.
        # A missing/refused bar resets turnover/weights but not growth.
        f, c = seeded(89, 37)
        f = f.round(1)
        y = c.pct_change(fill_method=None)
        f.iloc[18] = 0
        y.iloc[9] = -1.5
        for count in (3, 5, 10):
            for target in (y, y.iloc[::-1, ::-1], y.iloc[:, 2:]):
                args = (f, target, count, {"baseCostBps": 4.75})
                self.assertEqual(json.dumps(tear.group_path(*args)), json.dumps(oracle.group_path(*args)))
