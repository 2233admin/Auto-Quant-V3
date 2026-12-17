"""Creation-time Factor capabilities; these describe inputs, never Run evidence."""

from autoquant.data.intake import OBSERVED_SCHEMA_VERSIONS, load_project_intake
from autoquant.core.prediction_modes import MIN_CROSS_SECTIONAL_ASSETS
from autoquant.data.recorded_datasets import recorded_dataset_reads
from autoquant.core.studies import QUANTILE_CHOICES
from autoquant.studio.studio_actions import _validation
from autoquant.core.workspace import AutoQuantValidationError


def base_interval(package):
    return package.get("baseInterval") or package["frequency"]


def horizon_bars(package):
    """Bar wording of a request horizon. Daily packages keep their frozen text."""
    return "daily" if package["schemaVersion"] in (1, 4) else base_interval(package)


def validate_horizon(horizon):
    if type(horizon) is not int or not 1 <= horizon <= 60:
        raise _validation(
            "params/horizon",
            "horizon.policy",
            "Choose a forward horizon from 1 to 60 bars",
        )


def parameter_support(package, request=None):
    """Static eligibility. Core checks the supplied values and split capacity."""
    version = package["schemaVersion"]
    daily = version in (1, 4)
    count = len(package["assets"])
    policy = (request or {}).get("factorPolicy") or {}
    if policy.get("claim") == "decision-signal":
        count = len(policy["predictionAssets"])
    temporal = version in OBSERVED_SCHEMA_VERSIONS or count < MIN_CROSS_SECTIONAL_ASSETS
    section = None
    if not daily:
        section = "study.cross-section-daily"
    elif len(package["assets"]) > 256:
        section = "study.cross-section-universe"
    elif temporal:
        section = "intake.cross-section-mode"
    reasons = {
        "windowSupported": None,
        "crossSectionSupported": section,
        "horizonSupported": None,
        "groupsSupported": "study.quantile-population"
        if temporal and not daily
        else None,
    }
    support = {
        key: {"supported": reason is None, "reason": reason}
        for key, reason in reasons.items()
    }
    if not temporal:
        choices = [groups for groups in QUANTILE_CHOICES if groups <= count]
    elif daily:
        # Strict intake still wants one dataset asset per group, and never 20 here.
        choices = [
            groups
            for groups in QUANTILE_CHOICES
            if groups != 20 and groups <= len(package["assets"])
        ]
    else:
        choices = []
    groups_support = support["groupsSupported"]
    groups_support["choices"] = choices
    if not choices and groups_support["supported"]:
        groups_support.update(supported=False, reason="study.quantile-population")
    return support


@recorded_dataset_reads()
def bound_parameter_support(project):
    try:
        bound = load_project_intake(project)
    except AutoQuantValidationError:
        # A Project whose intake no longer verifies stays readable.
        return None
    if not bound or bound["manifest"]["template"] != "ohlcv-factor-lab":
        return None
    return parameter_support(bound["dataset"], bound["request"])
