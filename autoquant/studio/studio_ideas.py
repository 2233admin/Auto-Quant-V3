"""Small Studio bridges for the first Factor idea; never a research evaluator."""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import sys
import tempfile
from shlex import join

from autoquant.studio.studio_actions import (
    ActionError,
    CANDIDATE_RELATIVE,
    CROSS_SECTION_FIELDS,
    _is_link,
    _params_object,
    _sha256,
    _validation,
    confine_workspace_path,
    validate_save_params,
)
import autoquant.data.intake as intake
from autoquant.studio.studio_factor_parameters import (
    base_interval,
    horizon_bars,
    bound_parameter_support,
    parameter_support,
    validate_horizon,
)
from autoquant.data.cross_section_contract import preview_counts
from autoquant.core.horizons import normalize_horizon_policy, validate_horizon_capacity
from autoquant.core.prediction_modes import PredictionModeError, build_factor_population
from autoquant.core.runs import list_runs, run_read_memo
from autoquant.core.sessions import list_sessions
from autoquant.core.studies import PERIODS_PER_YEAR_MESSAGE
from autoquant.core.workspace import AutoQuantValidationError, load_workspace

CREATE_ID = "project.create"
INTAKE_ID = "project.intake"
INITIAL = "initial"
TEMPLATES = ("blank", "ohlcv-factor-lab")
ANALYSIS_PARAMS = {"quantiles", "periodsPerYear", "window", "crossSection"}
TABLE_DIRECTORY = "staging/cross-section-tables"
POLICY = "factor-idea-development-v1"
WORDING = {
    "supportedWhen": "Core publishes decision-signal-positive for forward-return and the exact Run's trial-family adjustment passes; development evidence only.",
    "refutedWhen": "Unavailable: the current Core protocol does not refute arbitrary hypothesis text.",
    "inconclusiveWhen": "An applicable completed diagnosis does not establish the declared ranking claim, or its trial-family adjustment is absent or does not pass.",
    "couldNotTestWhen": "Execution, preflight or the applicable Factor protocol is unavailable; no scientific conclusion.",
}


def text_param(value, label, minimum=1, maximum=500):
    if (
        not isinstance(value, str)
        or not minimum <= len(value) <= maximum
        or value != value.strip()
        or value.startswith("-")
        or re.search(r"[\x00-\x1f\x7f]", value)
    ):
        raise ActionError(
            422,
            "validation.failed",
            f"{label}: expected {minimum} to {maximum} plain characters",
        )
    return value


def safe_path(service, relative):
    """Confinement plus no links, including links which stay inside the root."""
    path = confine_workspace_path(service.root, relative, "idea path")
    original = Path(relative)
    original = original if original.is_absolute() else service.root / original
    if ".." in original.parts:
        raise ActionError(422, "studio.path", "Parent traversal is not permitted")
    current = original
    while current != service.root:
        if _is_link(current):
            raise ActionError(
                422, "studio.path", "Symlinks and junctions are not permitted"
            )
        if current.parent == current:
            raise ActionError(422, "studio.path", "Path must be inside the Workspace")
        current = current.parent
    return path


def package_files(service, path, data):
    """Yield only the confined, declared files that contribute to package_info."""
    for asset in data["assets"]:
        raw = Path(asset["path"])
        if raw.is_absolute() or ".." in raw.parts:
            raise ValueError("asset paths must stay inside the package directory")
        file = safe_path(service, str(path.parent / raw))
        if not file.is_relative_to(path.parent) or not file.is_file():
            raise ValueError("missing or escaped asset file")
        yield asset, file


def package_info(service, relative):
    path = safe_path(service, relative)
    staging = safe_path(service, "staging")
    if (
        not path.is_relative_to(staging)
        or not path.is_file()
        or path.stat().st_size > 1_000_000
    ):
        raise ActionError(
            422, "studio.dataset", "Select a dataset manifest under Workspace staging"
        )
    try:
        manifest_bytes = path.read_bytes()
        data = json.loads(manifest_bytes.decode("utf-8"))
        if (
            not isinstance(data, dict)
            or data.get("kind") != "autoquant-ohlcv-dataset-package"
        ):
            raise ValueError("not a dataset package")
        digest = hashlib.sha256(manifest_bytes)
        for asset, file in package_files(service, path, data):
            digest.update(asset["path"].encode())
            with file.open("rb") as handle:
                for block in iter(lambda: handle.read(1024 * 1024), b""):
                    digest.update(block)
        return intake._validate_package_manifest(data, path), digest.hexdigest()
    except AutoQuantValidationError as error:
        raise ActionError(
            422, "validation.failed", error.issues[0].message, error.issues
        ) from error
    except (ValueError, KeyError, TypeError, OSError) as error:
        raise ActionError(422, "studio.dataset", str(error)) from error


