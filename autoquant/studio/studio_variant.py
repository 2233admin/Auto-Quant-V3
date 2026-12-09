"""Strict Factor variant construction and a separately governed baseline."""

import base64
from contextlib import contextmanager
from copy import deepcopy
import json
from pathlib import Path
import sys
import tempfile

import autoquant.data.intake as intake
from autoquant.desk.briefs import validate_research_request
from autoquant.cli.cli_contract import CliCommandError
from autoquant.factor.factor_conversion import (
    discover_dataset_package,
    verify_same_market_data,
)
from autoquant.factor.factor_tearsheet import published_cost_model
from autoquant.core.horizons import build_research_horizon, normalize_horizon_policy
from autoquant.core.sessions import list_sessions, load_session, _run_source_hashes
from autoquant.core.studies import (
    hash_bytes,
    hash_file,
    hash_json,
    load_study,
    snapshot_patterns,
)
from autoquant.studio.studio_actions import (
    ActionError,
    START_NOTICE,
    START_WRITES,
    _params_object,
    _validation,
)
from autoquant.studio.studio_data import checked_inputs, validated
from autoquant.studio.studio_factor_parameters import (
    base_interval,
    horizon_bars,
    bound_parameter_support,
    validate_horizon,
)
from autoquant.studio.studio_ideas import (
    ANALYSIS_PARAMS,
    TABLE_DIRECTORY,
    _analysis_options,
    analysis_preview,
    safe_path,
    text_param,
)
from autoquant.studio.studio_trials import resolve_trial
from autoquant.core.templates import OHLCV_STUDY_ID, factor_lab_family_fields
from autoquant.desk.trial_families import question_fingerprint
from autoquant.desk.trial_gate import prospective_gate
from autoquant.core.workspace import confined_path, load_project, load_workspace

ACTION = "factor.variant"
RECEIPT = ".studio-variant-origin"


def catalog_entry(project=None):
    return {
        "id": ACTION,
        "label": "New idea with these parameters",
        "classification": "writes-immutable-evidence",
        "writes": "Creates a new Factor Project. Starts its baseline unless intakeOnly is requested for a required family declaration.",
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
                ("intakeOnly", "boolean"),
            )
        },
        "parameterSupport": bound_parameter_support(project)
        if project is not None
        else None,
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


def verify_target_files(service, target, files):
    # Import caches aren't part of the seed. Compare every other file by bytes.
    root = safe_path(service, str(target / "factors"))
    if not root.is_dir():
        raise blocked("Cannot resume: missing factors/ directory")
    pending = [root]
    missing = set(files)
    while pending:
        for entry in pending.pop().iterdir():
            path = safe_path(service, str(entry))
            if path.is_dir():
                if path.name != "__pycache__":
                    pending.append(path)
                continue
            if path.suffix == ".pyc" and path.is_file():
                continue
            name = path.relative_to(target).as_posix()
            if name not in files or not path.is_file():
                raise blocked(f"Cannot resume: unexpected factor file {name}")
            if path.read_bytes() != base64.b64decode(files[name], validate=True):
                raise blocked(f"Cannot resume: factor file bytes changed: {name}")
            missing.remove(name)
    if missing:
        raise blocked(f"Cannot resume: missing factor file {min(missing)}")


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
    verify_target_files(service, target, plan["files"])
    bound = intake.load_project_intake(project)
    if (
        not bound
        or not bound["study"]["current"]
        or bound["request"] != plan["request"]
    ):
        raise blocked("Inputs changed; preview again")
    return project


