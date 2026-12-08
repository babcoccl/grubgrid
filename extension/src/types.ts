export interface ExtensionSettings {
  apiBaseUrl: string
  token: string
}

export interface AuthSession {
  user: { id: string; email: string; display_name: string }
  household: { id: string; name: string }
}

export type ShoppingItemStatus = 'needed' | 'have_at_home' | 'in_cart' | 'purchased'

export interface ShoppingListItem {
  id: string
  store_slug: string | null
  store_name: string | null
  store_search_url: string | null
  display_name: string
  quantity_display: string | null
  deal_badge: string | null
  status: ShoppingItemStatus
  preferred_product_url: string | null
}

export interface ShoppingList {
  id: string
  items: ShoppingListItem[]
}

export interface CurrentShoppingListResponse {
  week_start_date: string
  shopping_list: ShoppingList | null
}

export interface RecipeExtraction {
  page_title: string | null
  json_ld_recipe: Record<string, unknown> | null
  extracted_text: string | null
}

export interface MealClipResponse {
  id: string
  title: string
}
