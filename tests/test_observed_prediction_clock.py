from pathlib import Path
import json
import tempfile
import unittest

from autoquant.data.intake import (
    finalize_project_intake,
    load_project_intake,
    prepare_project_intake,
)
from autoquant.core.studies import hash_file, load_study
from autoquant.core.templates import OHLCV_STUDY_ID
from autoquant.core.workspace import (
    AutoQuantValidationError,
    create_project,
    initialize_workspace,
)
from tests.intake_helpers import write_observed_intraday_inputs


class ObservedPredictionClockTests(unittest.TestCase):
    def test_only_new_observed_bindings_use_the_selected_factor_clock(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            req, pkg = write_observed_intraday_inputs(root)
            request = json.loads(req.read_bytes())
            request["factorPolicy"]["predictionAssets"] = ["DX-Y.NYB"]
            req.write_text(json.dumps(request), encoding="utf-8")
            prepared = prepare_project_intake(req, pkg, "ohlcv-factor-lab")
            project = create_project(
                initialize_workspace(root / "ws").root_dir,
                "clock",
                template=prepared.template,
                template_intake=prepared,
            )
            bound = load_project_intake(project)
            snapshot = bound["dataset"]
            availability = snapshot["availability"]
            self.assertEqual(availability["eligibleFactorObservations"], 420)
            self.assertEqual(availability["predictionAsset"], "DX-Y.NYB")
            self.assertEqual(bound["request"]["assets"], request["assets"])
            path = project.root_dir / bound["manifest"]["datasetSnapshotPath"]

            def bind_fixture():
                # Construct a self-consistent intake identity so that verification
                # checks the availability claim, not merely the manifest digest.
                path.write_text(json.dumps(snapshot), encoding="utf-8")
                finalize_project_intake(
                    project,
                    prepared,
                    load_study(project, OHLCV_STUDY_ID),
                    hash_file(path),
                )

            availability["eligibleFactorObservations"] = 395
            bind_fixture()
            with self.assertRaises(AutoQuantValidationError) as bad_count:
                load_project_intake(project)
            self.assertIn(
                "intake.snapshot-availability",
                {x.code for x in bad_count.exception.issues},
            )
            availability["predictionAsset"] = "GC=F"
            bind_fixture()
            with self.assertRaises(AutoQuantValidationError) as bad_target:
                load_project_intake(project)
            self.assertIn(
                "intake.snapshot-availability",
                {x.code for x in bad_target.exception.issues},
            )
            del availability["predictionAsset"]
            bind_fixture()
            original = path.read_bytes()
            legacy = load_project_intake(project)
            self.assertEqual(
                legacy["dataset"]["availability"]["eligibleFactorObservations"], 395
            )
            self.assertEqual(path.read_bytes(), original)
