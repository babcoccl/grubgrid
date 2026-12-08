import { useCallback, useEffect, useState } from 'react'

import { apiFetch } from '../api'
import { hannafordSearchUrl, isHannafordProductUrl } from '../extractors/hannaford'
import { extractRecipeFromDocument } from '../extractors/jsonLd'
import { DEFAULT_API_BASE_URL, loadSettings, saveSettings } from '../storage'
import type {
  AuthSession,
  CurrentShoppingListResponse,
  ExtensionSettings,
  MealClipResponse,
  RecipeExtraction,
  ShoppingItemStatus,
  ShoppingListItem,
} from '../types'

type TabKey = 'hannaford' | 'recipe' | 'setup'

async function getActiveTab(): Promise<chrome.tabs.Tab | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  return tab
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong.'
}

function mealAppUrl(apiBaseUrl: string, mealId: string): string {
  try {
    const apiUrl = new URL(apiBaseUrl)
    if (apiUrl.hostname === 'localhost' || apiUrl.hostname === '127.0.0.1') {
      return `http://localhost:5173/meals/${mealId}`
    }
    const hostname = apiUrl.hostname.startsWith('api.') ? apiUrl.hostname.slice(4) : apiUrl.hostname
    const port = apiUrl.port ? `:${apiUrl.port}` : ''
    return `${apiUrl.protocol}//${hostname}${port}/meals/${mealId}`
  } catch {
    return `https://suppergrid.com/meals/${mealId}`
  }
}

