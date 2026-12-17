"""Strict construction in the job child, followed by the ordinary gated CLI start."""

import base64
from dataclasses import dataclass, replace
import json
from pathlib import Path
import re
import sys
import tempfile
from types import SimpleNamespace

from autoquant.cli.cli import main
from autoquant.studio.studio_variant import RECEIPT, prepare_inputs, resumable_target
from autoquant.studio.studio_ideas import safe_path
from autoquant.core.studies import hash_bytes, hash_file, hash_json
from autoquant.core.workspace import create_project, confined_path
from autoquant.core.templates import OHLCV_STUDY_ID


@dataclass
class CandidateSeed:
    files: dict
    identity: str

    def apply(self, project):
        # Only the fresh Factor template's editable closure can be replaced.
        for f in (project.root_dir / "factors").rglob("*"):
            if (
                f.is_file()
                and f.relative_to(project.root_dir).as_posix() not in self.files
            ):
                f.unlink()
        for relative, data in self.files.items():
            target = confined_path(
                project.root_dir / "factors",
                Path(relative).relative_to("factors").as_posix(),
                "factor source",
            )
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(base64.b64decode(data, validate=True))
        # Publish the digest with the staged Project, never the encoded source plan.
        (project.root_dir / RECEIPT).write_text(self.identity, encoding="ascii")


def execute(root, key):
    service = SimpleNamespace(root=Path(root).resolve())
    if not re.fullmatch("[a-f0-9]{64}", key):
        raise ValueError("Invalid variant identity")
    plan = json.loads(
        safe_path(service, f".autoquant/variant-inputs/{key}.json").read_bytes()
    )
    if hash_json(plan) != key:
        raise ValueError("Inputs changed; preview again")
    manifest = safe_path(service, plan["package"])
    for a in json.loads(manifest.read_bytes())["assets"]:
        safe_path(service, str(manifest.parent / a["path"]))
    if table := plan["section"].get("cross_section_table"):
        safe_path(service, table)
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "request.json"
        path.write_text(json.dumps(plan["request"]), encoding="utf-8")
        prepared = prepare_inputs(plan, path)
    if (
        hash_file(manifest) != plan["packageHash"]
        or {a.symbol: a.source_hash for a in prepared.assets} != plan["assetHashes"]
        or (hash_bytes(prepared.table_bytes) if prepared.table_bytes else "")
        != plan["tableHash"]
    ):
        raise ValueError("Inputs changed; preview again")
    p = resumable_target(service, plan, plan["identity"])
    if (p is not None) != plan["resume"]:
        raise ValueError("Inputs changed; preview again")
    if p is None:
        p = create_project(
            root,
            plan["project"],
            name=plan["request"]["title"],
            description=plan["request"]["question"],
            template="ohlcv-factor-lab",
            template_intake=replace(
                prepared,
                factor_seed=CandidateSeed(plan["files"], plan["identity"]),
                bind_factor_cost=plan["bindCost"],
            ),
        )
    if plan["intakeOnly"]:
        # Declaration is caller-owned. Do not start even if the live gate changes.
        return 0
    return main(
        [
            "session",
            "start",
            str(root),
            "--project",
            p.manifest.id,
            "--study",
            OHLCV_STUDY_ID,
            *(["--confirm-trial"] if plan["confirmTrial"] else []),
            "--json",
        ]
    )


if __name__ == "__main__":
    raise SystemExit(execute(*sys.argv[1:]))
