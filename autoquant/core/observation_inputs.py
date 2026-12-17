"""Record cross-Project dependencies while building a cached Studio read model.

An ordinary Core read has no recorder. Nested observations contribute their
receipts even on hits, so an enclosing HTTP response cannot hide a change.
"""

from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field


@dataclass
class ObservationInputs:
    run_owners: set = field(default_factory=set)
    valid_until: float = float("inf")

    def include(self, other):
        self.run_owners.update(other.run_owners)
        self.valid_until = min(self.valid_until, other.valid_until)


_inputs = ContextVar("studio_observation_inputs", default=None)


@contextmanager
def collect_inputs():
    inputs = ObservationInputs()
    token = _inputs.set(inputs)
    try:
        yield inputs
    finally:
        _inputs.reset(token)


def include_inputs(inputs):
    parent = _inputs.get()
    if parent is not None:
        parent.include(inputs)


def observe_runs(project):
    inputs = _inputs.get()
    if inputs is not None:
        inputs.run_owners.add(project.root_dir)


def observe_budget_window(counted, window):
    inputs = _inputs.get()
    if inputs is not None and counted:
        # The oldest currently counted trial is the next one to age out.
        inputs.valid_until = min(
            inputs.valid_until, (min(counted) + window).timestamp()
        )
