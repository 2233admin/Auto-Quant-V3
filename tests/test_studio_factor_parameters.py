"""Parameter support must not change daily request text or break a damaged Project."""

import unittest
from unittest import mock

from autoquant import studio_factor_parameters as parameters
from autoquant.workspace import AutoQuantValidationError


class StudioFactorParameterTests(unittest.TestCase):
    def test_daily_packages_keep_their_frozen_horizon_wording(self):
        # The request text is hashed into the intake and Study identity.
        for version in (1, 4):
            with self.subTest(version=version):
                package = {"schemaVersion": version, "frequency": "1d"}
                self.assertEqual(parameters.horizon_bars(package), "daily")

    def test_timestamped_packages_name_their_base_interval(self):
        for version, interval in ((2, "1h"), (3, "15m"), (5, "1h"), (6, "5m")):
            with self.subTest(version=version):
                package = {
                    "schemaVersion": version,
                    "frequency": "ignored",
                    "baseInterval": interval,
                }
                self.assertEqual(parameters.horizon_bars(package), interval)

    def test_a_project_whose_intake_no_longer_verifies_has_no_support(self):
        with mock.patch.object(
            parameters,
            "load_project_intake",
            side_effect=AutoQuantValidationError([]),
        ):
            self.assertIsNone(parameters.bound_parameter_support(object()))


if __name__ == "__main__":
    unittest.main()
