"""Alias kept for locked Judges and Skills: the module lives in `autoquant.factor.factor_runtime`."""

import sys

import autoquant.factor.factor_runtime as _module

sys.modules[__name__] = _module
