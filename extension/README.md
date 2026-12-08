# SupperGrid Companion Extension

Chromium Manifest V3 extension for Chrome and Microsoft Edge. It provides:

- Hannaford To Go guided cart helper in the browser side panel
- 1-click recipe clipping from the active food-blog tab
- Revocable `sgc_...` companion-token authentication to SupperGrid

The extension never stores Hannaford credentials and never injects your SupperGrid token into retailer or recipe web pages.

## Build

```bash
cd extension
npm ci
npm run build
```

PowerShell on Windows uses the same npm commands:

```powershell
cd extension
npm ci
npm run build
```

The sideloadable extension is written to `extension/dist/`.

## Load unpacked in Chrome (10 seconds)

1. Open `chrome://extensions`.
2. Enable **Developer mode** in the top-right corner.
3. Click **Load unpacked**.
4. Select this repository's `extension/dist` folder.
5. Click the SupperGrid toolbar icon to open the side panel.

## Load unpacked in Microsoft Edge (10 seconds)

1. Open `edge://extensions`.
2. Enable **Developer mode** in the left sidebar.
3. Click **Load unpacked**.
4. Select this repository's `extension/dist` folder.
5. Click the SupperGrid toolbar icon to open the side panel.

## Connect to SupperGrid

1. In SupperGrid, open **Settings → Browser Companion (Chrome & Edge)**.
2. Generate a companion token and copy it immediately.
3. In the extension side panel, open **Setup**.
4. Keep the API base URL as `https://api.suppergrid.com` unless self-hosting, paste the `sgc_...` token, and click **Save & Test Connection**.

## Quality checks

```bash
npm run lint
npm run typecheck
npm run test
npm run build
```
