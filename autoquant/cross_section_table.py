"""Daily interval operations on shape-checked caller tables. Dates are inclusive."""

from bisect import bisect_left, bisect_right
from collections import Counter
from datetime import date


SECTIONS = {"universes": "members", "status": "intervals", "groups": "labels"}


def sections(table):
    for kind, key in SECTIONS.items():
        for name, section in table.get(kind, {}).items():
            yield kind, name, section.get("coverage", table["coverage"]), section[key]


def interval_error(table):
    """Return the first (field path, explanation) after structural validation."""
    coverage = table["coverage"]
    if coverage["start"] > coverage["end"]:
        return "coverage", "Coverage start exceeds end."
    count = 0
    for kind, name, span, rows in sections(table):
        path = f"{kind}/{name}"
        if not coverage["start"] <= span["start"] <= span["end"] <= coverage["end"]:
            return path + "/coverage", "Section coverage must be inside table coverage."
        count += len(rows)
        if count > 100_000:
            return path, "The table exceeds 100,000 intervals."
        snapshots = table[kind][name].get("snapshotDates")
        if snapshots is not None:
            if snapshots != sorted(set(snapshots)) or not (
                span["start"] <= snapshots[0] <= snapshots[-1] <= span["end"]
            ):
                return (
                    path + "/snapshotDates",
                    "Expected increasing snapshot dates inside section coverage.",
                )
            starts = set(snapshots)
            ends = {date.fromisoformat(s).toordinal() - 1 for s in snapshots}
            ends.add(date.fromisoformat(span["end"]).toordinal())
        previous_asset, previous_end, previous_label = None, 0, None
        for i, row in enumerate(rows):
            asset, start, end = row["asset"], row["from"], row["to"]
            field = f"{path}/{SECTIONS[kind]}/{i}"
            if not span["start"] <= start <= end <= span["end"]:
                return field, "Expected a closed interval inside section coverage."
            last = date.fromisoformat(end).toordinal()
            if snapshots is not None and (start not in starts or last not in ends):
                return field, "Membership must follow the dated snapshot boundaries."
            if previous_asset is not None and asset < previous_asset:
                return field, "Intervals must be sorted by asset and start date."
            label = row.get("label")
            if asset == previous_asset:
                first = date.fromisoformat(start).toordinal()
                if first <= previous_end:
                    return (
                        field,
                        "Same-asset intervals must be ordered and non-overlapping.",
                    )
                if first == previous_end + 1 and label == previous_label:
                    return field, "Merge touching intervals that state the same fact."
            previous_asset, previous_end, previous_label = asset, last, label
    return None


def intersects(row, window):
    return row["from"] <= window["end"] and window["start"] <= row["to"]


class IntervalIndex:
    """Look up (section kind, selector, asset, ISO day) without scanning rows."""

    def __init__(self, table):
        self.sections = {}
        for kind, name, _, rows in sections(table):
            assets = self.sections[kind, name] = {}
            for row in rows:
                key = row["asset"]
                if key not in assets:
                    assets[key] = ([], [], [])
                starts, ends, values = assets[key]
                starts.append(row["from"])
                ends.append(row["to"])
                values.append(row.get("label", True))

    def lookup(self, kind, name, asset, day):
        """Return the active label or True; an uncovered asset-date returns None."""
        intervals = self.sections[kind, name].get(asset)
        if intervals:
            starts, ends, values = intervals
            i = bisect_right(starts, day) - 1
            if i >= 0 and day <= ends[i]:
                return values[i]
        return None


def preview(table, window, observations, min_listed_days, one_price_dates):
    """observations maps every package asset (including empty histories) to its observed ISO days."""
    dates = {
        a: {d for d in days if window["start"] <= d <= window["end"]}
        for a, days in observations.items()
    }
    timeline = sorted(set().union(*dates.values()))
    index = IntervalIndex(table)
    result = {kind: {} for kind in SECTIONS}
    for kind, name, span, rows in sections(table):
        active = [r for r in rows if intersects(r, window)]
        matched = {r["asset"] for r in rows} & dates.keys()
        hits = cells = 0
        group_sizes = Counter()
        for asset, days in dates.items():
            for day in days:
                if span["start"] <= day <= span["end"]:
                    value = index.lookup(kind, name, asset, day)
                    hits += value is not None
                    if kind == "groups" and value is not None:
                        group_sizes[day, value] += 1
                    cells += 1
        data = result[kind][name] = {
            "coverage": span,
            "intervals": len(rows),
            "matchedAssets": sorted(matched),
            "changesInWindow": sum(
                window["start"] < r[key] < window["end"]
                for r in active
                for key in ("from", "to")
            ),
            "observedCellsRemoved": hits if kind == "status" else cells - hits,
        }
        if kind == "groups":
            data["observedCellsRemoved"] += sum(
                size == 1 for size in group_sizes.values()
            )
        if kind == "universes":
            # Count the same dataset dates the Judge can see, without inventing a calendar.
            member_days = Counter()
            for row in active:
                member_days[row["asset"]] += bisect_right(
                    timeline, row["to"]
                ) - bisect_left(timeline, row["from"])
            data["missingMembers"] = {
                a: n for a, n in member_days.items() if a not in dates
            }
            data["shortMembers"] = {
                a: n
                for a, n in member_days.items()
                if a in dates and len(dates[a]) < 120
            }
    rules = {
        reason: value["observedCellsRemoved"]
        for reason, value in result["status"].items()
    }
    if one_price_dates is not None:
        rules["one-price-bar"] = sum(
            len(days.intersection(one_price_dates.get(asset, ())))
            for asset, days in dates.items()
        )
    if min_listed_days is not None and "listed" in table:
        removed = 0
        for asset, days in dates.items():
            if asset not in table["listed"]:
                removed += len(days)
            else:
                first = (
                    date.fromisoformat(table["listed"][asset]).toordinal()
                    + min_listed_days
                )
                removed += sum(
                    date.fromisoformat(day).toordinal() < first for day in days
                )
        rules["newly-listed"] = removed
    result["exclusions"] = rules
    return result


def qualifying_counts(declaration, table, observations, prediction_assets, window):
    index = IntervalIndex(table) if table else None
    universe = declaration.get("universe", {}).get("name")
    groups = declaration.get("neutralize", {}).get("groups")
    excluded = declaration.get("exclude", ())
    reasons = [
        r for r in excluded if r in ("suspended", "special-treatment", "limit-locked")
    ]
    listed = (table or {}).get("listed", {})
    by_day = {}
    predictions = set(prediction_assets)
    for asset, days in observations.items():
        listed_on = listed.get(asset)
        eligible_from = (
            date.fromisoformat(listed_on).toordinal() + declaration["min_listed_days"]
            if listed_on and "newly-listed" in excluded
            else None
        )
        for day in days:
            if not window["start"] <= day <= window["end"]:
                continue
            counts = by_day.setdefault(day, {})
            if asset not in predictions or (
                universe and not index.lookup("universes", universe, asset, day)
            ):
                continue
            if any(index.lookup("status", r, asset, day) for r in reasons):
                continue
            if "newly-listed" in excluded and (
                eligible_from is None
                or date.fromisoformat(day).toordinal() < eligible_from
            ):
                continue
            label = index.lookup("groups", groups, asset, day) if groups else True
            if label is not None:
                counts[label] = counts.get(label, 0) + 1
    return [
        sum(n for n in by_day[d].values() if not groups or n >= 2)
        for d in sorted(by_day)
    ]
