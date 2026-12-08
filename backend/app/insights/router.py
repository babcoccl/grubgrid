from typing import Annotated

from fastapi import APIRouter, Query

from app.core.deps import CurrentContext, DbSession
from app.insights import service
from app.insights.schemas import HouseholdInsightsOut

insights_router = APIRouter(prefix="/insights", tags=["insights"])


@insights_router.get("/summary")
async def get_summary(
    ctx: CurrentContext,
    db: DbSession,
    weeks: Annotated[int, Query(ge=1, le=52)] = 8,
) -> HouseholdInsightsOut:
    return await service.get_household_insights(db, ctx, weeks)
