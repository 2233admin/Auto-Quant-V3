"""Run roles in a Studio snapshot, without ranking research evidence."""


def study_sessions(sessions):
    # Core's research program takes the last list_sessions entry per Study.
    return {s["session"]["studyId"]: s for s in sessions if s.get("session")}


def run_role(run_id, latest_id, session):
    if session:
        manifest = session["session"]
        if run_id == manifest["baseline"]["runId"]:
            return "baseline"
        if run_id == manifest["leader"]["runId"]:
            return "leader"
    return "latest" if run_id == latest_id else None


def identify_factor_history(runs, sessions):
    by_study = study_sessions(sessions)
    # A history row describes an attempt, not necessarily one of today's
    # three anchors. Use the last Session referencing it if a Run was reused.
    attempt_roles = {}
    for entry in sessions:
        manifest = entry["session"]
        attempt_roles[manifest["baseline"]["runId"]] = "baseline"
        for experiment in entry["experiments"]:
            attempt_roles[experiment["runId"]] = (
                "leader" if experiment["verdict"] == "KEEP" else "latest"
            )
    latest = {}
    for r in sorted(runs, key=lambda r: (r["startedAt"], r["id"])):
        if r["primaryMetric"] == "validation_mean_ic":
            latest[r["studyId"]] = r["id"]
    for r in runs:
        study = r["studyId"]
        if study in latest:
            history = r["history"]
            history["roleScope"] = "attempt"
            history["role"] = attempt_roles.get(r["id"], "latest")
            history["currentRole"] = run_role(
                r["id"], latest[study], by_study.get(study)
            )
