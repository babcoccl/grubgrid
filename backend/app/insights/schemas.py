import uuid
from datetime import datetime

from pydantic import BaseModel


class LabelCountOut(BaseModel):
    label: str
    count: int


class InsightsOverviewOut(BaseModel):
    total_active_meals: int
    meals_with_kid_forks: int
    kid_fork_coverage_pct: int
    total_plans_locked: int
    total_feedback_count: int
    blocked_meals_count: int
    source_breakdown: list[LabelCountOut]


class FavoriteMealInsightOut(BaseModel):
    meal_id: uuid.UUID
    title: str
    avg_rating: float | None
    times_planned: int
    last_planned_at: datetime | None
    kid_variation_notes: str | None
    source_type: str


class OverdueFavoriteOut(BaseModel):
    meal_id: uuid.UUID
    title: str
    avg_rating: float | None
    times_planned: int
    days_since_planned: int
    last_planned_at: datetime


class StoreDealWinOut(BaseModel):
    store_id: uuid.UUID
    store_name: str
    store_slug: str
    matched_count: int


class DealUtilizationOut(BaseModel):
    weeks_analyzed: int
    plans_in_window: int
    plans_using_deals: int
    deal_matched_dinners: int
    shopping_items_on_sale: int
    top_deal_stores: list[StoreDealWinOut]


class HouseholdInsightsOut(BaseModel):
    overview: InsightsOverviewOut
    top_favorites: list[FavoriteMealInsightOut]
    overdue_favorites: list[OverdueFavoriteOut]
    deal_utilization: DealUtilizationOut
    top_proteins: list[LabelCountOut]
    top_cuisines: list[LabelCountOut]
