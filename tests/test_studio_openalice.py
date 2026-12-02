from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from autoquant.studio_openalice import OPENALICE_DEFAULT_WEB_PORT, openalice_handoff


def _write(path: Path, payload: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload), encoding="utf-8")


class OpenAliceHandoffTests(unittest.TestCase):
    def test_default_port_and_landing_page_without_settings(self) -> None:
        with tempfile.TemporaryDirectory() as home:
            link = openalice_handoff({"OPENALICE_HOME": home})
        self.assertEqual(
            link["url"], f"http://127.0.0.1:{OPENALICE_DEFAULT_WEB_PORT}/auto-quant"
        )
        self.assertEqual(link["originSource"], "default-port")
        self.assertIsNone(link["workspaceId"])
        self.assertEqual(link["kind"], "autoquant-studio-openalice-handoff")

    def test_configured_port_and_default_desk(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            home = Path(raw)
            _write(home / "data" / "config" / "ports.json", {"web": 3005})
            _write(
                home / "data" / "preferences.json",
                {"autoQuant": {"defaultWorkspaceId": "aq main"}},
            )
            link = openalice_handoff({"OPENALICE_HOME": raw})
        self.assertEqual(
            link["url"], "http://127.0.0.1:3005/auto-quant/workspaces/aq%20main"
        )
        self.assertEqual(link["originSource"], "configured-port")
        self.assertEqual(link["workspaceId"], "aq main")

    def test_explicit_loopback_origin_wins_and_others_are_refused(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            home = Path(raw)
            _write(home / "data" / "config" / "ports.json", {"web": 3005})
            link = openalice_handoff(
                {"OPENALICE_HOME": raw, "AQ_OPENALICE_URL": "http://localhost:4000/"}
            )
            self.assertEqual(link["url"], "http://localhost:4000/auto-quant")
            self.assertEqual(link["originSource"], "environment")
            for refused in (
                "https://example.com",
                "http://127.0.0.1:4000/chat",
                "file:///x",
                "http://127.0.0.1:4000/?a=1",
            ):
                fallback = openalice_handoff(
                    {"OPENALICE_HOME": raw, "AQ_OPENALICE_URL": refused}
                )
                self.assertEqual(
                    fallback["url"], "http://127.0.0.1:3005/auto-quant", refused
                )

    def test_damaged_settings_fall_back_quietly(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            home = Path(raw)
            (home / "data" / "config").mkdir(parents=True)
            (home / "data" / "config" / "ports.json").write_text(
                "not json", encoding="utf-8"
            )
            _write(
                home / "data" / "preferences.json",
                {"autoQuant": {"defaultWorkspaceId": True}},
            )
            unreadable = openalice_handoff({"OPENALICE_HOME": raw})
            _write(home / "data" / "config" / "ports.json", {"web": True})
            wrong_type = openalice_handoff({"OPENALICE_HOME": raw})
        for link in (unreadable, wrong_type):
            self.assertEqual(
                link["url"],
                f"http://127.0.0.1:{OPENALICE_DEFAULT_WEB_PORT}/auto-quant",
            )
            self.assertEqual(link["originSource"], "default-port")


if __name__ == "__main__":
    unittest.main()
