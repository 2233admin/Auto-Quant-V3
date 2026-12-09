"""Carry an editor draft after, never into, the governed Session baseline."""

from autoquant.core.sessions import load_session, session_snapshot, _run_source_hashes
from autoquant.studio.studio_actions import (
    ActionError,
    CANDIDATE_RELATIVE,
    SAVE_CONFLICT,
    _sha256,
    locate_candidate,
    validate_save_params,
)


def prepare_draft(service, project, study, supplied):
    if not {"restartFrom", "source", "baseSha256"}.intersection(supplied):
        return {}, None
    params = validate_save_params(
        {
            "session": supplied.get("restartFrom"),
            "source": supplied.get("source"),
            "baseSha256": supplied.get("baseSha256"),
        }
    )
    sid = params["session"]
    old = load_session(project, sid)
    if (
        old.manifest["studyId"] != study
        or old.manifest["status"] != "active"
        or session_snapshot(project, old)["authority"]["valid"]
    ):
        raise ActionError(
            409,
            "studio.blocked",
            "A draft restart requires a stale active Session of this Study",
        )
    path, problem = locate_candidate(old)
    if problem:
        raise ActionError(409, "studio.blocked", problem)
    if _sha256(path.read_bytes()) != params["baseSha256"]:
        raise ActionError(409, "studio.conflict", SAVE_CONFLICT)
    raw = params["source"].encode()

    def apply(job):
        new_id = job.created_refs.get("sessionId")
        if not new_id or new_id == sid:
            raise ValueError("The start job did not identify a new Session")
        new = load_session(project, new_id)
        if new.manifest["studyId"] != study or new.manifest["baseline"][
            "runId"
        ] != job.created_refs.get("runId"):
            raise ValueError("The new Session does not match the confirmed baseline")
        pid = project.manifest.id
        base = _run_source_hashes(new.baseline_run)[CANDIDATE_RELATIVE]
        service._save_candidate_held(
            {
                "project": pid,
                "params": {
                    "session": new_id,
                    "source": params["source"],
                    "baseSha256": base,
                },
            },
            pid,
        )

    return {
        "restartFrom": sid,
        "baseSha256": params["baseSha256"],
        "sourceSha256": _sha256(raw),
        "sourceBytes": len(raw),
    }, apply