def staged_manifests(service):
    """Discover package candidates, without hashing unrelated market-data files."""
    staging = safe_path(service, "staging")
    for directory, dirs, files in os.walk(staging, followlinks=False):
        # Prune Windows junctions as well as symlinks.
        dirs[:] = [d for d in dirs if not _is_link(Path(directory) / d)]
        for name in files:
            if not name.endswith(".json"):
                continue
            file = Path(directory) / name
            try:
                if (
                    _is_link(file)
                    or not file.is_file()
                    or file.stat().st_size > 1_000_000
                ):
                    continue
                raw = json.loads(file.read_text(encoding="utf-8"))
            except (ValueError, OSError):
                continue
            if isinstance(raw, dict) and raw.get("kind") == intake.DATASET_PACKAGE_KIND:
                yield file.relative_to(service.root).as_posix(), raw


def datasets(service):
    staging = safe_path(service, "staging")
    items, rejected = [], []
    for relative, _ in staged_manifests(service):
        try:
            data, digest = package_info(service, relative)
            venues = {a.get("venue") for a in data["assets"]}
            items.append(
                {
                    "path": relative,
                    "sha256": digest,
                    "id": data["id"],
                    "assets": [a["symbol"] for a in data["assets"]],
                    "assetClass": data.get("assetClass"),
                    "venue": next(iter(venues)) if len(venues) == 1 else None,
                    "market": data.get("market"),
                    "provider": ", ".join(
                        s["provider"]["name"] for s in data["sources"]
                    )
                    if "sources" in data
                    else data["provider"]["name"],
                    "adjustment": data["priceAdjustment"],
                    "frequency": base_interval(data),
                    "schemaVersion": data["schemaVersion"],
                    "parameterSupport": parameter_support(data),
                }
            )
        except ActionError as error:
            rejected.append({"path": str(Path(relative)), "reason": error.message})
        except (ValueError, KeyError, TypeError, OSError):
            continue
    return {
        "datasets": items,
        "unavailable": rejected,
        "templates": list(TEMPLATES),
        "stagingCommand": f'New-Item -ItemType Directory -Force "{staging}"; Copy-Item -Recurse "<complete-package-directory>" "{staging}"',
        "stagingNote": "Copy a complete dataset package directory, including its manifest and referenced CSV files. No data is downloaded or invented by Studio.",
    }


def request_for(project, package, horizon, assets):
    hypothesis = project.manifest.description
    return {
        "schemaVersion": 1,
        "kind": "autoquant-research-request",
        "title": project.manifest.name,
        "question": hypothesis,
        "decisionContext": "Test whether the authored Factor ranks forward returns on the explicitly selected population; no trading decision.",
        "assets": [
            {
                "symbol": a["symbol"],
                "assetClass": a.get("assetClass", package["assetClass"]),
                "venue": a["venue"],
            }
            for a in package["assets"]
        ],
        "direction": "research-only",
        "horizon": f"{horizon} completed {horizon_bars(package)} bars",
        "horizonPolicy": {
            "primaryForwardBars": horizon,
            "diagnosticForwardBars": [5 if horizon != 5 else 20],
        },
        "factorPolicy": {
            "claim": "decision-signal",
            "knownStyle": None,
            "outcome": "forward-return",
            "predictionAssets": assets,
        },
        "hypotheses": [hypothesis],
        "constraints": [
            "Factor research only. No trading authority. No sealed-tail confirmation."
        ],
        "deliverables": ["Validation Factor evidence with counted trials"],
        "source": {
            "system": "local",
            "workspaceId": None,
            "sessionId": None,
            "artifactPath": None,
            "artifactRevision": None,
        },
    }


