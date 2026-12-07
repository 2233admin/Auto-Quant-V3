from autoquant.run_set_compare import gated_factor


def test_temporal_compare_keeps_the_horizon_axis_and_drops_hidden_audit():
    explorer = {
        "protocol": {"testRole": "hidden"},
        "summary": {"validation": {}, "testAudit": {"meanRankIc": 0.99}},
        "predictionUniverse": {"evaluationMode": "single-asset-temporal"},
        "horizonProfile": [
            {
                "horizon": 5,
                "train": {"meanRankIc": 0.04},
                "validation": {"meanRankIc": -0.17},
                "test": {"meanRankIc": 0.99},
            }
        ],
    }
    projected = gated_factor(explorer, run_audit=True)
    assert projected["curveKind"] == "rank-ic-by-horizon"
    assert projected["points"] == [
        {"split": "train", "horizon": 5, "meanRankIc": 0.04},
        {"split": "validation", "horizon": 5, "meanRankIc": -0.17},
    ]
    explorer["protocol"]["testRole"] = "visible-diagnostic"
    withheld = gated_factor(explorer, run_audit=False)
    assert (
        withheld["points"] == projected["points"]
        and withheld["summary"]["testAudit"] is None
    )


def test_compact_curve_samples_permitted_endpoints_not_hidden_tail():
    from autoquant.factor_cards import factor_points

    rows = [
        {
            "timestamp": str(i),
            "split": "validation" if i < 121 else "test",
            "spread": i / 100,
        }
        for i in range(180)
    ]
    explorer = {"quantilePath": {"cumulative": {"points": rows}}}
    curve = factor_points(explorer, visible=False, compact=True)
    assert [p["timestamp"] for p in curve["points"]] == [
        str(i * 120 // 59) for i in range(60)
    ]
    assert curve["points"][-1]["value"] == 1.2
