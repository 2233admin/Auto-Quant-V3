"""Alias kept for locked Judges and Skills: the module lives in `autoquant.portfolio.allocation_policies`."""

import sys

import autoquant.portfolio.allocation_policies as _module

sys.modules[__name__] = _module