def _analysis_options(service, params, version):
    window = _params_object(params.get("window", {}), {"start", "end"}, "params/window")
    if version not in (1, 4):
        # The date picker sends UTC calendar days; CLI and stored requests use instants.
        day_edges = {"start": "T00:00:00Z", "end": "T23:59:59.999999999Z"}
        window = {
            key: value + day_edges[key]
            if isinstance(value, str)
            and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value)
            else value
            for key, value in window.items()
        }
    if any(value is None for value in window.values()):
        code = "intake.window-date" if version in (1, 4) else "intake.window-timestamp"
        raise _validation(
            "params/window",
            code,
            "Omit an open window endpoint instead of passing null",
        )
    bounds = intake.package_window(version, **window)
    section = _params_object(
        params.get("crossSection", {}), set(CROSS_SECTION_FIELDS), "params/crossSection"
    )
    options = {}
    argv = []
    for key in ("quantiles", "periodsPerYear"):
        if key in params:
            argv += [
                "--quantiles" if key == "quantiles" else "--periods-per-year",
                str(params[key]),
            ]
    for key, value in bounds.items():
        argv += ["--" + key, value]
    for field, schema in CROSS_SECTION_FIELDS.items():
        if field not in section:
            continue
        value = section[field]
        kind = schema["type"]
        if (
            type(value)
            is not {"string": str, "integer": int, "array": list, "boolean": bool}[kind]
        ):
            raise _validation(
                "params/crossSection/" + field, "schema.choice", "Expected " + kind
            )
        key = re.sub(r"([A-Z])", lambda m: "_" + m[1].lower(), field)
        if field == "table":
            key = "cross_section_table"
            path = safe_path(service, value)
            if (
                not path.is_relative_to(safe_path(service, TABLE_DIRECTORY))
                or path.suffix.lower() != ".json"
            ):
                raise _validation(
                    "params/crossSection/table",
                    "intake.cross-section-table",
                    "Select a staged cross-section table",
                )
            value = str(path)
        if field == "exclude" and (
            not value or not all(isinstance(item, str) for item in value)
        ):
            raise _validation(
                "params/crossSection/exclude",
                "schema.choice",
                "Expected a nonempty array of exclusion names",
            )
        if value is False:
            continue
        options[key] = value
        flag = "--" + key.replace("_", "-")
        if value is True:
            argv.append(flag)
        else:
            for item in value if field == "exclude" else [value]:
                argv += [flag, str(item)]
    if "crossSection" in params and not options:
        raise _validation(
            "params/crossSection",
            "study.cross-section-empty",
            "Select at least one cross-section rule",
        )
    return bounds, options, argv


def _staged_previews(service, window, frames, threshold, selected, selected_preview):
    directory = safe_path(service, TABLE_DIRECTORY)
    dates = intake._observation_dates(frames)
    flat = intake._one_price_dates(frames)
    tables, unavailable = [], []
    for root, dirs, files in os.walk(directory):
        dirs[:] = sorted(d for d in dirs if not _is_link(Path(root) / d))
        for filename in sorted(files):
            path = Path(root) / filename
            if path.suffix.lower() != ".json" or _is_link(path) or not path.is_file():
                continue
            relative = path.relative_to(service.root).as_posix()
            if selected and path == selected[0]:
                tables.append(
                    {
                        "path": relative,
                        **selected[1],
                        "hasListingDates": selected[2],
                        **selected_preview,
                    }
                )
                continue
            try:
                table, raw = intake._read_table(path)
                counts = preview_counts(
                    table,
                    window,
                    dates,
                    min_listed_days=threshold,
                    one_price_dates=flat,
                )
                tables.append(
                    {
                        "path": relative,
                        "hasListingDates": "listed" in table,
                        **intake._table_summary(table, raw),
                        **counts,
                    }
                )
            except AutoQuantValidationError as exc:
                unavailable.append(
                    {
                        "path": relative,
                        "issues": [issue.to_dict() for issue in exc.issues],
                    }
                )
    for table in tables:
        for universe in table["universes"].values():
            universe["matchedAssetCount"] = len(universe["matchedAssets"])
    counts = (
        selected_preview
        if selected_preview is not None
        else preview_counts(None, window, dates, one_price_dates=flat)
    )
    return {**counts, "tables": tables, "unavailable": unavailable}


