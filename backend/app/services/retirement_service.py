def calculate_retirement_projection(
    current_age: int,
    retirement_age: int,
    current_savings: float,
    monthly_contribution: float,
    expected_annual_return: float,
    retirement_monthly_expense: float,
) -> dict:
    years = retirement_age - current_age
    monthly_rate = expected_annual_return / 12
    months = years * 12

    # Future value of current savings
    fv_savings = current_savings * ((1 + monthly_rate) ** months)

    # Future value of monthly contributions (annuity)
    if monthly_rate > 0:
        fv_contributions = monthly_contribution * (
            ((1 + monthly_rate) ** months - 1) / monthly_rate
        )
    else:
        fv_contributions = monthly_contribution * months

    total_at_retirement = fv_savings + fv_contributions

    # Safe withdrawal rate (4% rule)
    annual_withdrawal = retirement_monthly_expense * 12
    required_nest_egg = annual_withdrawal / 0.04

    on_track = total_at_retirement >= required_nest_egg
    shortfall = max(0, required_nest_egg - total_at_retirement)

    # Monthly contribution needed to hit target
    if monthly_rate > 0 and months > 0:
        fv_factor = ((1 + monthly_rate) ** months - 1) / monthly_rate
        needed_monthly = max(0, (required_nest_egg - fv_savings) / fv_factor)
    else:
        needed_monthly = 0

    # Year-by-year projection for chart
    yearly_projection = []
    for year in range(years + 1):
        m = year * 12
        fv_s = current_savings * ((1 + monthly_rate) ** m)
        if monthly_rate > 0:
            fv_c = monthly_contribution * (
                ((1 + monthly_rate) ** m - 1) / monthly_rate
            )
        else:
            fv_c = monthly_contribution * m
        yearly_projection.append(
            {"age": current_age + year, "year": year, "balance": round(fv_s + fv_c, 2)}
        )

    return {
        "total_at_retirement": round(total_at_retirement, 2),
        "required_nest_egg": round(required_nest_egg, 2),
        "on_track": on_track,
        "shortfall": round(shortfall, 2),
        "current_monthly_contribution": monthly_contribution,
        "needed_monthly_contribution": round(needed_monthly, 2),
        "contribution_gap": round(max(0, needed_monthly - monthly_contribution), 2),
        "years_to_retirement": years,
        "yearly_projection": yearly_projection,
    }
