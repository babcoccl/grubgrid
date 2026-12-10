import { defineConfig, devices } from '@playwright/test'

// Fully offline stack: dedicated e2e database + stub adapters. Never points at production.
// Avoids pulling @types/node into the app's tsconfig just for this file.
declare const process: { env: Record<string, string | undefined> }

const API_URL = 'http://127.0.0.1:8000'
const WEB_URL = 'http://127.0.0.1:4173'
const DATABASE_URL =
  process.env.E2E_DATABASE_URL ??
  'postgresql+asyncpg://suppergrid:suppergrid@localhost:5432/suppergrid_e2e'

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: WEB_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
      grepInvert: /@mobile/,
    },
    {
      name: 'mobile',
      use: {
        ...devices['Desktop Chrome'],
        // No `isMobile`: Chromium's mobile emulation zooms the layout viewport out to fit overflowing
        // content, which hides horizontal overflow from the 390px assertions.
        viewport: { width: 390, height: 844 },
        hasTouch: true,
      },
      grep: /@mobile/,
    },
  ],
  webServer: [
    {
      command:
        'python -m alembic upgrade head && python -m uvicorn app.main:app --host 127.0.0.1 --port 8000',
      cwd: '../backend',
      url: `${API_URL}/api/v1/health/ready`,
      // Never reuse: a dev server already on this port would receive the test households.
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        APP_ENV: 'test',
        DATABASE_URL,
        CORS_ORIGINS: WEB_URL,
        ALLOW_PUBLIC_REGISTRATION: 'true',
        COOKIE_SECURE: 'false',
        COOKIE_SAMESITE: 'lax',
        COOKIE_DOMAIN: '',
        LLM_PROVIDER: 'stub',
        RECIPE_FETCHER: 'stub',
        FLYER_PROVIDER: 'stub',
        SEARCH_PROVIDER: 'stub',
        IMAGE_PROVIDER: 'stub',
        DIGITAL_CART_PROVIDER: 'stub',
      },
    },
    {
      command: 'npm run build && npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
      url: WEB_URL,
      reuseExistingServer: false,
      timeout: 180_000,
      env: { VITE_API_BASE_URL: API_URL },
    },
  ],
})
