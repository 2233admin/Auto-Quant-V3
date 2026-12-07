"""One confirmed strict Factor intake followed by one governed baseline."""

import base64
from contextlib import contextmanager
from copy import deepcopy
import json
from pathlib import Path
import sys
import tempfile

from . import intake
from .briefs import validate_research_request
from .cli_contract import CliCommandError
from .factor_conversion import discover_dataset_package, verify_same_market_data
from .factor_tearsheet import published_cost_model
from .horizons import build_research_horizon, normalize_horizon_policy
from .sessions import list_sessions, load_session, _run_source_hashes
from .studies import hash_bytes, hash_file, hash_json, load_study, snapshot_patterns
from .studio_actions import ActionError, START_NOTICE, START_WRITES, _params_object
from .studio_data import checked_inputs, validated
from .studio_ideas import (
    ANALYSIS_PARAMS,
    TABLE_DIRECTORY,
    _analysis_options,
    analysis_preview,
    safe_path,
    text_param,
)
from .studio_trials import resolve_trial
from .templates import OHLCV_STUDY_ID, factor_lab_family_fields
from .trial_families import question_fingerprint
from .trial_gate import prospective_gate
from .workspace import confined_path, load_project, load_workspace

ACTION = "factor.variant"
RECEIPT = ".studio-variant-origin"


def catalog_entry():
    return {
        "id": ACTION,
        "label": "New idea with these parameters",
        "classification": "writes-immutable-evidence",
        "writes": "Creates a new Factor Project and starts its baseline Session.",
        "command": "project.intake; session.start",
        "requiresSecondConfirm": True,
        "params": {
            k: {"type": t}
            for k, t in (
                ("study", "string"),
                ("newProject", "string"),
                ("title", "string"),
                ("changes", "object"),
                ("session", "string"),
                ("trial", "object"),
                ("confirmTrial", "boolean"),
            )
        },
        "targets": [],
    }


def blocked(message):
    return ActionError(409, "studio.blocked", message)


def section_options(service, declaration):
    result = {
        key: declaration[src]
        for src, key in [
            ("min_listed_days", "minListedDays"),
            ("winsorize_tail_bps", "winsorizeTailBps"),
            ("exclude", "exclude"),
        ]
        if src in declaration
    }
    if u := declaration.get("universe"):
        result.update(
            universe=u["name"],
            universeCoverage=u["coverage"],
            allowStaticUniverse=u["membership"] == "constant-in-window",
        )
    if n := declaration.get("neutralize"):
        result["neutralizeGroups"] = n["groups"]
    if t := declaration.get("table"):
        for f in sorted(safe_path(service, TABLE_DIRECTORY).rglob("*.json")):
            try:
                _, raw = intake._read_table(safe_path(service, str(f)))
            except intake.AutoQuantValidationError:
                continue
            if hash_bytes(raw) == t["sha256"]:
                result["table"] = f.relative_to(service.root).as_posix()
                break
        else:
            raise blocked("No staged table matches the frozen declaration")
    return result


def source_files(service, project, study, params):
    if study.definition.editable["paths"] != ["factors/**"]:
        raise blocked("A Factor Lab editable source closure is required")
    if "trial" in params:
        if "session" in params:
            raise blocked("Choose one candidate source")
        run = resolve_trial(project, study.definition.id, params["trial"])
        if (
            run.result["study"]["hash"] != study.study_hash
            or run.result["dataset"]["hash"] != study.dataset_hash
            or (run.result.get("dependencies") or {}).get("hash")
            != study.dependency_hash
        ):
            raise blocked("The trial does not match the bound Study inputs")
        base, hashes = run.root_dir / "sources", _run_source_hashes(run)
    else:
        current = project
        sid = params.get("session")
        if sid is None:
            active = [
                s.id
                for s in list_sessions(project)
                if s.study_id == study.definition.id and s.status == "active"
            ]
            if len(active) > 1:
                raise blocked("Choose one candidate source")
            sid = next(iter(active), None)
        if sid:
            session = load_session(project, sid)
            if session.manifest["studyId"] != study.definition.id:
                raise blocked("Choose one candidate source")
            current = session.worktree_project
        base, hashes = current.root_dir, snapshot_patterns(current, ["factors/**"])
    files = {}
    for name, digest in hashes.items():
        if not name.startswith("factors/"):
            raise blocked("A Factor Lab editable source closure is required")
        raw = safe_path(service, str(base / name)).read_bytes()
        if hash_bytes(raw) != digest:
            raise blocked("Inputs changed; preview again")
        files[name] = base64.b64encode(raw).decode("ascii")
    return files, hash_json(hashes)


