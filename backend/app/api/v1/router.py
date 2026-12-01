from fastapi import APIRouter

from app.api.v1.accounts import router as accounts_router
from app.api.v1.ai import router as ai_router
from app.api.v1.bills import router as bills_router
from app.api.v1.budgets import router as budgets_router
from app.api.v1.business import router as business_router
from app.api.v1.companies import router as companies_router
from app.api.v1.credit import router as credit_router
from app.api.v1.debt import router as debt_router
from app.api.v1.goals import router as goals_router
from app.api.v1.assets import router as assets_router
from app.api.v1.networth import router as networth_router
from app.api.v1.plaid import router as plaid_router
from app.api.v1.retirement import router as retirement_router
from app.api.v1.investments import router as investments_router
from app.api.v1.subscriptions import router as subscriptions_router
from app.api.v1.taxes import router as taxes_router
from app.api.v1.transactions import router as transactions_router

router = APIRouter()
router.include_router(accounts_router)
router.include_router(assets_router)
router.include_router(ai_router)
router.include_router(bills_router)
router.include_router(budgets_router)
router.include_router(business_router)
router.include_router(companies_router)
router.include_router(credit_router)
router.include_router(debt_router)
router.include_router(plaid_router)
router.include_router(transactions_router)
router.include_router(networth_router)
router.include_router(goals_router)
router.include_router(investments_router)
router.include_router(retirement_router)
router.include_router(subscriptions_router)
router.include_router(taxes_router)
