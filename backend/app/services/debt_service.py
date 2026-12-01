from datetime import date
from dateutil.relativedelta import relativedelta


def calculate_payoff_plan(
    debts: list, extra_monthly: float = 0, strategy: str = "avalanche"
) -> dict:
    """
    Calculate debt payoff schedule using avalanche or snowball strategy.

    debts: list of { name, balance, min_payment, interest_rate, account_id }
    extra_monthly: additional amount to throw at debt each month
    strategy: 'avalanche' (highest APR first) or 'snowball' (lowest balance first)
    """
    if not debts:
        return {
            "strategy": strategy,
            "payoff_months": 0,
            "payoff_date": date.today().strftime("%B %Y"),
            "total_interest_paid": 0,
            "total_paid": 0,
            "debts": [],
            "monthly_history": [],
        }

    # Sort order for directing extra payments
    if strategy == "avalanche":
        priority_order = sorted(
            range(len(debts)), key=lambda i: debts[i]["interest_rate"], reverse=True
        )
    else:
        priority_order = sorted(
            range(len(debts)), key=lambda i: debts[i]["balance"]
        )

    working = [
        {
            **d,
            "remaining": d["balance"],
            "monthly_rate": d["interest_rate"] / 12 / 100,
            "paid_off": False,
            "payoff_month": None,
            "total_interest": 0.0,
        }
        for d in debts
    ]

    month = 0
    max_months = 600  # 50-year safety cap
    monthly_history = []
    freed_up = 0.0  # min payments from paid-off debts get redirected

    while any(not d["paid_off"] for d in working) and month < max_months:
        month += 1

        # Step 1: accrue interest and apply minimum payments
        for debt in working:
            if debt["paid_off"]:
                continue

            interest = debt["remaining"] * debt["monthly_rate"]
            debt["total_interest"] += interest
            debt["remaining"] += interest

            payment = min(debt["min_payment"], debt["remaining"])
            debt["remaining"] -= payment

            if debt["remaining"] <= 0.005:
                debt["paid_off"] = True
                debt["payoff_month"] = month
                freed_up += debt["min_payment"]
                debt["remaining"] = 0

        # Step 2: apply extra + freed-up payments in priority order
        extra_available = extra_monthly + freed_up
        for idx in priority_order:
            wd = working[idx]
            if wd["paid_off"] or extra_available <= 0:
                continue
            actual_extra = min(extra_available, wd["remaining"])
            wd["remaining"] -= actual_extra
            extra_available -= actual_extra
            if wd["remaining"] <= 0.005:
                wd["paid_off"] = True
                wd["payoff_month"] = month
                freed_up += wd["min_payment"]
                wd["remaining"] = 0
                # Don't break — remaining extra can flow to next debt

        monthly_history.append({
            "month": month,
            "total_remaining": round(sum(d["remaining"] for d in working), 2),
            "debts": [
                {"name": d["name"], "remaining": round(d["remaining"], 2)}
                for d in working
            ],
        })

    total_interest = sum(d["total_interest"] for d in working)
    payoff_month = max((d["payoff_month"] or month) for d in working)
    payoff_date = (date.today() + relativedelta(months=payoff_month)).strftime("%B %Y")

    return {
        "strategy": strategy,
        "payoff_months": payoff_month,
        "payoff_date": payoff_date,
        "total_interest_paid": round(total_interest, 2),
        "total_paid": round(sum(d["balance"] for d in debts) + total_interest, 2),
        "debts": [
            {
                "name": d["name"],
                "account_id": d["account_id"],
                "balance": d["balance"],
                "interest_rate": d["interest_rate"],
                "min_payment": d["min_payment"],
                "payoff_month": d["payoff_month"],
                "payoff_date": (
                    (date.today() + relativedelta(months=d["payoff_month"])).strftime("%B %Y")
                    if d["payoff_month"]
                    else None
                ),
                "total_interest": round(d["total_interest"], 2),
            }
            for d in working
        ],
        "monthly_history": monthly_history,
    }