def analysis_preview(
    service,
    params,
    request,
    package,
    manifest,
    project_root,
    frames=None,
    *,
    inherited_groups=False,
    prepared=None,
):
    bounds, options, argv = _analysis_options(service, params, package["schemaVersion"])
    universe = [a["symbol"] for a in package["assets"]]
    support = parameter_support(package, request)
    if (
        package["schemaVersion"] in intake.OBSERVED_SCHEMA_VERSIONS
        and len((request.get("factorPolicy") or {}).get("predictionAssets", [])) != 1
    ):
        raise _validation(
            "request/factorPolicy/predictionAssets",
            "request.observed-bar-target",
            "Observed-only packages require exactly one prediction asset",
        )
    problems = []
    if "quantiles" in params:
        problems += intake.quantile_intake_issues(
            TEMPLATES[1], params["quantiles"], request, universe
        )
        if (
            not problems
            and not inherited_groups
            # Daily packages keep accepting groups for a temporal population.
            and package["schemaVersion"] not in (1, 4)
            and not support["groupsSupported"]["supported"]
        ):
            raise _validation(
                "quantiles",
                support["groupsSupported"]["reason"],
                "Factor groups require a cross-sectional prediction population",
            )
    if "periodsPerYear" in params:
        try:
            problems += intake.periods_per_year_intake_issues(
                TEMPLATES[1], params["periodsPerYear"]
            )
        except OverflowError as exc:
            raise _validation(
                "periods_per_year", "schema.range", PERIODS_PER_YEAR_MESSAGE
            ) from exc
    if problems:
        raise ActionError(422, "validation.failed", problems[0].message, problems)
    if package["schemaVersion"] not in (1, 4):
        if options:
            raise _validation(
                "judge/cross_section",
                support["crossSectionSupported"]["reason"],
                "A declaration needs daily V1/V4 data.",
            )
        protocol = {"parameterSupport": support, "crossSectionPreview": {"tables": []}}
        if bounds:
            if prepared is None:
                with tempfile.TemporaryDirectory() as tmp:
                    path = Path(tmp) / "request.json"
                    path.write_text(json.dumps(request), encoding="utf-8")
                    prepared = intake.prepare_project_intake(
                        path,
                        manifest,
                        TEMPLATES[1],
                        **bounds,
                        quantiles=params.get("quantiles"),
                        periods_per_year=params.get("periodsPerYear"),
                    )
            protocol.update(
                effectiveWindow={"start": prepared.start, "end": prepared.end},
                requestedWindow=bounds,
            )
        return argv, protocol, ""
    if frames is None:
        frames = {
            a["symbol"]: intake._canonical_frame(
                safe_path(service, str(manifest.parent / a["path"])),
                market_clock=package["market"]["clock"],
            )
            for a in package["assets"]
        }
    if bounds:
        frames = {a: intake._daily_frame_window(f, bounds) for a, f in frames.items()}
    if bounds or options:
        dates = intake._observation_dates(frames)
        if package["schemaVersion"] == 4:
            for asset in package["assets"]:
                if len(dates[asset["symbol"]]) < intake.FACTOR_MIN_ASSET_OBSERVATIONS:
                    raise _validation(
                        str(manifest.parent / asset["path"]),
                        "dataset.asset-observations",
                        f"{asset['symbol']} has fewer than {intake.FACTOR_MIN_ASSET_OBSERVATIONS} observed rows",
                    )
            timeline, availability = intake._daily_panel_availability_from_dates(
                list(dates.values())
            )
        else:
            timeline = dates[universe[0]]
            if any(days != timeline for days in dates.values()):
                raise _validation(
                    str(manifest),
                    "dataset.panel-misaligned",
                    "Every asset must share the exact daily timestamp panel",
                )
            availability = None
        minimum = intake.INTAKE_TEMPLATE_REQUIREMENTS["ohlcv-factor-lab"][1]
        if len(timeline) < minimum:
            raise _validation(
                str(manifest),
                "dataset.observations",
                f"ohlcv-factor-lab requires at least {minimum} daily rows",
            )
        if availability and availability["eligibleFactorObservations"] < minimum:
            raise _validation(
                str(manifest),
                "dataset.factor-breadth-history",
                f"Insufficient eligible timestamps; need {minimum}",
            )
        validate_horizon_capacity(
            normalize_horizon_policy(request.get("horizonPolicy")),
            len(timeline),
            "request/horizonPolicy",
        )
    nonempty = [f["timestamp"] for f in frames.values() if not f.empty]
    if not nonempty:
        raise _validation(
            "window", "dataset.observations", "Window contains no observed bars"
        )
    window = {
        "start": min(d.iat[0] for d in nonempty),
        "end": max(d.iat[-1] for d in nonempty),
    }
    declaration = raw = counts = selected = None
    if options:
        judge = project_root / "judges/ohlcv_factor.py"
        try:
            population = build_factor_population(request, universe)
        except PredictionModeError as exc:
            raise _validation(
                "request/factorPolicy", "intake.cross-section-mode", str(exc)
            ) from exc
        declaration, raw, counts = intake.bind_intake_cross_section(
            options,
            frames,
            window,
            population,
            normalize_horizon_policy(request.get("horizonPolicy"))[
                "diagnosticForwardBars"
            ],
            params.get("quantiles"),
            safe_path(service, str(judge))
            if judge.exists()
            else intake.FACTOR_JUDGE_SOURCE,
        )
    protocol = intake.creation_protocol(
        window, bounds or None, declaration, raw, counts
    )
    protocol["parameterSupport"] = support
    if raw is not None:
        selected = (
            Path(options["cross_section_table"]),
            protocol["table"],
            "listed" in json.loads(raw),
        )
    protocol["crossSectionPreview"] = _staged_previews(
        service, window, frames, options.get("min_listed_days"), selected, counts
    )
    return argv, protocol, selected[1]["sha256"] if selected else ""


