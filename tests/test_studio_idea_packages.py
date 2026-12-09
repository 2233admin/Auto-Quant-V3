"""The New factor picker offers packages that its confirmed intake can bind."""

import hashlib
import json
import tempfile
import unittest
from pathlib import Path

from autoquant.data.intake import load_project_intake
from autoquant.core.runs import list_runs
from autoquant.core.sessions import list_sessions
from autoquant.core.workspace import create_project, initialize_workspace, load_project
from tests import test_studio_actions as http
from tests.intake_helpers import (
    write_intake_inputs,
    write_multi_interval_inputs,
    write_observed_intraday_inputs,
)
from tests.test_intake_window import dates
from tests.test_workspace_skills import (
    SKILLS,
    load_script,
    write_observed_composition_inputs,
)


QUESTION = "Does recent volume predict subsequent completed-bar returns?"
SUPPORTED = {"supported": True, "reason": None}
NO_CROSS_SECTION = {"supported": False, "reason": "study.cross-section-daily"}


class StudioIdeaPackageTests(unittest.TestCase):
    _serve = http.StudioActionsTests._serve
    _request = http.StudioActionsTests._request

    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.workspace = initialize_workspace(Path(temporary.name) / "desk")
        self.root = self.workspace.root_dir
        self.staging = self.root / "staging"
        self.staging.mkdir()
        self.server = self._serve(self.workspace)

    def api(self, method, path, body=None, status=200):
        actual, response = self._request(self.server, method, f"/api/v1/{path}", body)
        self.assertEqual(actual, status, response)
        return response["data"]

    def discover(self):
        choices = self.api("GET", "idea-datasets")
        self.assertEqual(choices["unavailable"], [])
        return {row["path"]: row for row in choices["datasets"]}

    def confirm(self, body, preview, **acknowledgements):
        receipt = self.api(
            "POST",
            "actions",
            {
                **body,
                "commandHash": preview["commandHash"],
                "confirm": True,
                **acknowledgements,
            },
            status=202,
        )
        job = self.server.actions.runner.get(receipt["jobId"])
        self.assertTrue(job.done.wait(150), job.to_dict())
        self.assertEqual(job.status, "succeeded", job.to_dict())

    def test_discovered_hourly_package_binds_to_a_new_factor_idea(self):
        universe = ("BTC", "ETH", "SOL", "XRP", "ADA", "DOT")
        _, package = write_multi_interval_inputs(self.staging, assets=universe)
        choices = self.discover()
        path = package.relative_to(self.root).as_posix()
        self.assertIn(path, choices)
        row = choices[path]
        self.assertEqual(row["schemaVersion"], 2)
        self.assertEqual(row["frequency"], "1h")
        self.assertEqual(row["assets"], list(universe))
        self.assertEqual(row["provider"], "deterministic-hourly-test-provider")
        self.assertEqual(row["adjustment"], "raw")
        self.assertEqual(
            (row["assetClass"], row["venue"]), ("crypto", "CRYPTO-COMPOSITE")
        )
        self.assertEqual(
            row["market"],
            {"clock": "continuous", "calendar": "24/7", "timezone": "UTC"},
        )
        support = {
            "windowSupported": SUPPORTED,
            "crossSectionSupported": NO_CROSS_SECTION,
            "horizonSupported": SUPPORTED,
            "groupsSupported": {**SUPPORTED, "choices": [3, 5]},
        }
        self.assertEqual(row["parameterSupport"], support)

        pid = "hourly-volume"
        create = {
            "actionId": "project.create",
            "project": pid,
            "params": {
                "id": pid,
                "name": "Hourly volume",
                "description": QUESTION,
                "template": "ohlcv-factor-lab",
            },
        }
        self.confirm(create, self.api("POST", "actions/preview", create))
        predictions = list(universe[1:])  # BTC supplies context, not a prediction.
        bind = {
            "actionId": "project.intake",
            "project": pid,
            "params": {
                "dataset": row["path"],
                "horizon": 3,
                "predictionAssets": predictions,
                "quantiles": 5,
            },
        }
        preview = self.api("POST", "actions/preview", bind)
        self.assertRegex(preview["commandHash"], r"^sha256:[0-9a-f]{64}$")
        self.assertTrue(preview["requiresSecondConfirm"])
        request = preview["request"]
        self.assertEqual(request["question"], QUESTION)
        self.assertIn("1h", request["horizon"])
        self.assertNotIn("daily", request["horizon"])
        self.assertEqual(request["horizonPolicy"]["primaryForwardBars"], 3)
        self.assertEqual(request["factorPolicy"]["predictionAssets"], predictions)
        self.assertFalse(self.api("GET", f"idea?project={pid}")["bound"])

        self.confirm(bind, preview, secondConfirm=True)
        project = load_project(self.workspace.projects_dir / pid)
        intake = load_project_intake(project)
        self.assertIsNotNone(intake)
        snapshot = intake["dataset"]
        self.assertEqual(snapshot["schemaVersion"], 2)
        self.assertEqual(snapshot["intervalSurface"]["baseInterval"], "1h")
        self.assertEqual(
            snapshot["packageManifestHash"],
            hashlib.sha256(package.read_bytes()).hexdigest(),
        )
        self.assertEqual(snapshot["universe"], list(universe))
        study_path = project.root_dir / "studies/ohlcv-factor-quality/study.json"
        self.assertEqual(json.loads(study_path.read_bytes())["judge"]["quantiles"], 5)
        self.assertEqual(list_runs(project), [])
        self.assertEqual(list_sessions(project), [])

        idea = self.api("GET", f"idea?project={pid}")
        self.assertTrue(idea["bound"])
        self.assertFalse(idea["frozen"])
        self.assertEqual(idea["hypothesis"], QUESTION)
        self.assertEqual(idea["parameterSupport"], support)
        self.assertEqual(idea["request"], intake["request"])
        self.assertEqual(idea["request"]["horizon"], request["horizon"])
        self.assertEqual(idea["request"]["horizonPolicy"]["primaryForwardBars"], 3)
        self.assertEqual(
            idea["request"]["factorPolicy"]["predictionAssets"], predictions
        )

    def test_observed_package_choices_preserve_asset_labels_and_target_clock(self):
        _, v4 = write_intake_inputs(self.staging)
        daily = json.loads(v4.read_bytes())
        daily.update(
            schemaVersion=4,
            assetClass="mixed",
            panelPolicy={
                "alignment": "observed-only",
                "missingObservation": "absent-no-fill",
            },
        )
        for asset in daily["assets"]:
            asset["assetClass"] = (
                "fund" if asset["symbol"] in ("QQQ", "SPY") else "equity"
            )
        v4.write_text(json.dumps(daily), encoding="utf-8")
        _, v5 = write_observed_intraday_inputs(self.staging)

        # The V6 sources close hours apart. SPY is the second asset in the
        # manifest; binding it must use its own clock, not Tokyo's or the union.
        _, authority, _ = write_observed_composition_inputs(
            self.root.parent, observations=240
        )
        compositor = load_script(
            "idea_test_observed_compositor",
            SKILLS
            / "package-autoquant-ohlcv"
            / "scripts"
            / "compose_observed_packages.py",
        )
        result = compositor.compose(authority, self.staging / "composed")
        v6 = Path(result["datasetPackage"])
        pid = "observed-volume"
        create_project(
            self.root, pid, description=QUESTION, template="ohlcv-factor-lab"
        )
        choices = self.discover()
        self.assertCountEqual(
            choices, [path.relative_to(self.root).as_posix() for path in (v4, v5, v6)]
        )
        for version, path, interval, provider, adjustment in (
            (4, v4, "1d", "deterministic-test-provider", "provider-adjusted"),
            (5, v5, "1h", "deterministic-observed-test-provider", "raw"),
            (6, v6, "1d", "fixture-yahoo, fixture-nasdaq", "split-adjusted"),
        ):
            with self.subTest(schemaVersion=version):
                row = choices[path.relative_to(self.root).as_posix()]
                self.assertEqual(row["schemaVersion"], version)
                self.assertEqual(row["frequency"], interval)
                self.assertEqual(row["provider"], provider)
                self.assertEqual(row["adjustment"], adjustment)
                self.assertEqual(row["assetClass"], "mixed")
                self.assertEqual(row["venue"], "US-COMPOSITE" if version == 4 else None)
                assets = json.loads(path.read_bytes())["assets"]
                labels = {a["symbol"]: (a["assetClass"], a["venue"]) for a in assets}
                self.assertCountEqual(row["assets"], labels)
                support = row["parameterSupport"]
                self.assertEqual(support["windowSupported"], SUPPORTED)
                self.assertEqual(
                    support["crossSectionSupported"],
                    SUPPORTED if version == 4 else NO_CROSS_SECTION,
                )
                predictions = {4: list(labels), 5: ["GC=F"], 6: ["SPY"]}[version]
                bind = {
                    "actionId": "project.intake",
                    "project": pid,
                    "params": {
                        "dataset": row["path"],
                        "horizon": 1,
                        "predictionAssets": predictions,
                    },
                }
                if version == 6:
                    # Both requested limits are Tokyo closes. Only SPY may
                    # select the Study endpoints; Tokyo must be cut again to
                    # the resulting span, not merely to the requested bounds.
                    paths = {a["symbol"]: path.parent / a["path"] for a in assets}
                    tokyo = dates(paths["7203.T"], "timestamp")
                    spy = dates(paths["SPY"], "timestamp")
                    window = {"start": tokyo[10], "end": tokyo[190]}
                    effective = {"start": spy[10], "end": spy[189]}
                    bind["params"]["window"] = window
                    # With the upper bound one Tokyo close earlier, there
                    # are still 180 Tokyo rows, but only 179 target rows.
                    short = {**bind["params"], "window": {**window, "end": tokyo[189]}}
                    status, refused = self._request(
                        self.server,
                        "POST",
                        "/api/v1/actions/preview",
                        {**bind, "params": short},
                    )
                    self.assertEqual(status, 422, refused)
                    self.assertIn(
                        "dataset.observations",
                        [i["code"] for i in refused["error"]["issues"]],
                    )
                    self.assertFalse(self.api("GET", f"idea?project={pid}")["bound"])
                    self.assertEqual(self.api("GET", "jobs")["jobs"], [])
                preview = self.api("POST", "actions/preview", bind)
                request = preview["request"]
                self.assertEqual(
                    request["factorPolicy"]["predictionAssets"], predictions
                )
                self.assertEqual(
                    {
                        a["symbol"]: (a["assetClass"], a["venue"])
                        for a in request["assets"]
                    },
                    labels,
                )
                if version == 6:
                    self.assertEqual(preview["requestedWindow"], window)
                    self.assertEqual(preview["effectiveWindow"], effective)
                    self.confirm(bind, preview, secondConfirm=True)
                    project = load_project(self.workspace.projects_dir / pid)
                    snapshot = load_project_intake(project)["dataset"]
                    self.assertEqual(snapshot["schemaVersion"], 6)
                    self.assertEqual(snapshot["timeRange"], effective)
                    root = project.root_dir / "data/ohlcv/1d"
                    self.assertEqual(dates(root / "SPY.csv", "timestamp"), spy[10:190])
                    self.assertEqual(
                        dates(root / "7203.T.csv", "timestamp"), tokyo[11:190]
                    )
                    availability = snapshot["availability"]
                    self.assertEqual(availability["eligibleFactorObservations"], 180)
                    self.assertEqual(availability["unionObservations"], 359)
                    variant = {
                        "actionId": "factor.variant",
                        "project": pid,
                        "params": {
                            "study": "ohlcv-factor-quality",
                            "newProject": "observed-h3",
                            "changes": {"horizon": 3},
                        },
                    }
                    fork = self.api("POST", "actions/preview", variant)
                    self.assertEqual(fork["request"]["horizon"], "3 completed 1d bars")
                    self.assertEqual(
                        fork["parameterSupport"]["groupsSupported"],
                        {
                            "supported": False,
                            "reason": "study.quantile-population",
                            "choices": [],
                        },
                    )
                    for change, reason in (
                        ({"quantiles": 3}, "study.quantile-population"),
                        (
                            {"predictionAssets": list(labels)},
                            "request.observed-bar-target",
                        ),
                    ):
                        with self.subTest(change=change):
                            status, error = self._request(
                                self.server,
                                "POST",
                                "/api/v1/actions/preview",
                                {
                                    **variant,
                                    "params": {**variant["params"], "changes": change},
                                },
                            )
                            self.assertEqual(status, 422, error)
                            self.assertIn(
                                reason, [i["code"] for i in error["error"]["issues"]]
                            )
