import json
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

from autoquant.sessions import evaluate_experiment, start_session
from autoquant.studio import create_studio_server
from autoquant.templates import OHLCV_STUDY_ID
from tests.test_factor_explorer import make_lab, rehash_run


class StudioTrialTests(unittest.TestCase):
    def _hide_test_role(self, run):
        # Keep the audit data; only its visibility changes. The explorer requires
        # the Factor report's metrics to agree with the immutable RunResult.
        for name in (
            "result.json",
            "artifacts/factor-report.json",
            "judge-output.json",
        ):
            path = run.root_dir / name
            record = json.loads(path.read_bytes())
            self.assertTrue(record["metrics"]["test"])
            record["metrics"]["research_integrity"]["test_role"] = "hidden"
            path.write_text(json.dumps(record), encoding="utf-8")
        rehash_run(run.root_dir)

    def _get_trials(self, url):
        with urlopen(url, timeout=30) as response:
            self.assertEqual(response.status, 200)
            return json.load(response)

    def test_session_trials_isolates_unreadable_factor_evidence_and_hides_test_split(
        self,
    ):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        workspace, project, _ = make_lab(Path(directory))
        session = start_session(project, OHLCV_STUDY_ID)
        sid = session.manifest["id"]
        source = session.worktree_project.root_dir / "factors/candidate.py"
        with source.open("ab") as candidate:
            candidate.write(b"\n# Identical signal, distinct candidate revision.\n")
        experiment = evaluate_experiment(project, sid, "Repeat the baseline signal.")
        pointer = experiment.result["candidate"]
        candidate_root = project.root_dir / "runs" / pointer["runId"]
        self._hide_test_role(session.baseline_run)

        query = urlencode({"project": project.manifest.id, "session": sid})
        with create_studio_server(workspace.root_dir, port=0) as server:
            url = f"http://127.0.0.1:{server.server_port}/api/v1/session-trials?{query}"
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                baseline, visible = self._get_trials(url)["trials"]
                self.assertEqual(
                    baseline["trial"],
                    {
                        "session": sid,
                        "run": session.baseline_run.result["id"],
                    },
                )
                self.assertEqual(baseline["role"], "baseline")
                self.assertEqual(
                    baseline["objectiveValue"], session.manifest["baseline"]["value"]
                )
                self.assertFalse(baseline.get("diagnostic"))
                self.assertEqual(baseline["curveKind"], "long-short-growth")
                self.assertGreater(baseline["validationSpread"]["observations"], 0)
                self.assertEqual(
                    {point["split"] for point in baseline["points"]},
                    {
                        "train",
                        "validation",
                    },
                )
                self.assertTrue(
                    any(point["split"] == "test" for point in visible["points"])
                )

                # A malformed report with a matching manifest is still a verified
                # Run. Only its explorer figures should become unreadable.
                (candidate_root / "artifacts/factor-report.json").write_bytes(
                    b"{not json"
                )
                rehash_run(candidate_root)
                payload = self._get_trials(url)
            finally:
                server.shutdown()
                thread.join()

        self.assertEqual(payload["kind"], "autoquant-session-trials")
        self.assertEqual(payload["projectId"], project.manifest.id)
        self.assertEqual(payload["studyId"], OHLCV_STUDY_ID)
        self.assertEqual(payload["sessionId"], sid)
        healthy, bad = payload["trials"]
        self.assertEqual(healthy, baseline)
        self.assertEqual(bad["diagnostic"]["code"], "studio.trial-evidence-unavailable")
        self.assertFalse({"curveKind", "points", "validationSpread"}.intersection(bad))
        self.assertEqual(bad["trial"], {"session": sid, "run": pointer["runId"]})
        self.assertEqual(bad["sequence"], 1)
        self.assertEqual(bad["role"], "candidate")
        self.assertEqual(bad["experimentId"], experiment.result["id"])
        self.assertEqual(bad["sourceHash"], pointer["sourceHash"])
        self.assertEqual(bad["status"], "succeeded")
        self.assertEqual(bad["verdict"], experiment.result["verdict"])
        self.assertEqual(bad["objective"], experiment.result["objective"])
        self.assertEqual(bad["objectiveValue"], pointer["value"])
        frozen = json.loads((candidate_root / "inputs/study.json").read_bytes())
        self.assertEqual(bad["parameters"]["window"], frozen["dataset"]["time_range"])
        self.assertEqual(bad["parameters"]["universe"], frozen["dataset"]["universe"])
        self.assertEqual(bad["parameters"], visible["parameters"])