def prepare(service, body):
    if service.scope != "workspace":
        raise ActionError(
            409, "studio.blocked", "Idea creation requires serving a Workspace"
        )
    action = body["actionId"]
    if action == CREATE_ID:
        params = _params_object(
            body.get("params"), {"id", "name", "description", "template"}
        )
        pid = params.get("id")
        if not isinstance(pid, str) or not re.fullmatch(
            r"[a-z0-9][a-z0-9-]{0,63}", pid
        ):
            raise ActionError(
                422,
                "validation.failed",
                "id must contain lowercase letters, digits and dashes",
            )
        name = text_param(params.get("name"), "name", maximum=120)
        description = text_param(params.get("description"), "hypothesis", minimum=8)
        template = params.get("template")
        if template not in TEMPLATES:
            raise ActionError(422, "validation.failed", "Template is not allowlisted")
        workspace = load_workspace(service.root)
        target = safe_path(service, str(workspace.projects_dir / pid))
        if target.exists():
            raise ActionError(
                409,
                "studio.project-exists",
                "This Project id already exists; choose a new id",
            )
        argv = [
            sys.executable,
            "-m",
            "autoquant",
            "project",
            "create",
            str(service.root),
            pid,
            "--name",
            name,
            "--description",
            description,
            "--template",
            template,
            "--json",
        ]
        fingerprint = str(workspace.projects_dir)
        request = None
        writes = "Creates one dedicated Project and stores the hypothesis in its description and research.md. No trial or Run."
    else:
        params = _params_object(
            body.get("params"),
            {"dataset", "horizon", "predictionAssets"} | ANALYSIS_PARAMS,
        )
        project = service._project(body.get("project"))
        pid = project.manifest.id
        if (
            list_runs(project)
            or list_sessions(project)
            or (project.root_dir / "request.json").exists()
        ):
            raise ActionError(
                409,
                "studio.blocked",
                "Data intake is only available before the first binding or Run",
            )
        package, digest = package_info(service, params.get("dataset"))
        horizon = params.get("horizon")
        assets = params.get("predictionAssets")
        validate_horizon(horizon)
        universe = [a["symbol"] for a in package["assets"]]
        if (
            not isinstance(assets, list)
            or not assets
            or any(not isinstance(a, str) or a not in universe for a in assets)
            or len(set(assets)) != len(assets)
        ):
            raise ActionError(
                422,
                "validation.failed",
                "Choose an explicit prediction population from the package",
            )
        request = request_for(project, package, horizon, assets)
        from autoquant.desk.briefs import validate_research_request

        validate_research_request(request)
        manifest = safe_path(service, params["dataset"])
        flags, protocol, table_hash = analysis_preview(
            service, params, request, package, manifest, project.root_dir
        )
        request_path = safe_path(service, f".autoquant/idea-inputs/{pid}.json")
        argv = [
            sys.executable,
            "-m",
            "autoquant",
            "project",
            "intake",
            str(service.root),
            pid,
            "--request",
            str(request_path),
            "--dataset",
            str(manifest),
            "--template",
            "ohlcv-factor-lab",
            "--name",
            project.manifest.name,
            *flags,
            "--json",
        ]
        fingerprint = (
            service._fingerprint(project)
            + digest
            + json.dumps(request, sort_keys=True)
            + table_hash
        )
        writes = "Writes the displayed request and binds a normalized Project-local snapshot through strict Core intake. No trial."
    preview = {
        "actionId": action,
        "project": pid,
        "params": params,
        "argv": argv,
        "display": join(argv),
        "commandHash": service.command_hash(action, pid, argv, fingerprint),
        "writes": writes,
        "trial": None,
        "requiresSecondConfirm": action == INTAKE_ID,
        "timeoutSeconds": 120,
        "request": request,
        **(protocol if action == INTAKE_ID else {}),
    }
    return preview


