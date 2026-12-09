"""Pure contracts shared by Study parsing, intake, Factor execution and frozen evidence readers."""

import ast
import hashlib
import json
import re
from datetime import date
from pathlib import Path
from typing import NamedTuple

METHOD = "declared-cross-section-v1"
TABLE_PATH = "strategies/factor-cross-section.json"
TABLE_KIND = "autoquant-factor-cross-section-table"
MAX_TABLE_BYTES = 8 * 1024 * 1024
STATUS_REASONS = ("suspended", "special-treatment", "limit-locked")
EXCLUSIONS = (*STATUS_REASONS, "newly-listed", "one-price-bar")
TEXT = {"type": "string", "minLength": 1}
NAME = {"type": "string", "pattern": "^[a-z0-9][a-z0-9-]{0,31}$"}
DAY = {"type": "string", "format": "date", "pattern": r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$"}


class Issue(NamedTuple):
    path: str
    code: str
    message: str

    def to_dict(self):
        return self._asdict()


def _object(properties, required=None):
    return {
        "type": "object",
        "properties": properties,
        "additionalProperties": False,
        "required": list(properties if required is None else required),
    }


def _map(key, value):
    return {"type": "object", "propertyNames": key, "additionalProperties": value}


SPAN = _object({"start": DAY, "end": DAY})
ROW = {"asset": TEXT, "from": DAY, "to": DAY}
ROWS = {"type": "array", "items": _object(ROW), "maxItems": 100_000}
MEMBERS = _object(
    {
        "members": ROWS,
        "coverage": SPAN,
        "snapshotDates": {
            "type": "array",
            "items": DAY,
            "minItems": 1,
            "uniqueItems": True,
        },
    },
    ["members"],
)
STATUS = _object(
    {"intervals": {**ROWS, "minItems": 1}, "coverage": SPAN}, ["intervals"]
)
GROUPS = _object(
    {
        "labels": {
            **ROWS,
            "items": _object(
                {
                    **ROW,
                    "label": {
                        "type": "string",
                        "pattern": "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$",
                    },
                }
            ),
        },
        "coverage": SPAN,
        "asOf": DAY,
    },
    ["labels"],
)
TABLE_JSON_SCHEMA = {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    **_object(
        {
            "schemaVersion": {"type": "integer", "const": 1},
            "kind": {"const": TABLE_KIND},
            "name": TEXT,
            "source": _object(
                {"name": TEXT, "retrievedAt": DAY, "sourceUri": TEXT, "terms": TEXT}
            ),
            "coverage": SPAN,
            "universes": _map(NAME, MEMBERS),
            "status": _map({"enum": list(STATUS_REASONS)}, STATUS),
            "groups": _map(NAME, GROUPS),
            "listed": _map(TEXT, DAY),
        },
        ["schemaVersion", "kind", "name", "source", "coverage"],
    ),
    "anyOf": [
        {"required": [key]} for key in ("universes", "status", "listed", "groups")
    ],
}
DECLARATION_JSON_SCHEMA = _object(
    {
        "method": {"const": METHOD},
        "table": _object(
            {
                "path": {"const": TABLE_PATH},
                "sha256": {"type": "string", "pattern": "^[a-f0-9]{64}$"},
            }
        ),
        "universe": _object(
            {
                "name": NAME,
                "coverage": {"enum": ["complete", "partial"]},
                "membership": {"enum": ["constant-in-window", "changes-in-window"]},
            }
        ),
        "exclude": {
            "type": "array",
            "minItems": 1,
            "uniqueItems": True,
            "items": {"enum": list(EXCLUSIONS)},
        },
        "min_listed_days": {"type": "integer", "enum": [30, 60, 90, 180, 365]},
        "winsorize_tail_bps": {"type": "integer", "enum": [100, 250, 500]},
        "neutralize": _object({"groups": NAME}),
    },
    ["method"],
)


def _shape(value, spec, path):
    """Check the closed subset of JSON Schema used by the two wire shapes."""
    kind = spec.get("type")

    def expected(constraint):
        return Issue(path, "schema.choice", f"Invalid {path}; expected {constraint}.")

    if (
        kind
        and type(value)
        is not {"object": dict, "array": list, "integer": int, "string": str}[kind]
    ):
        return expected(kind)
    if "const" in spec and value != spec["const"]:
        return expected(repr(spec["const"]))
    if "enum" in spec and value not in spec["enum"]:
        return expected(f"one of {spec['enum']}")
    if kind == "string":
        if re.search(r"[\ud800-\udfff]", value):
            return Issue(path, "schema.choice", "Text must be encodable as UTF-8.")
        if len(value) < spec.get("minLength", 0):
            return expected("non-empty text")
        if "pattern" in spec and not re.fullmatch(spec["pattern"], value):
            if spec.get("format") == "date":
                return expected("a date in YYYY-MM-DD format")
            return expected(f"text matching {spec['pattern']}")
        if spec.get("format") == "date":
            try:
                date.fromisoformat(value)
            except ValueError:
                return expected("a valid calendar date in YYYY-MM-DD format")
    if kind == "object":
        for key in spec.get("required", ()):
            if key not in value:
                return Issue(
                    f"{path}/{key}", "schema.missing", f"Missing required field: {key}."
                )
        for key, item in value.items():
            field = f"{path}/{key}"
            if "propertyNames" in spec and (
                error := _shape(key, spec["propertyNames"], field)
            ):
                return error
            child = spec.get("properties", {}).get(key, spec["additionalProperties"])
            if child is False:
                return Issue(field, "schema.unknown", f"Unknown field: {key}.")
            if error := _shape(item, child, field):
                return error
        if "anyOf" in spec and not any(
            set(s["required"]) <= value.keys() for s in spec["anyOf"]
        ):
            return Issue(
                path, "schema.missing", "The table must contain a data section."
            )
    if kind == "array":
        if len(value) < spec.get("minItems", 0):
            return expected(f"a minimum item count of {spec['minItems']}")
        if "maxItems" in spec and len(value) > spec["maxItems"]:
            return expected(f"at most {spec['maxItems']} items")
        for i, item in enumerate(value):
            if error := _shape(item, spec["items"], f"{path}/{i}"):
                return error
        if spec.get("uniqueItems") and len(set(value)) != len(value):
            return expected("unique items")
    return None


def declaration_issues(raw):
    path = "judge/cross_section"
    if raw == {}:
        return [
            Issue(
                path,
                "schema.choice",
                "Omit the key rather than declaring an empty object.",
            )
        ]
    if error := _shape(raw, DECLARATION_JSON_SCHEMA, path):
        return [error]
    if not raw.keys() - {"method", "table"}:
        return [
            Issue(
                path,
                "study.cross-section-empty",
                "A declaration must change evaluation.",
            )
        ]
    exclusions = raw.get("exclude", [])
    if sorted(exclusions) != exclusions:
        return [Issue(path + "/exclude", "schema.choice", "Exclusions must be sorted.")]
    needs_table = bool(
        raw.keys() & {"universe", "neutralize"} or set(exclusions) - {"one-price-bar"}
    )
    if needs_table != ("table" in raw):
        return [
            Issue(
                path + "/table",
                "study.cross-section-table",
                "Declare a table exactly when a rule uses one.",
            )
        ]
    if ("min_listed_days" in raw) != ("newly-listed" in exclusions):
        return [
            Issue(
                path + "/min_listed_days",
                "study.cross-section-listed-days",
                "Declare min_listed_days exactly with newly-listed.",
            )
        ]
    return []


def _wire(value):
    return (
        json.dumps(
            value,
            sort_keys=True,
            ensure_ascii=False,
            allow_nan=False,
            separators=(",", ":"),
        )
        + "\n"
    ).encode("utf-8")


def _unique_object(pairs):
    obj = dict(pairs)
    if len(pairs) != len(obj):
        raise ValueError("Duplicate JSON object key.")
    return obj


def _decode(raw):
    if len(raw) > MAX_TABLE_BYTES:
        raise ValueError("Table exceeds 8 MiB.")
    return json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_object)


