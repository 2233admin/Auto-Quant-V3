"""Small, Run-bound library projections; no browser diagnostic fan-out."""

from __future__ import annotations

import ast
import json
import math
import re
from pathlib import Path

from .runs import load_run
from .run_history import audit_visible
from .research_verdict import factor_development_verdict
from .selection import build_research_family, build_selection_adjustment
from .studio_actions import _is_link, confine_workspace_path
from .studio_factor_references import factor_references
from .studio_frontier import portfolio_noise_frontier
from .workspace import AutoQuantValidationError


def _counted_tuning(snapshot, portfolio_ids, evidence):
    """A counted tuning task: a Session on a Portfolio Study with at least one candidate Experiment beyond its baseline,
    or more than one unique source trial in the research family.

    Starting a Session only runs and records the baseline, and the pre-declared parameter neighbourhood every Portfolio
    Run publishes is robustness context, so neither alone makes a Strategy Tuned (issue #21).
    """
    for entry in snapshot.get("sessions") or []:
        study = (entry.get("session") or {}).get("studyId") or entry.get("studyId")
        if study not in portfolio_ids:
            continue
        trials = (entry.get("selectionIntegrity") or {}).get("candidateTrials")
        if (isinstance(trials, int) and trials > 0) or entry.get("experiments"):
            return True
    trials = ((evidence or {}).get("researchFamily") or {}).get("uniqueSourceTrials")
    return isinstance(trials, int) and trials > 1


def _read(project, relative):
    try:
        path = confine_workspace_path(project.root_dir, relative, "library source")
        if any(
            _is_link(p) for p in [path, *path.parents] if p != project.root_dir.parent
        ):
            return ""
        return (
            path.read_text(encoding="utf-8")
            if path.is_file() and path.stat().st_size <= 512_000
            else ""
        )
    except (OSError, ValueError, AutoQuantValidationError):
        return ""


def _points(points, field, visible):
    # Gate before sampling: hidden test points cannot affect even the sample positions.
    allowed = [
        {"split": p.get("split"), "value": p[field]}
        for p in points
        if (
            p.get("split") in ("train", "validation")
            or (visible and p.get("split") == "test")
        )
        and isinstance(p.get(field), (int, float))
        and math.isfinite(p[field])
    ]
    if len(allowed) <= 64:
        return allowed
    return [allowed[round(i * (len(allowed) - 1) / 63)] for i in range(64)]


def _text(value):
    return value if isinstance(value, str) and value.strip() else None


def _run_dataset(run, intake):
    """Dataset id, version and bar frequency of one loaded Run, each as published or null.

    Id and version come from the Run's own dataset block. The frequency is the base interval a multi-interval Run
    records, otherwise the `frequency` of the dataset snapshot the Run bound. That snapshot is read from the Project
    intake the Studio snapshot already verified, and only when its hash equals the Run's frozen hash of its single
    bound snapshot, so no file is read here and nothing is derived from names.
    """
    dataset = run.result.get("dataset") if isinstance(run.result, dict) else None
    if not isinstance(dataset, dict):
        return None
    surface = dataset.get("intervalSurface")
    frequency = (
        _text(surface.get("baseInterval")) if isinstance(surface, dict) else None
    )
    hashes = dataset.get("sourceHashes")
    bound = (
        [
            digest
            for key, digest in hashes.items()
            if isinstance(key, str)
            and (key == "ohlcv/snapshot.json" or key.endswith("/ohlcv/snapshot.json"))
        ]
        if isinstance(hashes, dict)
        else []
    )
    intake = intake if isinstance(intake, dict) else {}
    manifest, published = intake.get("manifest"), intake.get("dataset")
    if (
        frequency is None
        and len(bound) == 1
        and isinstance(manifest, dict)
        and isinstance(published, dict)
        and manifest.get("datasetSnapshotHash") == bound[0]
    ):
        frequency = _text(published.get("frequency"))
    return {
        "id": _text(dataset.get("id")),
        "version": _text(dataset.get("version")),
        "frequency": frequency,
    }


def _validation_spread(explorer):
    """The validation long-short spread the factor explorer computed, per bar: mean, Sharpe and observation count.

    Null when the Run has no cross-sectional spread (temporal or relative-value Runs, payloads without the block).
    """
    summary = explorer.get("spreadSummary")
    if not isinstance(summary, dict) or summary.get("status") != "available":
        return None
    split = next(
        (
            s
            for s in summary.get("splits") or []
            if isinstance(s, dict) and s.get("split") == "validation"
        ),
        None,
    )
    if split is None:
        return None
    return {
        "meanPerBar": split.get("meanPerBar"),
        "sharpePerBar": split.get("sharpePerBar"),
        "observations": split.get("observations"),
    }


