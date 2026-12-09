"""Partition identity and header figures for a verified Factor tear sheet."""


def partition(groups):
    return {"groups": groups, "long": f"Q{groups}", "short": "Q1"}


def annualization(periods, return_outcome=True):
    if periods is None:
        return {"status": "not-declared"}
    return {
        "status": "declared" if return_outcome else "not-return-outcome",
        "periodsPerYear": periods,
    }


def declared_spread(sheet, roles, basis, periods):
    """Adapt full-path gross statistics, not the sampled curve, to the header."""
    rows = []
    for split, role in roles.items():
        gross = sheet["splits"][split]["derived"]["spread"]["gross"]
        scaled = gross["annualized"] or {}
        rows.append(
            {
                "split": split,
                "role": role,
                **{
                    key: gross[key]
                    for key in (
                        "observations",
                        "meanPerBar",
                        "volatilityPerBar",
                        "sharpePerBar",
                        "totalReturn",
                        "maximumDrawdown",
                        "hitRate",
                    )
                },
                "annualizedReturn": scaled.get("return"),
                "annualizedVolatility": scaled.get("volatility"),
                "annualizedSharpe": scaled.get("sharpe"),
            }
        )
    return {
        "status": "available",
        "evaluationMode": "cross-sectional",
        **partition(sheet["quantiles"]),
        "horizon": sheet["primaryHorizon"],
        "periodsPerYear": periods,
        "annualization": annualization(periods, sheet["outcome"] == "forward-return"),
        "basis": basis,
        "reasonCode": None,
        "authority": "diagnostic-only",
        "splits": rows,
    }