function HannafordPanel({
  settings,
  activeUrl,
  refreshActiveUrl,
}: {
  settings: ExtensionSettings
  activeUrl: string
  refreshActiveUrl: () => Promise<void>
}) {
  const [items, setItems] = useState<ShoppingListItem[]>([])
  const [listId, setListId] = useState<string | null>(null)
  const [showAllStores, setShowAllStores] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyItemId, setBusyItemId] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!settings.token) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const current = await apiFetch<CurrentShoppingListResponse>(
        settings,
        '/api/v1/shopping-lists/current',
      )
      setListId(current.shopping_list?.id ?? null)
      setItems(current.shopping_list?.items ?? [])
    } catch (err) {
      setError(errorText(err))
    } finally {
      setLoading(false)
    }
  }, [settings])

  useEffect(() => {
    void load()
  }, [load])

  if (!settings.token) {
    return <p className="muted">Add your companion token in Setup to load this week's list.</p>
  }
  if (loading) return <p className="muted">Loading shopping list…</p>

  const workflowItems = items.filter((item) => item.status === 'needed' || item.status === 'in_cart')
  const visibleItems = showAllStores
    ? workflowItems
    : workflowItems.filter((item) => item.store_slug === 'hannaford')
  const inCartCount = visibleItems.filter((item) => item.status === 'in_cart').length

  const updateItem = (updated: ShoppingListItem) => {
    setItems((current) => current.map((item) => (item.id === updated.id ? updated : item)))
  }

  const openItem = async (item: ShoppingListItem) => {
    const url = item.preferred_product_url ?? item.store_search_url ?? hannafordSearchUrl(item.display_name)
    const tab = await getActiveTab()
    if (tab?.id) await chrome.tabs.update(tab.id, { url })
    await refreshActiveUrl()
  }

  const toggleCart = async (item: ShoppingListItem) => {
    if (!listId) return
    setBusyItemId(item.id)
    setError(null)
    try {
      const status: ShoppingItemStatus = item.status === 'in_cart' ? 'needed' : 'in_cart'
      const updated = await apiFetch<ShoppingListItem>(
        settings,
        `/api/v1/shopping-lists/${listId}/items/${item.id}`,
        { method: 'PATCH', body: { status } },
      )
      updateItem(updated)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusyItemId(null)
    }
  }

  const saveCurrentProduct = async (item: ShoppingListItem) => {
    if (!listId) return
    const currentUrl = (await getActiveTab())?.url ?? ''
    if (!isHannafordProductUrl(currentUrl)) return
    setBusyItemId(item.id)
    setError(null)
    try {
      const updated = await apiFetch<ShoppingListItem>(
        settings,
        `/api/v1/shopping-lists/${listId}/items/${item.id}/product-link`,
        {
          method: 'POST',
          body: {
            preferred_product_url: currentUrl,
            mark_in_cart: true,
            save_to_staple: true,
          },
        },
      )
      updateItem(updated)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusyItemId(null)
    }
  }

  return (
    <div className="stack">
      <div className="row between">
        <span className="pill">
          {inCartCount} of {visibleItems.length} in cart
        </span>
        <label className="toggle">
          <input
            type="checkbox"
            checked={showAllStores}
            onChange={(event) => setShowAllStores(event.target.checked)}
          />
          Show all stores
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      {!listId && <p className="muted">No shopping list for this week yet.</p>}
      {listId && visibleItems.length === 0 && (
        <p className="muted">No needed Hannaford items. Turn on “Show all stores” if needed.</p>
      )}
      <div>
        {visibleItems.map((item) => {
          const canSaveProduct = isHannafordProductUrl(activeUrl)
          return (
            <div className="item" key={item.id}>
              <div>
                <div className="item-title">
                  {item.preferred_product_url && (
                    <span className="star" title="Saved product">
                      ★{' '}
                    </span>
                  )}
                  {item.display_name}
                </div>
                <div className="muted">
                  {[item.quantity_display, item.store_name].filter(Boolean).join(' · ')}
                </div>
                {item.deal_badge && <div className="badge">{item.deal_badge}</div>}
              </div>
              <div className="item-actions">
                <button type="button" className="btn small" onClick={() => void openItem(item)}>
                  Open
                </button>
                <button
                  type="button"
                  className="btn small"
                  disabled={busyItemId === item.id}
                  onClick={() => void toggleCart(item)}
                >
                  {item.status === 'in_cart' ? 'Mark Needed' : 'In Cart'}
                </button>
                <button
                  type="button"
                  className="btn small primary"
                  disabled={!canSaveProduct || busyItemId === item.id}
                  title={
                    canSaveProduct
                      ? 'Save the active Hannaford product page to this item'
                      : 'Open a Hannaford product page first'
                  }
                  onClick={() => void saveCurrentProduct(item)}
                >
                  Save Current Product
                </button>
              </div>
            </div>
          )
        })}
      </div>
      <button type="button" className="btn" onClick={() => void load()}>
        Refresh List
      </button>
    </div>
  )
}

async function executeRecipeExtraction(tabId: number): Promise<RecipeExtraction> {
  const results = (await chrome.scripting.executeScript({
    target: { tabId },
    func: extractRecipeFromDocument,
  })) as Array<{ result?: RecipeExtraction }>
  const result = results[0]?.result
  if (!result) throw new Error('Could not read this page.')
  return result
}

function pagePermissionPattern(urlValue: string | undefined): string | null {
  if (!urlValue) return null
  try {
    const url = new URL(urlValue)
    if (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === 'localhost')) {
      return `${url.protocol}//${url.hostname}/*`
    }
  } catch {
    // Unsupported tab URLs cannot be scanned.
  }
  return null
}

function ingredientCount(recipe: Record<string, unknown> | null): number | null {
  const ingredients = recipe?.recipeIngredient
  if (Array.isArray(ingredients)) return ingredients.length
  if (typeof ingredients === 'string' && ingredients.trim()) return 1
  return null
}