def _validated_table(raw):
    """Return the decoded object and issues without hashing or normalizing file bytes."""
    from autoquant.data.cross_section_table import interval_error

    code = "intake.cross-section-table"
    try:
        if isinstance(raw, bytes):
            raw = _decode(raw)
        elif len(_wire(raw)) > MAX_TABLE_BYTES:
            raise ValueError("Table exceeds 8 MiB.")
        if issue := _shape(raw, TABLE_JSON_SCHEMA, "table"):
            return None, [Issue(issue.path, code, issue.message)]
        if error := interval_error(raw):
            return None, [Issue("table/" + error[0], code, error[1])]
    except (ValueError, TypeError, RecursionError) as exc:
        return None, [Issue("table", code, str(exc))]
    return raw, []


def table_issues(raw):
    """Validate exact file bytes or an in-memory JSON object; never repair row order."""
    return _validated_table(raw)[1]


def canonical_table_bytes(raw):
    """Sort rows without modifying the caller; refuse invalid facts, then write UTF-8/LF."""
    from autoquant.data.cross_section_table import SECTIONS, interval_error

    data = _decode(raw) if isinstance(raw, bytes) else raw
    if error := _shape(data, TABLE_JSON_SCHEMA, "table"):
        raise ValueError(error.message)
    data = data.copy()
    for kind, key in SECTIONS.items():
        if kind in data:
            data[kind] = {
                name: {
                    **section,
                    key: sorted(
                        section[key], key=lambda row: (row["asset"], row["from"])
                    ),
                }
                for name, section in data[kind].items()
            }
    if error := interval_error(data):
        raise ValueError(f"{error[0]}: {error[1]}")
    result = _wire(data)
    if len(result) > MAX_TABLE_BYTES:
        raise ValueError("Table exceeds 8 MiB.")
    return result


