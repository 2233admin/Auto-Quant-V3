import json

from autoquant.intake import prepare_project_intake
from autoquant.mandates import DEFAULT_PORTFOLIO_POLICY
from autoquant.studio import create_studio_server
from autoquant.sessions import start_session, load_session
from autoquant.templates import OHLCV_STUDY_ID
from autoquant.workspace import initialize_workspace, create_project, load_project
from tests.intake_helpers import write_intake_inputs
from autoquant.factor_tearsheet_reader import load_tearsheet


def test_variant_runs_selected_trial_not_current_draft(tmp_path):
    ws = initialize_workspace(tmp_path / "desk")
    staging = ws.root_dir / "staging"
    staging.mkdir()
    req, pkg = write_intake_inputs(
        staging,
        assets=tuple("S" + str(i) for i in range(12)),
        request_assets=("S0", "S1"),
        portfolio_policy=dict(DEFAULT_PORTFOLIO_POLICY),
        horizon_policy={"primaryForwardBars": 1, "diagnosticForwardBars": [5]},
    )
    # The deterministic fixture uses all weekdays, including XNYS holidays.
    # Its package must tell the same truth to the wizard's quality check.
    package = json.loads(pkg.read_bytes())
    package["market"]["calendar"] = "weekdays"
    pkg.write_text(json.dumps(package), encoding="utf-8")
    p = create_project(
        ws.root_dir,
        "source",
        template="ohlcv-factor-lab",
        template_intake=prepare_project_intake(req, pkg, "ohlcv-factor-lab"),
    )
    candidate = p.root_dir / "factors/candidate.py"
    raw = b'import pandas as pd\n\ndef compute_factor(panel: pd.DataFrame) -> pd.Series:\n    return panel.groupby("asset")["close"].pct_change(5, fill_method=None).rename("signal")\n'
    candidate.write_bytes(raw)
    s = start_session(p, OHLCV_STUDY_ID)
    (s.worktree_project.root_dir / "factors/candidate.py").write_bytes(b"not the trial")
    with create_studio_server(ws.root_dir, port=0, allow_actions=True) as server:
        a = server.actions
        body = {
            "actionId": "factor.variant",
            "project": "source",
            "params": {
                "study": OHLCV_STUDY_ID,
                "newProject": "variant",
                "trial": {
                    "session": s.manifest["id"],
                    "run": s.baseline_run.result["id"],
                },
                "confirmTrial": True,
                "changes": {
                    "periodsPerYear": 252,
                    "referenceHorizons": [3, 7],
                    "costModel": {
                        "model": "linear-traded-notional-v1",
                        "baseCostBps": 4,
                    },
                },
            },
        }
        preview = a.preview(body)
        assert not (ws.projects_dir / "variant").exists()
        accepted = a.create(
            {
                **body,
                "confirm": True,
                "secondConfirm": True,
                "commandHash": preview["commandHash"],
            }
        )
        job = a.runner.get(accepted["jobId"])
        assert job.done.wait(150)
        assert job.status == "succeeded", job.to_dict()
        variant = load_project(ws.projects_dir / accepted["project"])
        new = load_session(variant, job.created_refs["sessionId"])
        run = new.baseline_run
        assert (run.root_dir / "sources/factors/candidate.py").read_bytes() == raw
        assert run.result["metrics"]["research_horizon"]["diagnosticForwardBars"] == [
            1,
            3,
            7,
        ]
        assert load_tearsheet(run)["costModel"]["baseCostBps"] == 4
        assert candidate.read_bytes() == raw
