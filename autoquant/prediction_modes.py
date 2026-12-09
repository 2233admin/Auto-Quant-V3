"""Alias kept for locked Judges and Skills: the module lives in `autoquant.core.prediction_modes`."""

import sys

import autoquant.core.prediction_modes as _module

sys.modules[__name__] = _module
