import json
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

import pandas as pd

from autoquant.factor.factor_tearsheet import summary_of
from autoquant.studio.studio import create_studio_server
from tests.test_factor_explorer import make_lab, rehash_run


class FactorValueTests(unittest.TestCase):
    def test_factor_values_exact_bar_gate_and_paging(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        workspace, project, run = make_lab(Path(directory))
        self.assertEqual(run.result["status"], "succeeded")
        root = run.root_dir
        result = run.result
        metrics = result["metrics"]
        names = sorted(metrics["prediction_universe"]["prediction_assets"])
        h = metrics["research_horizon"]["primaryForwardBars"]
        windows = metrics["split_protocol"]["horizons"][str(h)]
        validation, test = (windows[s]["signalEnd"] for s in ("validation", "test"))
        daily = pd.read_csv(
            root / "artifacts/daily-factor-evidence.csv", dtype={"timestamp": str}
        )
        for split, anchor in [("validation", validation), ("test", test)]:
            observed = daily.loc[
                (daily["split"] == split) & daily[f"rank_ic_h{h}"].notna(), "timestamp"
            ]
            self.assertEqual(
                observed.iloc[-1], anchor
            )  # fixture precondition, independent of value retention
        pairs_path = root / "artifacts/factor-validation-pairs.json"
        pairs = json.loads(pairs_path.read_text(encoding="utf-8"))
        val_rows = [
            r
            for r in pairs["rows"]
            if pd.Timestamp(r["timestamp"]) == pd.Timestamp(validation)
        ]
        self.assertEqual(sorted(r["asset"] for r in val_rows), names)
        expected = sorted(
            (
                {"timestamp": validation, "asset": r["asset"], "factor": r["factor"]}
                for r in val_rows
            ),
            key=lambda r: (-r["factor"], r["asset"]),
        )
        sheet_path = root / "artifacts/factor-tear-sheet.json"
        sheet = json.loads(sheet_path.read_text(encoding="utf-8"))
        evidence = sheet["evidence"]
        sentinel = 987654.0
        evidence["latestCrossSection"] = {
            "timestamp": test,
            "split": "test",
            "quantiles": evidence["quantiles"],
            "ranked": len(names),
            "total": len(names),
            "assets": [
                {"asset": a, "factor": sentinel - i, "rank": i + 1, "group": None}
                for i, a in enumerate(names)
            ],
        }
        sheet_path.write_text(json.dumps(sheet), encoding="utf-8")
        metrics["factor_tear_sheet"] = summary_of(evidence)
        audit = metrics["test"]

        def freeze():
            (root / "result.json").write_text(json.dumps(result), encoding="utf-8")
            rehash_run(root)

        def get(**page):
            params = urlencode(
                {"project": project.manifest.id, "run": result["id"], **page}
            )
            with urlopen(
                f"http://127.0.0.1:{server.server_port}/api/v1/factor-values?{params}",
                timeout=30,
            ) as r:
                self.assertEqual(r.status, 200)
                return json.load(r)

        freeze()
        server = create_studio_server(workspace.root_dir, port=0)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            visible = get(limit=1)
            self.assertEqual(
                (
                    visible["status"],
                    visible["split"],
                    visible["timestamp"],
                    visible["total"],
                ),
                ("published", "test", test, len(names)),
            )
            self.assertEqual(
                visible["rows"],
                [{"timestamp": test, "asset": names[0], "factor": sentinel}],
            )
            for role, test_audit in [("hidden", audit), ("visible-diagnostic", {})]:
                metrics["research_integrity"]["test_role"] = role
                metrics["test"] = test_audit
                freeze()
                page = get(offset=1, limit=2)
                self.assertEqual(
                    page,
                    {
                        "kind": "autoquant-factor-values",
                        "projectId": project.manifest.id,
                        "runId": result["id"],
                        "status": "published",
                        "timestamp": validation,
                        "split": "validation",
                        "total": len(names),
                        "offset": 1,
                        "limit": 2,
                        "rows": expected[1:3],
                    },
                )
                empty = get(offset=len(names))
                self.assertEqual(
                    (empty["status"], empty["total"], empty["limit"], empty["rows"]),
                    (
                        "published",
                        len(names),
                        20,
                        [],
                    ),
                )
            # Earlier complete validation bars remain, and the newer test sentinel remains.
            # Neither can fill the missing value on the actual permitted bar.
            pairs["rows"].remove(val_rows[0])
            pairs_path.write_text(json.dumps(pairs), encoding="utf-8")
            freeze()
            missing = get()
            self.assertEqual(
                (
                    missing["status"],
                    missing["split"],
                    missing["timestamp"],
                    missing["total"],
                    missing["rows"],
                ),
                ("not-published", "validation", validation, 0, []),
            )
            # Restore visible test but move its only per-name snapshot to the purged tail.
            # Validation values cannot backfill the evaluated test bar, even when complete.
            pairs["rows"].append(val_rows[0])
            pairs_path.write_text(json.dumps(pairs), encoding="utf-8")
            metrics["test"] = audit
            evidence["latestCrossSection"].update(
                timestamp=metrics["split_protocol"]["splits"]["test"]["end"], split=None
            )
            sheet_path.write_text(json.dumps(sheet), encoding="utf-8")
            metrics["factor_tear_sheet"] = summary_of(evidence)
            freeze()
            missing = get()
            self.assertEqual(
                (
                    missing["status"],
                    missing["split"],
                    missing["timestamp"],
                    missing["total"],
                    missing["rows"],
                ),
                ("not-published", "test", test, 0, []),
            )
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=3)