def derived_membership(table, universe, window):
    from autoquant.data.cross_section_table import intersects

    for row in table["universes"][universe]["members"]:
        if intersects(row, window) and (
            row["from"] > window["start"] or row["to"] < window["end"]
        ):
            return "changes-in-window"
    return "constant-in-window"


def binding_issues(
    declaration,
    table,
    window,
    dataset_assets,
    prediction_assets,
    claim,
    mode,
    *,
    allow_static_universe=None,
):
    """Bind exact table bytes (or None) and asset -> in-window observation counts.

    Supply the claim and mode strings. Creation passes its consent flag (False by
    default at the CLI); replay omits it and verifies the stored membership instead.
    """
    from autoquant.data.cross_section_table import SECTIONS, intersects

    errors = declaration_issues(declaration)
    if errors:
        return errors

    def refuse(field, suffix, message):
        errors.append(
            Issue(
                "judge/cross_section/" + field,
                "intake.cross-section-" + suffix,
                message,
            )
        )

    predictions = set(prediction_assets)
    if mode != "cross-sectional" or len(predictions) < 4:
        refuse(
            "method",
            "mode",
            "Cross-sectional evaluation needs at least four prediction assets.",
        )
    if claim == "known-style-validation" and declaration.keys() & {
        "neutralize",
        "winsorize_tail_bps",
    }:
        refuse(
            "method",
            "claim",
            "Known-style validation does not permit score transforms.",
        )
    if "table" not in declaration:
        if table is not None:
            refuse("table", "table", "Unexpected table for a table-free declaration.")
        return errors
    if not isinstance(table, bytes):
        refuse("table", "table", "Binding needs the exact bytes of the declared table.")
        return errors
    if hashlib.sha256(table).hexdigest() != declaration["table"]["sha256"]:
        refuse(
            "table/sha256",
            "hash",
            "The supplied table bytes do not match the declared SHA-256.",
        )
        return errors
    data, issues = _validated_table(table)
    if issues:
        return errors + issues
    if _wire(data) != table:
        refuse(
            "table",
            "table",
            "The bound table must use canonical JSON bytes; supply the draft to aq project intake --cross-section-table.",
        )
        return errors
    exclude = declaration.get("exclude", ())
    selected = [("status", r) for r in STATUS_REASONS if r in exclude]
    if "universe" in declaration:
        selected.append(("universes", declaration["universe"]["name"]))
    if "neutralize" in declaration:
        selected.append(("groups", declaration["neutralize"]["groups"]))
    if "newly-listed" in exclude:
        if "listed" not in data:
            refuse("exclude", "table", "Missing declared listing dates section.")
        elif not dataset_assets.keys() & data["listed"].keys():
            refuse("exclude", "symbols", "No dataset asset matches a listed asset.")
    for kind, name in selected:
        field = {
            "status": "exclude",
            "groups": "neutralize/groups",
            "universes": "universe/name",
        }[kind]
        section = data.get(kind, {}).get(name)
        if section is None:
            refuse(field, "table", f"Missing {kind}/{name}.")
            continue
        span = section.get("coverage", data["coverage"])
        if window["start"] < span["start"] or window["end"] > span["end"]:
            refuse(field, "window", f"{kind}/{name} does not cover the Study window.")
            continue
        rows = section[SECTIONS[kind]]
        if not any(row["asset"] in dataset_assets for row in rows):
            refuse(field, "symbols", f"No dataset asset matches {kind}/{name}.")
        if kind == "universes":
            assets = {row["asset"] for row in rows if intersects(row, window)}
            if absent := sorted(predictions - assets):
                refuse(
                    field,
                    "symbols",
                    f"Prediction assets without a membership interval: {absent}.",
                )
            if declaration["universe"]["coverage"] == "complete":
                missing = sorted(assets - dataset_assets.keys())
                short = sorted(
                    a for a in assets & dataset_assets.keys() if dataset_assets[a] < 120
                )
                if missing or short:
                    refuse(
                        "universe/coverage",
                        "coverage",
                        f"Complete coverage: {len(missing)} missing members {missing}; {len(short)} under 120 in-window rows {short}.",
                    )
            membership = derived_membership(data, name, window)
            if declaration["universe"]["membership"] != membership:
                refuse(
                    "universe/membership",
                    "membership",
                    f"The table implies {membership}.",
                )
            if membership == "constant-in-window" and allow_static_universe is False:
                refuse(
                    "universe/membership",
                    "static",
                    "Constant membership requires --allow-static-universe.",
                )
    return errors


