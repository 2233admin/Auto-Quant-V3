"""Compose a caller's local interval and snapshot CSVs into one Factor table."""

import argparse
import csv
import json
from datetime import date, timedelta
from pathlib import Path, PureWindowsPath

from autoquant.cross_section_contract import TABLE_KIND, canonical_table_bytes


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"Duplicate key: {key}")
        result[key] = value
    return result


def fields(obj, required, optional=()):
    if not isinstance(obj, dict):
        raise ValueError(f"Expected an object with fields {sorted(required)}")
    missing = set(required) - obj.keys()
    extra = obj.keys() - set(required) - set(optional)
    if missing or extra:
        raise ValueError(
            f"Missing fields: {sorted(missing)}; unexpected: {sorted(extra)}"
        )


def csv_rows(root, filename, columns):
    if not isinstance(filename, str) or not filename:
        raise ValueError("Expected a CSV path relative to the manifest")
    path = Path(filename)
    if PureWindowsPath(filename).anchor or path.is_absolute() or ".." in path.parts:
        raise ValueError(f"Expected a local relative CSV path: {filename}")
    path = (root / path).resolve()
    if not path.is_relative_to(root):
        raise ValueError(f"CSV outside the manifest directory: {filename}")
    with path.open(encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle, strict=True)
        if sorted(reader.fieldnames or []) != sorted(columns):
            raise ValueError(f"{filename}: expected CSV fields {', '.join(columns)}")
        for row in reader:
            if None in row or not all(row.values()):
                raise ValueError(f"{filename}:{reader.line_num}: missing or extra cell")
            yield row


def snapshot_members(root, snapshots, coverage):
    if not isinstance(snapshots, dict) or not snapshots:
        raise ValueError("Expected at least one dated snapshot CSV")
    dates = sorted(snapshots)
    active = {}
    members = []
    for day in dates:
        parsed = date.fromisoformat(day)
        if parsed.isoformat() != day or not coverage["start"] <= day <= coverage["end"]:
            raise ValueError(f"Snapshot date outside coverage or not YYYY-MM-DD: {day}")
        current = set()
        for row in csv_rows(root, snapshots[day], ("asset",)):
            asset = row["asset"]
            if asset in current:
                raise ValueError(f"Duplicate member on {day}: {asset}")
            current.add(asset)
        for asset in active.keys() - current:
            members.append(
                {
                    "asset": asset,
                    "from": active.pop(asset),
                    "to": (parsed - timedelta(days=1)).isoformat(),
                }
            )
        for asset in current - active.keys():
            active[asset] = day
    members.extend(
        {"asset": asset, "from": start, "to": coverage["end"]}
        for asset, start in active.items()
    )
    return {"snapshotDates": dates, "members": members}


def compose(manifest_path):
    root = manifest_path.resolve().parent
    manifest = json.loads(
        manifest_path.read_text(encoding="utf-8-sig"), object_pairs_hook=unique_object
    )
    fields(
        manifest,
        ("name", "source", "coverage"),
        ("universes", "groups", "status", "listed"),
    )
    table = {**manifest, "schemaVersion": 1, "kind": TABLE_KIND}
    for kind, key in (
        ("universes", "members"),
        ("status", "intervals"),
        ("groups", "labels"),
    ):
        if kind not in manifest:
            continue
        if not isinstance(manifest[kind], dict):
            raise ValueError(f"{kind}: expected a map of named sections")
        table[kind] = {}
        for name, section in manifest[kind].items():
            if (
                kind == "universes"
                and isinstance(section, dict)
                and "snapshots" in section
            ):
                fields(section, ("snapshots",), ("coverage",))
                coverage = section.get("coverage", manifest["coverage"])
                fields(coverage, ("start", "end"))
                mapped = snapshot_members(root, section["snapshots"], coverage)
                first = mapped["snapshotDates"][0]
                if "coverage" in section and coverage["start"] != first:
                    raise ValueError(
                        "Explicit snapshot coverage must start on the first snapshot"
                    )
                if "coverage" in section or coverage["start"] != first:
                    mapped["coverage"] = {**coverage, "start": first}
            else:
                fields(
                    section,
                    (key,),
                    ("coverage", "asOf") if kind == "groups" else ("coverage",),
                )
                columns = (
                    ("asset", "from", "to", "label")
                    if kind == "groups"
                    else ("asset", "from", "to")
                )
                mapped = {**section, key: list(csv_rows(root, section[key], columns))}
            table[kind][name] = mapped
    if "listed" in manifest:
        table["listed"] = unique_object(
            (row["asset"], row["listed"])
            for row in csv_rows(root, manifest["listed"], ("asset", "listed"))
        )
    return canonical_table_bytes(table)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        data = compose(args.manifest)
        with args.output.open("xb") as handle:
            handle.write(data)
    except (ValueError, TypeError, OSError, csv.Error) as exc:
        parser.exit(1, f"Cannot compose table: {exc}\n")
    print(args.output)


if __name__ == "__main__":
    main()
