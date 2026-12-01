"""Where the Studio assistant hands off to OpenAlice.

The assistant is OpenAlice: AutoQuant is one of its tools, and OpenAlice owns
the conversation, approvals and Inbox. OpenAlice publishes no API for another
local app to converse through, so Studio only builds a link into OpenAlice's
own AutoQuant surface. When OpenAlice already hosts Studio the conversation
sits beside the Studio frame, and the hosted Studio shows no assistant.

Discovery is read-only and local: an explicit ``AQ_OPENALICE_URL`` origin, else
the web port in ``<OPENALICE_HOME>/data/config/ports.json``, else OpenAlice's
default port. The AutoQuant desk comes from ``autoQuant.defaultWorkspaceId`` in
``<OPENALICE_HOME>/data/preferences.json``; without it the link opens the
AutoQuant landing page. Nothing here contacts OpenAlice or reads credentials.
"""

from __future__ import annotations

import json
import os
from collections.abc import Mapping
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlsplit

OPENALICE_URL_ENV = "AQ_OPENALICE_URL"
OPENALICE_HOME_ENV = "OPENALICE_HOME"
OPENALICE_DEFAULT_WEB_PORT = 47331
OPENALICE_HANDOFF_PATH = "/api/v1/openalice"
_LOOPBACK = {"127.0.0.1", "localhost", "::1"}


def _read_json(path: Path) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _explicit_origin(value: str | None) -> str | None:
    if not value:
        return None
    parts = urlsplit(value.strip())
    if parts.scheme not in {"http", "https"} or (parts.hostname or "") not in _LOOPBACK:
        return None
    if parts.path not in {"", "/"} or parts.query or parts.fragment:
        return None
    return f"{parts.scheme}://{parts.netloc}"


def _configured_port(home: Path) -> int | None:
    ports = _read_json(home / "data" / "config" / "ports.json")
    web = ports.get("web") if isinstance(ports, dict) else None
    return (
        web
        if isinstance(web, int) and not isinstance(web, bool) and 0 < web < 65536
        else None
    )


def _desk(home: Path) -> str | None:
    preferences = _read_json(home / "data" / "preferences.json")
    auto_quant = preferences.get("autoQuant") if isinstance(preferences, dict) else None
    desk = (
        auto_quant.get("defaultWorkspaceId") if isinstance(auto_quant, dict) else None
    )
    return desk if isinstance(desk, str) and desk.strip() else None


def openalice_handoff(environ: Mapping[str, str] | None = None) -> dict[str, Any]:
    """The link the Studio assistant opens into OpenAlice's AutoQuant surface."""

    environment = os.environ if environ is None else environ
    home = Path(environment.get(OPENALICE_HOME_ENV) or Path.home() / ".openalice")
    origin = _explicit_origin(environment.get(OPENALICE_URL_ENV))
    origin_source = "environment" if origin else None
    if origin is None:
        port = _configured_port(home)
        origin = f"http://127.0.0.1:{port or OPENALICE_DEFAULT_WEB_PORT}"
        origin_source = "configured-port" if port else "default-port"
    desk = _desk(home)
    path = f"/auto-quant/workspaces/{quote(desk, safe='')}" if desk else "/auto-quant"
    return {
        "schemaVersion": 1,
        "kind": "autoquant-studio-openalice-handoff",
        "url": origin + path,
        "originSource": origin_source,
        "workspaceId": desk,
    }
