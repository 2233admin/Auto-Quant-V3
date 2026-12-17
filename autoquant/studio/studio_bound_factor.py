"""Analysis settings of a verified Factor intake, before any Run evidence exists."""

from autoquant.factor.factor_claims import (
    FACTOR_CLAIM,
    factor_outcome_contract,
    load_factor_claim,
)
from autoquant.factor.factor_tearsheet import published_cost_model, quantile_count
from autoquant.data.intake import FACTOR_JUDGE_SOURCE
from autoquant.core.prediction_modes import FACTOR_POPULATION, load_factor_population


def bound_factor_parameters(project, study, intake):
    if (
        intake is None
        or intake["study"]["id"] != study.definition.id
        or intake["manifest"]["template"]
        not in {"ohlcv-factor-lab", "ohlcv-research-desk"}
        or study.definition.subject.kind != "factor"
        or not {FACTOR_CLAIM, FACTOR_POPULATION} <= study.dependency_hashes.keys()
    ):
        return None
    definition = study.definition.to_dict()
    claim = load_factor_claim(project.root_dir / FACTOR_CLAIM)
    population = load_factor_population(project.root_dir / FACTOR_POPULATION)
    # A custom or older Judge need not use the current template's split fractions.
    # Compare text because template materialization adopts the host line endings.
    template_split = (
        study.definition.judge.entrypoint == "judges/ohlcv_factor.py"
        and all(
            path in study.judge_hashes
            and (project.root_dir / path).read_text(encoding="utf-8")
            == source.read_text(encoding="utf-8")
            for path, source in (
                ("judges/ohlcv_factor.py", FACTOR_JUDGE_SOURCE),
                (
                    "judges/factor_diagnostics.py",
                    FACTOR_JUDGE_SOURCE.with_name("factor_diagnostics.py"),
                ),
            )
        )
    )
    return {
        "quantiles": quantile_count(definition),
        "evaluationMode": population["evaluationMode"],
        "predictionAssets": population["predictionAssets"],
        "scoreDirection": factor_outcome_contract(claim)["scoreDirection"],
        "costModel": published_cost_model(definition, project.root_dir),
        "splitMethod": "dataset-fixed-chronological-60-20-20"
        if template_split
        else None,
        "selectionAuthority": claim["selectionAuthority"],
        "testRole": claim["testRole"],
        "crossSection": study.definition.judge.cross_section,
    }