function RecipePanel({ settings }: { settings: ExtensionSettings }) {
  const [scan, setScan] = useState<RecipeExtraction | null>(null)
  const [sourceUrl, setSourceUrl] = useState('')
  const [scanning, setScanning] = useState(false)
  const [saving, setSaving] = useState(false)
  const [savedMealId, setSavedMealId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const scanPage = useCallback(async (requestPermission = false) => {
    setScanning(true)
    setError(null)
    setSavedMealId(null)
    try {
      const tab = await getActiveTab()
      if (!tab?.id) throw new Error('No active browser tab found.')
      let result: RecipeExtraction
      try {
        result = await executeRecipeExtraction(tab.id)
      } catch (firstError) {
        const pattern = requestPermission ? pagePermissionPattern(tab.url) : null
        if (!pattern) throw firstError
        const granted = await chrome.permissions.request({ origins: [pattern] })
        if (!granted) {
          throw new Error('Allow site access for this recipe page, then scan it again.', {
            cause: firstError,
          })
        }
        result = await executeRecipeExtraction(tab.id)
      }
      setScan(result)
      setSourceUrl(tab.url ?? '')
    } catch (err) {
      setError(errorText(err))
    } finally {
      setScanning(false)
    }
  }, [])

  useEffect(() => {
    void scanPage()
  }, [scanPage])

  const count = ingredientCount(scan?.json_ld_recipe ?? null)
  const recipeName = scan?.json_ld_recipe?.name
  const title =
    typeof recipeName === 'string' && recipeName.trim() ? recipeName : (scan?.page_title ?? 'Untitled recipe')

  const saveRecipe = async () => {
    if (!scan) return
    setSaving(true)
    setError(null)
    try {
      if (!sourceUrl || !/^https?:\/\//.test(sourceUrl)) {
        throw new Error('Scan an http:// or https:// recipe page before saving.')
      }
      const saved = await apiFetch<MealClipResponse>(settings, '/api/v1/meals/clip', {
        method: 'POST',
        body: {
          source_url: sourceUrl,
          page_title: scan.page_title?.slice(0, 240) ?? null,
          json_ld_recipe: scan.json_ld_recipe,
          extracted_text: scan.extracted_text,
          auto_enrich: true,
        },
      })
      setSavedMealId(saved.id)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  if (!settings.token) {
    return <p className="muted">Add your companion token in Setup to save recipes.</p>
  }

  return (
    <div className="stack">
      <div className="row between">
        <h2>Save Recipe</h2>
        <button type="button" className="btn small" disabled={scanning} onClick={() => void scanPage(true)}>
          {scanning ? 'Scanning…' : 'Scan This Page'}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {scan && (
        <div className="card stack">
          <div>
            <div className="item-title">{title}</div>
            <div className="muted">
              {count !== null ? `${count} ingredients detected` : 'Using page text fallback'}
            </div>
            {sourceUrl && <div className="muted source-url">{sourceUrl}</div>}
          </div>
          <button
            type="button"
            className="btn primary"
            disabled={saving}
            onClick={() => void saveRecipe()}
          >
            {saving ? 'Saving…' : 'Save to SupperGrid'}
          </button>
        </div>
      )}
      {savedMealId && (
        <p className="success">
          Saved.{' '}
          <a className="link" href={mealAppUrl(settings.apiBaseUrl, savedMealId)} target="_blank" rel="noreferrer">
            Open recipe in SupperGrid
          </a>
        </p>
      )}
    </div>
  )
}

async function ensureApiHostPermission(apiBaseUrl: string): Promise<void> {
  let url: URL
  try {
    url = new URL(apiBaseUrl)
  } catch {
    throw new Error('API Base URL must be a valid http:// or https:// URL.')
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'localhost')) {
    throw new Error('API Base URL must use https:// (or http://localhost for local development).')
  }
  if (url.origin === DEFAULT_API_BASE_URL) return
  const pattern = `${url.protocol}//${url.hostname}/*`
  if (await chrome.permissions.contains({ origins: [pattern] })) return
  const granted = await chrome.permissions.request({ origins: [pattern] })
  if (!granted) throw new Error('Host permission is required to connect to that SupperGrid API.')
}

function SetupPanel({
  settings,
  onSaved,
}: {
  settings: ExtensionSettings
  onSaved: (settings: ExtensionSettings) => void
}) {
  const [draft, setDraft] = useState(settings)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => setDraft(settings), [settings])

  const saveAndTest = async () => {
    setBusy(true)
    setMessage(null)
    setError(null)
    try {
      const cleaned = {
        apiBaseUrl: (draft.apiBaseUrl.trim() || DEFAULT_API_BASE_URL).replace(/\/+$/, ''),
        token: draft.token.trim(),
      }
      await ensureApiHostPermission(cleaned.apiBaseUrl)
      await saveSettings(cleaned)
      onSaved(cleaned)
      const session = await apiFetch<AuthSession>(cleaned, '/api/v1/auth/me')
      setMessage(`Connected to ${session.household.name} as ${session.user.display_name}`)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      <label>
        API Base URL
        <input
          className="input"
          value={draft.apiBaseUrl}
          onChange={(event) => setDraft({ ...draft, apiBaseUrl: event.target.value })}
          placeholder={DEFAULT_API_BASE_URL}
        />
      </label>
      <label>
        Companion Token
        <input
          className="input"
          type="password"
          value={draft.token}
          onChange={(event) => setDraft({ ...draft, token: event.target.value })}
          placeholder="sgc_…"
          autoComplete="off"
        />
      </label>
      <button type="button" className="btn primary" disabled={busy} onClick={() => void saveAndTest()}>
        {busy ? 'Testing…' : 'Save & Test Connection'}
      </button>
      {message && <p className="success">{message}</p>}
      {error && <p className="error">{error}</p>}
      <p className="muted">
        Generate or revoke tokens in SupperGrid → Settings → Browser Companion. The token stays in
        this extension's private browser storage and is never injected into web pages.
      </p>
    </div>
  )
}

export function SidePanelApp() {
  const [tab, setTab] = useState<TabKey>('hannaford')
  const [settings, setSettings] = useState<ExtensionSettings>({
    apiBaseUrl: DEFAULT_API_BASE_URL,
    token: '',
  })
  const [activeUrl, setActiveUrl] = useState('')
  const [loaded, setLoaded] = useState(false)

  const refreshActiveUrl = useCallback(async () => {
    const current = await getActiveTab()
    setActiveUrl(current?.url ?? '')
  }, [])

  useEffect(() => {
    void loadSettings().then((stored) => {
      setSettings(stored)
      setLoaded(true)
    })
    void refreshActiveUrl()
    const refresh = () => void refreshActiveUrl()
    chrome.tabs.onUpdated.addListener(refresh)
    chrome.tabs.onActivated.addListener(refresh)
    return () => {
      chrome.tabs.onUpdated.removeListener(refresh)
      chrome.tabs.onActivated.removeListener(refresh)
    }
  }, [refreshActiveUrl])

  if (!loaded) return <main className="app">Loading…</main>

  return (
    <main className="app">
      <header className="header">
        <div className="logo" aria-hidden="true">
          <span />
          <span />
          <span />
          <span />
        </div>
        <div>
          <h1>SupperGrid Companion</h1>
          <p className="muted">Hannaford helper & recipe clipper</p>
        </div>
      </header>
      <nav className="tabs" aria-label="Companion tools">
        {(
          [
            ['hannaford', 'Hannaford To Go'],
            ['recipe', 'Save Recipe'],
            ['setup', 'Setup'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`tab ${tab === key ? 'active' : ''}`}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </nav>
      <section className="card">
        {tab === 'hannaford' && (
          <HannafordPanel
            settings={settings}
            activeUrl={activeUrl}
            refreshActiveUrl={refreshActiveUrl}
          />
        )}
        {tab === 'recipe' && <RecipePanel settings={settings} />}
        {tab === 'setup' && <SetupPanel settings={settings} onSaved={setSettings} />}
      </section>
    </main>
  )
}
