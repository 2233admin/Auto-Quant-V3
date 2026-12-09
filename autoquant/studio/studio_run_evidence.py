"""Distinguish absent historical figures from failures reading declared Run evidence."""

from autoquant.core.workspace import AutoQuantValidationError


def declares_explorer(run, lane):
    if lane == "factor":
        from autoquant.factor.factor_explorer import EXPECTED_ARTIFACT_KINDS as kinds
    else:
        from autoquant.portfolio.portfolio_explorer import (
            EXPECTED_ARTIFACT_KINDS as kinds,
        )
    return any(a["kind"] in kinds for a in run.result["artifacts"])


def evidence_diagnostics(run_id, error):
    if isinstance(error, AutoQuantValidationError):
        return [
            {
                "code": "studio.run-evidence-invalid",
                "path": issue.path,
                "cause": issue.code,
                "message": issue.message,
            }
            for issue in error.issues
        ]
    invalid = isinstance(error, (ValueError, OverflowError, KeyError, TypeError))
    return [
        {
            "code": "studio.run-evidence-invalid"
            if invalid
            else "studio.run-evidence-unavailable",
            "path": run_id,
            "cause": type(error).__name__,
            "message": "Cannot read the Run's declared evidence",
        }
    ]


def row_diagnostic(issue):
    return {k: issue[k] for k in ("code", "path", "cause")}
