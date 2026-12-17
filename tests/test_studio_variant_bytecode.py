import base64
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from autoquant.studio.studio_actions import ActionError
from autoquant.studio.studio_variant import verify_target_files


class StudioVariantBytecodeTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.service = SimpleNamespace(root=root)
        self.target = root / "variant"
        self.factors = self.target / "factors"
        self.factors.mkdir(parents=True)
        source = b"def compute_factor(panel):\n    return panel['close']\n"
        (self.factors / "candidate.py").write_bytes(source)
        self.plan_files = {
            "factors/candidate.py": base64.b64encode(source).decode("ascii")
        }

    def test_import_cache_and_standalone_bytecode_do_not_block_resume(self):
        # Ignore ambient PYTHONDONTWRITEBYTECODE/PYTHONPYCACHEPREFIX for this import.
        subprocess.run(
            [sys.executable, "-E", "-S", "-c", "import candidate"],
            cwd=self.factors,
            check=True,
        )
        (bytecode,) = (self.factors / "__pycache__").glob("candidate.*.pyc")
        (self.factors / "candidate.pyc").write_bytes(bytecode.read_bytes())
        (bytecode.parent / "CACHEDIR.TAG").touch()

        verify_target_files(self.service, self.target, self.plan_files)

    def test_unrelated_extra_files_still_block_resume(self):
        for relative in (".DS_Store", "draft.pyc/notes.txt", "__pycache__"):
            with self.subTest(extra=relative):
                extra = self.factors / relative
                extra.parent.mkdir(exist_ok=True)
                extra.touch()
                try:
                    with self.assertRaises(ActionError) as refusal:
                        verify_target_files(self.service, self.target, self.plan_files)
                    self.assertEqual(refusal.exception.code, "studio.blocked")
                    self.assertIn(f"factors/{relative}", refusal.exception.message)
                finally:
                    extra.unlink()