def prepare_inputs(plan, request_path):
    return intake.prepare_project_intake(
        request_path,
        plan["package"],
        "ohlcv-factor-lab",
        quantiles=plan["quantiles"],
        periods_per_year=plan["periodsPerYear"],
        cross_section_options=plan["section"],
        **plan["window"],
    )


def resumable_target(service, plan, identity):
    ws = load_workspace(service.root)
    target = safe_path(service, str(ws.projects_dir / plan["project"]))
    if not target.exists():
        return None
    project = load_project(target, expected_id=plan["project"])
    receipt = confined_path(target, RECEIPT, "variant origin")
    sessions = confined_path(
        target, project.manifest.directories["sessions"], "sessions"
    )
    if (
        not receipt.is_file()
        or receipt.read_bytes() != identity.encode("ascii")
        or any(sessions.iterdir())
    ):
        raise blocked("This Project id already exists; choose a new id")
    bound = intake.load_project_intake(project)
    if (
        not bound
        or not bound["study"]["current"]
        or bound["request"] != plan["request"]
    ):
        raise blocked("Inputs changed; preview again")
    return project


@validated
def prepare(service, body, *, held=False):
    if service.scope != "workspace":
        raise blocked("Idea creation requires serving a Workspace")
    from .workspace import PROJECT_ID

    params = _params_object(
        body.get("params"),
        {"study", "newProject", "title", "changes", "trial", "session", "confirmTrial"},
    )
    new = params.get("newProject")
    if not isinstance(new, str) or not PROJECT_ID.fullmatch(new):
        raise ValueError("Choose a path-safe Project id")
    p = service._project(body.get("project"))
    if (
        not held and service.runner.active_job(p.manifest.id)
    ) or service.runner.active_job(new):
        raise ActionError(409, "studio.busy", "This Project already has a running job")
    bound = intake.load_project_intake(p)
    if (
        not bound
        or params.get("study") != bound["study"]["id"]
        or bound["manifest"]["template"] != "ohlcv-factor-lab"
    ):
        raise blocked("A bound Factor Lab Study is required")
    study = load_study(p, params["study"])
    changes = _params_object(
        params.get("changes", {}),
        ANALYSIS_PARAMS
        | {
            "horizon",
            "referenceHorizons",
            "predictionAssets",
            "source",
            "assets",
            "costModel",
        },
    )
    if "confirmTrial" in params and type(params["confirmTrial"]) is not bool:
        raise ValueError("confirmTrial must be boolean")
    original = bound["dataset"]
    source = (
        changes.get("source")
        if "source" in changes
        else discover_dataset_package(service.root, original)
    )
    if not source:
        raise blocked("Select a dataset manifest under Workspace staging")
    manifest, _, package, _, _ = checked_inputs(service, {"source": str(source)})
    if not package or package["schemaVersion"] not in (1, 4):
        raise blocked("A daily V1/V4 Factor package is required")
    r = deepcopy(bound["request"])
    if "title" in params:
        r["title"] = text_param(params["title"], "title", maximum=120)
    if "assets" in changes:
        r["assets"] = changes["assets"]
    if "predictionAssets" in changes:
        if not isinstance(r.get("factorPolicy"), dict):
            raise blocked("An explicit decision-signal population is required")
        r["factorPolicy"]["predictionAssets"] = changes["predictionAssets"]
    if "referenceHorizons" in changes or "horizon" in changes:
        old = normalize_horizon_policy(r.get("horizonPolicy"))
        h = changes.get("horizon", old["primaryForwardBars"])
        refs = changes.get(
            "referenceHorizons",
            [v for v in old["diagnosticForwardBars"] if v != old["primaryForwardBars"]],
        )
        if type(h) is not int or not 1 <= h <= 60:
            raise ValueError("Choose a forward horizon from 1 to 60 bars")
        r["horizonPolicy"] = normalize_horizon_policy(
            {
                "primaryForwardBars": h,
                "diagnosticForwardBars": [h] if refs == [] else refs,
            }
        )
        if "horizon" in changes:
            r["horizon"] = f"{h} completed daily bars"
    cost = published_cost_model(study.definition.to_dict(), p.root_dir)
    bind_cost = cost is not None
    if "costModel" in changes:
        model = changes["costModel"]
        bind_cost = model is not None
        if bind_cost:
            m = _params_object(model, {"model", "baseCostBps", "portfolioPolicy"})
            if m.get("model") != "linear-traded-notional-v1":
                raise ValueError("Unsupported locked Factor cost model")
            policy = m.get("portfolioPolicy", r.get("portfolioPolicy"))
            if not isinstance(policy, dict):
                raise ValueError("A complete portfolioPolicy is required to bind costs")
            r["portfolioPolicy"] = {**policy, "baseCostBps": m["baseCostBps"]}
    r = validate_research_request(r)
    judge = study.definition.judge
    options = {
        key: val
        for key, val in [
            ("window", bound["manifest"].get("requestedWindow")),
            ("quantiles", judge.quantiles),
            ("periodsPerYear", judge.periods_per_year),
        ]
        if val is not None
    }
    if judge.cross_section and "crossSection" not in changes:
        options["crossSection"] = section_options(service, judge.cross_section)
    options.update({k: v for k, v in changes.items() if k in ANALYSIS_PARAMS})
    if isinstance(changes.get("window"), dict):
        options["window"] = {
            **(bound["manifest"].get("requestedWindow") or {}),
            **changes["window"],
        }
    options = {k: v for k, v in options.items() if v is not None}
    _, protocol, table_hash = analysis_preview(
        service, options, r, package, manifest, p.root_dir
    )
    window, section, _ = _analysis_options(service, options)
    files, source_hash = source_files(service, p, study, params)
    plan = {
        "project": new,
        "request": r,
        "package": str(manifest),
        "quantiles": options.get("quantiles"),
        "periodsPerYear": options.get("periodsPerYear"),
        "window": window,
        "section": section,
        "files": files,
        "sourceProject": p.manifest.id,
        "sourceStudy": study.definition.id,
        "sourceTrial": params.get("trial"),
        "sourceSession": params.get("session"),
        "bindCost": bind_cost,
    }
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "request.json"
        path.write_text(json.dumps(r), encoding="utf-8")
        prepared = prepare_inputs(plan, path)
    if (
        "source" not in changes
        or hash_file(manifest) == original["packageManifestHash"]
    ):
        verify_same_market_data(prepared, original)
    plan.update(
        packageHash=hash_file(manifest),
        assetHashes={a.symbol: a.source_hash for a in prepared.assets},
        tableHash=table_hash,
    )
    identity = hash_json(plan)
    resume = resumable_target(service, plan, identity) is not None
    fingerprint = question_fingerprint(
        factor_lab_family_fields(),
        r,
        build_research_horizon(r),
        package["frequency"],
        r["question"],
    )
    try:
        gate = prospective_gate(
            service.root,
            new,
            OHLCV_STUDY_ID,
            fingerprint,
            confirmed=params.get("confirmTrial", False),
        )
    except CliCommandError as error:
        raise ActionError(
            409, error.code, str(error), error.issues, error.context
        ) from error
    trial = {
        k: gate[k]
        for k in ("familyId", "otherProjects", "otherProjectTrials", "nextTrial")
    }
    plan.update(
        identity=identity,
        resume=resume,
        confirmTrial=gate["confirmationRequired"],
        trial=trial,
    )
    key = hash_json(plan)
    target = safe_path(service, f".autoquant/variant-inputs/{key}.json")
    argv = [
        sys.executable,
        "-m",
        "autoquant.studio_variant_worker",
        str(service.root),
        key,
    ]
    preview = {
        "actionId": ACTION,
        "project": p.manifest.id,
        "newProject": new,
        "params": params,
        "argv": argv,
        "display": f"session.start {new}"
        if resume
        else f"project.intake {new}; session.start {new}",
        "writes": START_WRITES
        if resume
        else "Creates a new Factor Project and starts its baseline Session.",
        "trial": {
            **trial,
            "notice": START_NOTICE,
            "confirmTrial": plan["confirmTrial"],
        },
        "resume": resume,
        "commandHash": service.command_hash(ACTION, p.manifest.id, argv, key),
        "requiresSecondConfirm": True,
        "sourceHash": source_hash,
        "request": r,
        **protocol,
    }
    return preview, target, plan


def launch(service, body):
    with service.runner.hold(service._project(body.get("project")).manifest.id):
        preview, path, plan = prepare(service, body, held=True)
        if body.get("confirm") is not True or body.get("secondConfirm") is not True:
            raise ActionError(
                400,
                "studio.second-confirm-required",
                "secondConfirm must be true for this action",
            )
        if preview["commandHash"] != body.get("commandHash"):
            raise ActionError(
                409, "studio.stale-preview", "Inputs changed; preview again"
            )

        @contextmanager
        def inputs():
            # Only the runner holding the target lease can stage or unlink this plan.
            path.parent.mkdir(parents=True, exist_ok=True)
            service._atomic_write(path, json.dumps(plan, sort_keys=True).encode())
            try:
                yield
            finally:
                path.unlink(missing_ok=True)

        job = service.runner.create(
            action_id=ACTION,
            project=plan["project"],
            argv=preview["argv"],
            display=preview["display"],
            command_hash=preview["commandHash"],
            timeout=15 * 60,
            cwd=str(service.root),
            inputs=inputs(),
        )
    return {
        "project": plan["project"],
        "jobId": job.id,
        "status": job.status,
        "commandHash": preview["commandHash"],
    }