def launch(service, body):
    preview = prepare(service, body)
    if body.get("confirm") is not True:
        raise ActionError(400, "studio.confirm-required", "confirm must be true")
    if body.get("commandHash") != preview["commandHash"]:
        raise ActionError(409, "studio.stale-preview", "Inputs changed; preview again")
    if preview["requiresSecondConfirm"] and body.get("secondConfirm") is not True:
        raise ActionError(
            400,
            "studio.second-confirm-required",
            "Acknowledge binding the Project snapshot",
        )
    pid = preview["project"]
    if service.runner.active_job(pid):
        raise ActionError(409, "studio.busy", "This Project already has a running job")
    if preview["request"] is not None:
        target = safe_path(service, f".autoquant/idea-inputs/{pid}.json")
        target.parent.mkdir(parents=True, exist_ok=True)
        service._atomic_write(
            target, (json.dumps(preview["request"], indent=2) + "\n").encode()
        )
    job = service.runner.create(
        action_id=preview["actionId"],
        project=pid,
        argv=preview["argv"],
        display=preview["display"],
        command_hash=preview["commandHash"],
        timeout=120,
        cwd=str(service.root),
    )
    return {
        "jobId": job.id,
        "status": job.status,
        "commandHash": preview["commandHash"],
    }


def question(service, project):
    request = safe_path(service, str(project.root_dir / "request.json"))
    if request.is_file() and not _is_link(request):
        return json.loads(request.read_text(encoding="utf-8"))["question"]
    return project.manifest.description


def binding(service, project, trial_hypothesis=None):
    original = question(service, project)
    return {
        "hypothesis": original,
        "hypothesisSha256": _sha256(original.encode()),
        "verdictPolicy": POLICY,
        "verdictWording": WORDING,
        "trialHypothesis": trial_hypothesis,
        "trialHypothesisSha256": _sha256(trial_hypothesis.encode())
        if trial_hypothesis
        else None,
    }


def initial_path(service, project):
    if list_sessions(project):
        raise ActionError(
            409,
            "studio.blocked",
            "A Session exists; edit its worktree instead of the initial candidate",
        )
    if not safe_path(service, str(project.root_dir / "request.json")).is_file():
        raise ActionError(
            409,
            "studio.blocked",
            "Bind a staged dataset before authoring the first candidate",
        )
    runs = list_runs(project)
    if runs:
        bound = intake.load_project_intake(project)
        if (
            not bound
            or bound["manifest"]["template"] != "ohlcv-factor-lab"
            or any(
                run.status != "failed"
                or run.failure_disposition == "scientific-limit"
                or run.study_id != bound["study"]["id"]
                or run.subject_kind != "factor"
                for run in runs
            )
        ):
            raise ActionError(
                409,
                "studio.blocked",
                "Only repairable failed Runs of the bound initial Factor Study can be repaired here",
            )
    candidate = safe_path(service, str(project.root_dir / CANDIDATE_RELATIVE))
    if not candidate.is_file():
        raise ActionError(
            409, "studio.blocked", "No Factor candidate exists in this Project"
        )
    return candidate


