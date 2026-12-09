"""Candidate-facing panel contract, for both full and timestamp-prefix runs."""

import unittest
from itertools import count
from types import SimpleNamespace

import numpy as np
import pandas as pd

from autoquant.factor.factor_runtime import FactorRuntimeError, evaluate_factor


META = {
    "label": "Score",
    "role": "cross-sectional-score",
    "intervals": ["base"],
    "hypothesis": "Recent strength persists.",
}


def panel():
    # Ragged, non-alphabetic universe, timezone and masked extension column.
    ticks = pd.date_range("2024-01-01", periods=10, freq="h", tz="UTC")
    p = pd.DataFrame(
        {
            "asset": ["Z", "A"] * len(ticks),
            "timestamp": ticks.repeat(2),
            "close": np.arange(20, dtype="float32"),
            "age": pd.array([None, 1] * len(ticks), dtype="Int64"),
        }
    )
    return p.drop(index=[3, 8]).reset_index(drop=True)


def score(p):
    return p["close"]


def table(p):
    return score(p).to_frame("score")


def candidate(factor=score, components=table, metadata=None):
    return SimpleNamespace(
        compute_factor=factor,
        compute_factor_components=components,
        FACTOR_COMPONENTS={"score": META} if metadata is None else metadata,
    )


class CandidateRuntimeOracle(unittest.TestCase):
    def refused(self, code, module):
        p = panel()
        before = p.copy(deep=True)
        with self.assertRaises(FactorRuntimeError) as caught:
            evaluate_factor(module, p)
        self.assertEqual(caught.exception.code, "factor." + code)
        pd.testing.assert_frame_equal(p, before, check_exact=True)

    def test_full_and_prefix_inputs_outputs_and_order(self):
        p = panel()
        p.index.name = "row"
        ticks = p.timestamp.drop_duplicates().tolist()
        cuts = [ticks[i] for i in (5, 7, 8)]
        expected_inputs = [p, p] + [p.loc[p.timestamp <= cut] for cut in cuts]
        seen = {"factor": [], "components": []}

        def observe(kind, frame):
            inputs = seen[kind]
            self.assertIs(type(frame), pd.DataFrame)
            self.assertIs(type(frame["asset"]), pd.Series)
            pd.testing.assert_frame_equal(
                frame,
                expected_inputs[len(inputs)],
                check_index_type=True,
                check_column_type=True,
                check_exact=True,
            )
            inputs.append(frame)

        def factor(frame):
            observe("factor", frame)
            return frame["age"].rename("final")

        def components(frame):
            observe("components", frame)
            return pd.DataFrame({"z": frame["age"], "a": frame["close"]})

        e = evaluate_factor(candidate(factor, components, {"a": META, "z": META}), p)
        self.assertEqual(e.causality_cuts, tuple(map(str, cuts)))
        self.assertIs(e.panel, p)
        self.assertEqual([len(xs) for xs in seen.values()], [5, 5])
        # A callback can retain its mutable frame; it must not own the panel
        # or the already validated outputs after evaluate_factor returns.
        for xs in seen.values():
            for frame in xs:
                frame.loc[:, "close"] = -1.0
                frame.loc[:, "age"] = 42
        pd.testing.assert_frame_equal(p, panel().rename_axis("row"), check_exact=True)
        pd.testing.assert_series_equal(e.values, p.age.astype(float).rename("final"))
        c = e.components
        self.assertIsNotNone(c)
        pd.testing.assert_frame_equal(
            c.values,
            pd.DataFrame({"z": p.age.astype(float), "a": p.close.astype(float)}),
            check_exact=True,
        )
        self.assertEqual(list(c.metadata), ["a", "z"])
        self.assertEqual([d["id"] for d in c.declaration()], ["z", "a"])
        self.assertEqual(
            list(c.declaration()[0]), ["id", "label", "role", "intervals", "hypothesis"]
        )

    def test_in_place_writes_even_only_on_a_prefix(self):
        def change_cell(p):
            p.loc[p.index[0], "close"] = 99

        def change_mask(p):
            p.loc[p.index[0], "age"] = 7

        def add_column(p):
            p["new"] = 1

        def change_dtype(p):
            p["close"] = p.close.astype("float64")

        for mutation in [change_cell, change_mask, add_column, change_dtype]:
            for prefix_only in [False, True]:

                def mutate(p):
                    if not prefix_only or len(p) < 18:
                        mutation(p)
                    return score(p)

                with self.subTest(mutation=mutation.__name__, prefix_only=prefix_only):
                    self.refused("mutation", candidate(factor=mutate))
                    self.refused(
                        "components-mutation",
                        candidate(components=lambda p: mutate(p).to_frame("score")),
                    )

    def test_full_panel_is_not_a_private_mutation_snapshot(self):
        # A caller can already hold the full panel. Changing both it and the
        # callback input identically must not defeat the mutation check.
        for component in (False, True):
            original = panel()

            def mutate(frame):
                original.loc[0, "close"] = 123
                frame.loc[0, "close"] = 123
                return table(frame) if component else score(frame)

            module = (
                candidate(components=mutate) if component else candidate(factor=mutate)
            )
            with (
                self.subTest(component=component),
                self.assertRaises(FactorRuntimeError) as caught,
            ):
                evaluate_factor(module, original)
            self.assertEqual(
                caught.exception.code,
                "factor.components-mutation" if component else "factor.mutation",
            )

    def test_short_panel_rechecks_the_all_rows_prefix(self):
        p = panel().iloc[:2].copy()
        full_prefix = p.loc[p.timestamp <= p.timestamp.iloc[-1]]
        calls = []

        def callback(frame):
            expected = p if len(calls) < 2 else full_prefix
            pd.testing.assert_frame_equal(frame, expected, check_index_type=True)
            calls.append(len(frame))
            return score(frame)

        e = evaluate_factor(SimpleNamespace(compute_factor=callback), p)
        self.assertIsNone(e.components)
        self.assertEqual(calls, [2, 2, 2])
        self.assertEqual(e.causality_cuts, (str(p.timestamp.iloc[0]),))

    def test_factor_metadata_only_mutation(self):
        def rename_index(p):
            p.index.name = "changed"
            return score(p)

        self.refused("mutation", candidate(factor=rename_index))

    def test_bad_outputs_for_both_callbacks(self):
        def fail(p):
            raise RuntimeError("candidate failed")

        def future(p):
            return p.groupby("asset")["close"].shift(-1)

        for tag, fn, factor_code, component_code in [
            ("exception", fail, "execution", "components-execution"),
            (
                "length",
                lambda p: score(p).iloc[:-1],
                "alignment",
                "components-alignment",
            ),
            (
                "labels",
                lambda p: score(p).iloc[::-1],
                "alignment",
                "components-alignment",
            ),
            ("strings", lambda p: p.asset, "numeric", "components-numeric"),
            (
                "infinity",
                lambda p: score(p) + np.inf,
                "non-finite",
                "components-non-finite",
            ),
            ("all missing", lambda p: score(p) * np.nan, "empty", "component-empty"),
            ("future", future, "lookahead", "components-lookahead"),
        ]:
            with self.subTest(form=tag):
                self.refused(factor_code, candidate(factor=fn))
                self.refused(
                    component_code,
                    candidate(components=lambda p: fn(p).to_frame("score")),
                )
        self.refused("type", candidate(factor=table))
        self.refused("components-type", candidate(components=score))
        self.refused("api", candidate(factor=None))
        times = count()
        self.refused(
            "nondeterministic", candidate(factor=lambda p: score(p) + next(times))
        )
        self.refused(
            "components-nondeterministic",
            candidate(components=lambda p: table(p) + next(times)),
        )

    def test_component_shape_and_declarations(self):
        for code, function in [
            ("components-count", lambda p: pd.DataFrame(index=p.index)),
            ("components-count", lambda p: pd.concat([table(p), table(p)], axis=1)),
            (
                "components-count",
                lambda p: pd.concat([score(p)] * 13, axis=1, ignore_index=True),
            ),
            ("component-name", lambda p: score(p).to_frame("INVALID")),
            ("component-undeclared", lambda p: score(p).to_frame("other")),
        ]:
            with self.subTest(code=code):
                self.refused(code, candidate(components=function))
        self.refused(
            "components-api",
            SimpleNamespace(compute_factor=score, compute_factor_components=table),
        )
        self.refused("components-api", candidate(components=None))
        for code, metadata in [
            ("components-metadata", {}),
            ("components-metadata", {f"s{i}": META for i in range(25)}),
            ("component-name", {"INVALID": META}),
            ("component-metadata", {"score": {}}),
            ("component-label", {"score": {**META, "label": " "}}),
            ("component-hypothesis", {"score": {**META, "hypothesis": ""}}),
            ("component-role", {"score": {**META, "role": "other"}}),
            ("component-intervals", {"score": {**META, "intervals": ["base", "base"]}}),
            (
                "component-interval-unavailable",
                {"score": {**META, "intervals": ["3h"]}},
            ),
            (
                "component-context-variation",
                {"score": {**META, "role": "timestamp-context"}},
            ),
        ]:
            with self.subTest(code=code):
                self.refused(code, candidate(metadata=metadata))

    def test_changing_declaration_not_just_values_is_refused(self):
        module = candidate()

        def vary_metadata(p):
            module.FACTOR_COMPONENTS = {"score": {**META, "label": "Changed"}}
            return table(p)

        module.compute_factor_components = vary_metadata
        self.refused("components-nondeterministic", module)
        for initially_present in [False, True]:
            module = SimpleNamespace(compute_factor=score)
            if initially_present:
                module.FACTOR_COMPONENTS = {"score": META}
                module.compute_factor_components = table

            def toggle_on_prefix(p):
                if len(p) < 18:
                    module.FACTOR_COMPONENTS = (
                        None if initially_present else {"score": META}
                    )
                    module.compute_factor_components = (
                        None if initially_present else table
                    )
                return score(p)

            module.compute_factor = toggle_on_prefix
            with self.subTest(initially_present=initially_present):
                self.refused("components-nondeterministic", module)