def interval_index(table):
    from autoquant.data.cross_section_table import IntervalIndex

    return IntervalIndex(table)


def preview_counts(
    table, window, observations, *, min_listed_days=None, one_price_dates=None
):
    """Count independent rules on asset -> observed dates, not their union.

    one_price_dates contains only exact high == low observations. Omit it if
    OHLC was not inspected; an empty mapping reports a measured zero instead.
    """
    from autoquant.data.cross_section_table import preview

    return preview(table or {}, window, observations, min_listed_days, one_price_dates)


def breadth_issue(
    declaration, table, window, observations, prediction_assets, quantiles, horizons
):
    """Use the full dataset timeline; never require candidate values or exit pairs."""
    from autoquant.data.cross_section_table import qualifying_counts

    counts = qualifying_counts(
        declaration, table, observations, prediction_assets, window
    )
    n, h = len(counts), max(horizons)
    cuts = (0, int(n * 0.60), int(n * 0.80), n)
    for name, start, stop in zip(("train", "validation", "test"), cuts, cuts[1:]):
        bars = sum(counts[i] >= max(4, quantiles) for i in range(start, stop - h))
        if bars < 20 + h:
            return Issue(
                "judge/cross_section",
                "intake.cross-section-breadth",
                f"{name}: {bars} qualifying bars after purging {h}; need {20 + h}. judge.population applies to every split including test, every diagnostic horizon, and both rank and Pearson IC.",
            )
    return None


def judge_supports(path):
    # Vendored Judges import the pre-layout alias path; new ones may
    # import the subpackage path. Both name the same module.
    modules = {
        "autoquant.factor_cross_section",
        "autoquant.factor.factor_cross_section",
    }
    try:
        tree = ast.parse(Path(path).read_bytes())
    except (OSError, SyntaxError, ValueError):
        return False
    for node in ast.walk(tree):
        if isinstance(node, ast.Import) and any(
            alias.name in modules for alias in node.names
        ):
            return True
        if (
            isinstance(node, ast.ImportFrom)
            and node.level == 0
            and (
                node.module in modules
                or (
                    node.module in ("autoquant", "autoquant.factor")
                    and any(a.name == "factor_cross_section" for a in node.names)
                )
            )
        ):
            return True
    return False


def echo_issue(study_block, normalized):
    """Compare the optional declaration itself with normalized, pre-manifest Judge output."""
    metrics = normalized["metrics"]
    artifacts = normalized["artifacts"]
    kind, path = "factor-cross-section", "factor-cross-section.json"
    if study_block is None:
        if "factor_cross_section" in metrics or any(
            a["kind"] == kind or a["path"] == path for a in artifacts
        ):
            return Issue(
                "metrics/factor_cross_section",
                "judge.cross-section-unexpected",
                "Undeclared Study emitted cross-section evidence.",
            )
    elif normalized["status"] == "succeeded":
        echo = metrics.get("factor_cross_section")
        try:
            declared = _wire(echo.get("declared")) if isinstance(echo, dict) else None
        except (TypeError, ValueError, RecursionError):
            declared = None
        if declared != _wire(study_block) or not any(
            a["kind"] == kind and a["path"] == path for a in artifacts
        ):
            return Issue(
                "metrics/factor_cross_section",
                "judge.cross-section-not-applied",
                "A successful Judge must echo the exact declaration and list its accounting artifact.",
            )
    return None


def protocol_freeze_issue(first_study, new_study):
    for parent, key in (("judge", "cross_section"), ("dataset", "time_range")):
        if _wire(first_study[parent].get(key)) != _wire(new_study[parent].get(key)):
            return Issue(
                f"{parent}/{key}",
                "run.study-protocol-changed",
                "The first recorded Run fixes the declaration and window; create a new Study.",
            )
    return None
