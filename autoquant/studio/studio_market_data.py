"""Studio's two market-data read contracts: recorded observation and explicit byte checks."""

from datetime import datetime, timezone

from autoquant.data.intake import load_project_intake, load_study_dataset_snapshot
from autoquant.data.recorded_datasets import recorded_run_hashes
from autoquant.core.runs import run_read_memo
from autoquant.core.studies import list_studies, load_study
from autoquant.core.workspace import AutoQuantValidationError, ValidationIssue


def recorded_market_data():
    return {"verification": "recorded-manifest"}


@run_read_memo()
def project_data_check(project):
    """Read the selected Project's materialized bytes outside the snapshot context."""
    diagnostics = []
    checked = False
    try:
        intake = load_project_intake(project)
        checked = intake is not None
        for summary in list_studies(project):
            if intake and summary.id == intake["study"]["id"]:
                continue
            study = load_study(project, summary.id)
            snapshot = load_study_dataset_snapshot(project, study)
            if snapshot is not None:
                checked = True
            elif study.dataset_hashes:
                hashes = study.dataset_hashes
                reference = recorded_run_hashes(
                    project, study.definition.dataset, hashes, {}
                )
                if reference is None:
                    diagnostics.append(
                        ValidationIssue(
                            summary.path,
                            "studio.data-check-unavailable",
                            "No unambiguous recorded dataset to verify",
                        )
                    )
                else:
                    checked = True
                    diagnostics.extend(
                        ValidationIssue(
                            name,
                            "study.dataset-file-hash",
                            "File differs from recorded Run evidence",
                        )
                        for name in hashes
                        if hashes[name] != reference[name]
                    )
        if not checked and not diagnostics:
            diagnostics.append(
                ValidationIssue(
                    project.manifest.id,
                    "studio.data-check-unavailable",
                    "No materialized dataset snapshot to verify",
                )
            )
    except AutoQuantValidationError as error:
        diagnostics.extend(error.issues)
    except OSError as error:
        diagnostics.append(
            ValidationIssue(
                str(error.filename or project.root_dir),
                "studio.data-check-unavailable",
                str(error),
            )
        )
    return {
        "projectId": project.manifest.id,
        "verification": "bytes",
        "valid": not diagnostics,
        "checkedAt": datetime.now(timezone.utc).isoformat(),
        "diagnostics": [issue.to_dict() for issue in diagnostics],
    }