def initial_candidate(service, project):
    path = initial_path(service, project)
    raw = path.read_bytes()
    return {
        "path": str(path.relative_to(service.root)),
        "source": raw.decode("utf-8"),
        "sha256": _sha256(raw),
        "bytes": len(raw),
        "editable": True,
        "blockedReason": None,
    }


def save_initial(service, body):
    project = service._project(body.get("project"))
    params = validate_save_params(body.get("params"))
    if body.get("confirm") is not True:
        raise ActionError(400, "studio.confirm-required", "confirm must be true")
    with service.runner.hold(project.manifest.id):
        path = initial_path(service, project)
        if _sha256(path.read_bytes()) != params["baseSha256"]:
            raise ActionError(
                409, "studio.conflict", "The candidate changed; reload before saving"
            )
        raw = params["source"].encode()
        record = {
            "project": project.manifest.id,
            "sourceSha256": _sha256(raw),
            **binding(service, project),
        }
        service.audit.append(
            {"event": "initial-candidate-save-started", **record}, fsync=True
        )
        try:
            service._atomic_write(path, raw)
        except OSError as error:
            service.audit.append(
                {"event": "initial-candidate-save-failed", **record}, fsync=True
            )
            raise ActionError(
                500,
                "studio.write-failed",
                f"Cannot save the initial candidate: {error}",
            ) from error
        service.audit.append({"event": "initial-candidate-saved", **record}, fsync=True)
    return {"sha256": _sha256(raw), "bytes": len(raw)}


@run_read_memo()
def idea_view(service, project_id):
    project = service._project(project_id)
    request_path = safe_path(service, str(project.root_dir / "request.json"))
    request = (
        json.loads(request_path.read_text(encoding="utf-8"))
        if request_path.is_file()
        else None
    )
    records = []
    finished = {}
    authored_hashes = set()
    audit_path = safe_path(service, ".autoquant/studio-actions.jsonl")
    if audit_path.is_file():
        for line in audit_path.read_text(encoding="utf-8").splitlines():
            try:
                entry = json.loads(line)
                if entry.get("event") == "finished":
                    finished[entry["jobId"]] = entry
                if (
                    entry.get("event") == "initial-candidate-saved"
                    and entry.get("project") == project_id
                ):
                    authored_hashes.add(entry["sourceSha256"])
                if (
                    entry.get("project") == project_id
                    and entry.get("hypothesisSha256")
                    and entry.get("event") == "started"
                ):
                    records.append(entry)
            except ValueError:
                continue
    from autoquant.core.runs import load_run
    from autoquant.core.selection import (
        build_research_family,
        build_selection_adjustment,
    )

    all_runs = list_runs(project)
    runs = [item for item in all_runs if item.study_id == "ohlcv-factor-quality"]
    evidence = None
    if runs:
        latest = max(runs, key=lambda r: (r.started_at, r.id))
        run = load_run(project, latest.id)
        family = build_research_family(project, run)
        evidence = {
            "runId": latest.id,
            "researchFamily": family.projection,
            "selectionAdjustment": build_selection_adjustment(run, family),
        }
    jobs = {
        j.id: j.to_dict() for j in service.runner.recent() if j.project == project_id
    }
    for record in records:
        receipt = finished.get(record["jobId"])
        if receipt and record["jobId"] not in jobs:
            jobs[record["jobId"]] = {
                "jobId": record["jobId"],
                "actionId": record["actionId"],
                "project": project_id,
                "status": receipt["status"],
                "startedAt": record["startedAt"],
                "endedAt": receipt["endedAt"],
                "createdRefs": receipt["createdRefs"],
                "result": None,
                "stderrTail": "",
                "stdoutTail": "",
                "stages": [],
            }
        if receipt:
            record["runId"] = receipt["createdRefs"].get("runId")
    candidate_path = safe_path(service, str(project.root_dir / CANDIDATE_RELATIVE))
    return {
        **binding(service, project),
        "bound": request is not None,
        "parameterSupport": bound_parameter_support(project),
        "request": request,
        "frozen": bool(records or all_runs),
        "bindings": records,
        "evidence": evidence,
        "initialAuthored": _sha256(candidate_path.read_bytes()) in authored_hashes
        if candidate_path.is_file()
        else False,
        "jobs": sorted(jobs.values(), key=lambda j: j["startedAt"] or "", reverse=True),
    }