def variant_trial(root, project_id, fingerprint, params, target):
    """Return the counted start disclosure, or None for declaration-only intake."""
    intake_only = params.get("intakeOnly", False)
    if type(intake_only) is not bool:
        raise ValueError("intakeOnly must be boolean")
    try:
        gate = prospective_gate(
            root,
            project_id,
            OHLCV_STUDY_ID,
            fingerprint,
            confirmed=params.get("confirmTrial", False),
        )
    except CliCommandError as error:
        if error.code != "trial-gate.family-declaration-required":
            raise ActionError(
                409, error.code, str(error), error.issues, error.context
            ) from error
        if intake_only and target is None:
            return None
        related = ", ".join(
            i["familyId"] for i in error.context["trialGate"]["possibleRelatedFamilies"]
        )
        if target is not None:
            from autoquant.desk.trial_families import family_state

            state = family_state(target, OHLCV_STUDY_ID)
            if state and state["declaration"] is not None:
                raise ActionError(
                    409,
                    error.code,
                    f"This Study already declared family {state['id']}; Core still reports "
                    f"unresolved family {related}. Declarations are append-only. "
                    f"Inspect aq family show . --project {project_id} --json. "
                    "The baseline cannot start while this conflict remains.",
                    context=error.context,
                ) from error
        first = (
            "The strict target intake already exists. "
            if target is not None
            else "First preview the same factor.variant with params.intakeOnly:true. "
            "Confirm it with its commandHash, confirm:true and secondConfirm:true, and wait for success. "
            "This creates the strict target intake with the selected factors/ bytes and spends no trial. "
        )
        message = (
            f"This Study may repeat trial family {related}. {first}"
            f"From the Workspace directory run aq family declare . --project {project_id} "
            f"--study {OHLCV_STUDY_ID}, appending either --same-family FAMILY_ID or --new-hypothesis "
            f"according to the caller's decision. Its fingerprint family is {fingerprint['familyId']}. "
            "Then preview the original factor.variant without "
            "intakeOnly, acknowledge with params.confirmTrial:true if required, and confirm its new "
            "commandHash with confirm:true and secondConfirm:true. This runs session.start on the target."
        )
        raise ActionError(409, error.code, message, context=error.context) from error
    if intake_only:
        raise blocked(
            "intakeOnly is available only before a required target family declaration"
        )
    return {
        **{
            k: gate[k]
            for k in ("familyId", "otherProjects", "otherProjectTrials", "nextTrial")
        },
        "confirmTrial": gate["confirmationRequired"],
        "notice": START_NOTICE,
    }


@validated
def prepare(service, body, *, held=False):
    if service.scope != "workspace":
        raise blocked("Idea creation requires serving a Workspace")
    from autoquant.core.workspace import PROJECT_ID

    params = _params_object(
        body.get("params"),
        {
            "study",
            "newProject",
            "title",
            "changes",
            "trial",
            "session",
            "confirmTrial",
            "intakeOnly",
        },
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
    if not package:
        raise blocked("A staged Factor package manifest is required")
    r = deepcopy(bound["request"])
    if "title" in params:
        r["title"] = text_param(params["title"], "title", maximum=120)
    if "assets" in changes:
        r["assets"] = changes["assets"]
    if "predictionAssets" in changes:
        if (r.get("factorPolicy") or {}).get("claim") != "decision-signal":
            raise _validation(
                "request/factorPolicy/predictionAssets",
                "request.factor-prediction-assets-claim",
                "Only a decision-signal claim may choose prediction assets",
            )
        r["factorPolicy"]["predictionAssets"] = changes["predictionAssets"]
    if "referenceHorizons" in changes or "horizon" in changes:
        old = normalize_horizon_policy(r.get("horizonPolicy"))
        h = changes.get("horizon", old["primaryForwardBars"])
        refs = changes.get(
            "referenceHorizons",
            [v for v in old["diagnosticForwardBars"] if v != old["primaryForwardBars"]],
        )
        if "horizon" in changes:
            validate_horizon(h)
        r["horizonPolicy"] = normalize_horizon_policy(
            {
                "primaryForwardBars": h,
                "diagnosticForwardBars": [h] if refs == [] else refs,
            }
        )
        if "horizon" in changes:
            r["horizon"] = f"{h} completed {horizon_bars(package)} bars"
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
    window, section, _ = _analysis_options(service, options, package["schemaVersion"])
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
    _, protocol, table_hash = analysis_preview(
        service,
        options,
        r,
        package,
        manifest,
        p.root_dir,
        inherited_groups=options.get("quantiles") == judge.quantiles,
        prepared=prepared,
    )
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
    existing_target = resumable_target(service, plan, identity)
    resume = existing_target is not None
    fingerprint = question_fingerprint(
        factor_lab_family_fields(),
        r,
        build_research_horizon(r),
        base_interval(package),
        r["question"],
    )
    trial = variant_trial(service.root, new, fingerprint, params, existing_target)
    plan.update(
        identity=identity,
        resume=resume,
        intakeOnly=trial is None,
        confirmTrial=trial is not None and trial["confirmTrial"],
        trial=trial,
    )
    key = hash_json(plan)
    target = safe_path(service, f".autoquant/variant-inputs/{key}.json")
    argv = [
        sys.executable,
        "-m",
        "autoquant.studio.studio_variant_worker",
        str(service.root),
        key,
    ]
    if trial is None:
        display = f"project.intake {new}"
        writes = "Creates the strict Factor Project with the selected factor files. No Session or trial."
    elif resume:
        display, writes = f"session.start {new}", START_WRITES
    else:
        display = f"project.intake {new}; session.start {new}"
        writes = "Creates a new Factor Project and starts its baseline Session."
    preview = {
        "actionId": ACTION,
        "project": p.manifest.id,
        "newProject": new,
        "params": params,
        "argv": argv,
        "display": display,
        "writes": writes,
        "trial": trial,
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