def library_projection(project, snapshot, workspace_root):
    from .studio_strategy import lineage_summary, observed_strategy_route

    studies = snapshot["studies"]
    factor_ids = {
        s["id"] for s in studies if s.get("primaryMetric") == "validation_mean_ic"
    }
    portfolio_ids = {
        s["id"] for s in studies if s.get("primaryMetric") == "validation_net_sharpe"
    }
    result = {"factor": None, "strategy": None}
    references = factor_references(project, snapshot["runs"])
    if references is not None:
        result["factorReferences"] = references
    if factor_ids:
        runs = sorted(
            (r for r in snapshot["runs"] if r["studyId"] in factor_ids),
            key=lambda r: (r["startedAt"], r["id"]),
            reverse=True,
        )
        latest = runs[0] if runs else None
        explorer = snapshot.get("factorExplorer") or {}
        exact = latest and explorer.get("run", {}).get("id") == latest["id"]
        evidence = None
        run = None
        if latest:
            try:
                run = load_run(project, latest["id"])
                family = build_research_family(project, run)
                evidence = {
                    "runId": latest["id"],
                    "researchFamily": family.projection,
                    "selectionAdjustment": build_selection_adjustment(run, family),
                }
            except (OSError, AutoQuantValidationError):
                # The snapshot already reports invalid evidence; never break the whole library or invent an adjustment.
                exact = False
        qualification = explorer.get("factorQualification") or {}
        claim = qualification.get("claim") or {}
        # One Core rule for Studio and handoff.json (autoquant/research_verdict.py).
        verdict = factor_development_verdict(
            tested=bool(latest),
            exact=bool(exact),
            run_status=latest["status"] if latest else None,
            qualification=qualification,
            adjustment=(evidence or {}).get("selectionAdjustment"),
        )["word"]
        # Failed preflights have no Run. Preserve their operational failure state.
        audit = Path(workspace_root) / ".autoquant" / "studio-actions.jsonl"
        if (
            not latest
            and audit.is_file()
            and not _is_link(audit)
            and not _is_link(audit.parent)
        ):
            started = set()
            for line in audit.read_text(encoding="utf-8").splitlines():
                try:
                    entry = json.loads(line)
                except ValueError:
                    continue
                if (
                    entry.get("project") == project.manifest.id
                    and entry.get("actionId") == "session.start"
                    and entry.get("event") == "started"
                ):
                    started.add(entry.get("jobId"))
                if (
                    entry.get("jobId") in started
                    and entry.get("event") == "finished"
                    and entry.get("status") != "succeeded"
                ):
                    verdict = "Could not be tested"
        try:
            request = json.loads(_read(project, "request.json") or "null")
        except ValueError:
            request = None
        source = _read(project, "factors/candidate.py")
        expression = ""
        adapter = re.fullmatch(
            r'import pandas as pd\n\ndef compute_factor\(panel: pd.DataFrame\) -> pd.Series:\n    return \((.+)\).rename\("idea_factor"\)\n?',
            source,
            re.DOTALL,
        )
        if adapter:
            expression = adapter[1]
        try:
            tree = ast.parse(source)
            for node in ast.walk(tree):
                if isinstance(node, ast.Assign) and any(
                    isinstance(t, ast.Name) and t.id == "result" for t in node.targets
                ):
                    expression = ast.get_source_segment(source, node.value) or ""
        except SyntaxError:
            pass
        protocol = explorer.get("protocol") or {}
        summary = explorer.get("summary") or {}
        visible = audit_visible(protocol, summary)
        result["factor"] = {
            "studyId": latest["studyId"] if latest else sorted(factor_ids)[0],
            "verdict": verdict,
            "evidence": evidence,
            "question": request.get("question")
            if request
            else project.manifest.description,
            "request": request,
            "bound": request is not None,
            "expression": expression,
            "validation": summary.get("validation") if exact else None,
            "redundancy": explorer.get("redundancy") if exact else None,
            "trials": evidence["researchFamily"]["totalExecutions"]
            if evidence
            else len(runs),
            "updatedAt": latest["startedAt"] if latest else None,
            "protocol": {"testRole": protocol.get("testRole")},
            "testAudit": visible,
            "points": _points(
                ((explorer.get("quantilePath") or {}).get("cumulative") or {}).get(
                    "points", []
                ),
                "spread",
                visible,
            )
            if exact and verdict in ("Supported", "Inconclusive")
            else [],
            # Read from the Run, Project intake and factor explorer this projection already holds; nothing new is parsed.
            "dataset": _run_dataset(run, snapshot.get("intake"))
            if run is not None
            else None,
            "validationSpread": _validation_spread(explorer) if exact else None,
        }
        result["factor"]["buildStrategy"] = observed_strategy_route(
            project,
            snapshot.get("researchProgramStatus"),
            workspace_root,
            outcome=claim.get("outcome"),
        )
    explorer = snapshot.get("portfolioExplorer") or {}
    if portfolio_ids or explorer:
        runs = sorted(
            (r for r in snapshot["runs"] if r["studyId"] in portfolio_ids),
            key=lambda r: (r["startedAt"], r["id"]),
            reverse=True,
        )
        latest = next(
            (r for r in runs if explorer.get("run", {}).get("id") == r["id"]), None
        )
        exact = latest and latest["status"] == "succeeded"
        validation = (explorer.get("strategyViability") or {}).get("validation") or {}
        evidence = None
        if exact:
            try:
                run = load_run(project, latest["id"])
                family = build_research_family(project, run)
                adjustment = build_selection_adjustment(run, family)
                evidence = {
                    "runId": latest["id"],
                    "researchFamily": family.projection,
                    "selectionAdjustment": adjustment,
                    "noiseFrontier": portfolio_noise_frontier(
                        adjustment, family.projection
                    ),
                }
            except (OSError, AutoQuantValidationError):
                pass
        state = "Defined"
        if exact and validation.get("net"):
            state = (
                "Tuned"
                if _counted_tuning(snapshot, portfolio_ids, evidence)
                else "Backtested"
            )
        result["strategy"] = {
            "state": state,
            "evidence": evidence,
            "net": validation.get("net") if exact else None,
            "updatedAt": latest["startedAt"] if latest else None,
            # Validation metrics and development path only; no test audit is inferred from Portfolio presence.
            "points": _points(
                (explorer.get("path") or {}).get("points", []), "netGrowth", False
            )
            if exact
            else [],
            "studyId": sorted(portfolio_ids)[0] if portfolio_ids else None,
        }
        result["strategy"]["lineage"] = lineage_summary(project, snapshot)
    return result
