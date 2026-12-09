"""Alias kept for locked Judges and Skills: the module lives in `autoquant.core.workspace`."""

import sys

import autoquant.core.workspace as _module

sys.modules[__name__] = _module
