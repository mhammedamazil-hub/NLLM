# Marginalia

A local-first Next.js research workspace. Notebook data and provider configuration live in IndexedDB; AI requests go directly from the browser to the provider configured by the user. Existing notebook records remain compatible with this update.

## Run

- `npm install`
- `npm run dev` — development server on port 3000
- `npm run build` — production build
- `npm run start` — serve that production build

The provided platform starts the preview automatically and probes `/api/health`. The existing Next.js/Drizzle/PostgreSQL project scaffold is retained; research data is not copied to the database.

## Configure AI

Open **Settings → AI provider**, enter your own key, choose a model and save. Test connection makes an actual provider request and requires answer text to succeed. The key is not included in workspace exports. Browser-side storage is not server-grade secret protection.

Gemini artifacts use complete JSON-schema-constrained generation, while chat streams via SSE. Other existing compatible providers retain their browser-request adapters.

## Optical material

The default palette is **Midnight & gold**. **Settings → Appearance → Amber light** makes the refracting bands especially visible. Shader material is composited inside each element with one shared GPU context. Motion follows the system preference; disabling effects uses an explicitly labelled CSS fallback. No proprietary reference pack is included.

## Audit and tests

Read **AUDIT.md** for the reproduced stream bug, renderer architecture, verification evidence and limitations.

- `npx tsx --test tests/*.test.ts`
- `npx playwright install chromium --with-deps`
- Start the app, then `npx playwright test` (or `BASE_URL=https://your-preview npx playwright test`).
- `npx eslint src tests playwright.config.ts scripts`
- `npx next typegen`
- `npm exec tsc -- --noEmit --pretty false`
- `npm run build`

Tests use clearly identified provider fixtures. They do not require, embed or claim to test a live private API key.

## Limitations

No cloud synchronization. Browser site-data deletion removes local notebooks; export regularly. Scanned PDFs need external OCR. URL imports depend on CORS; the optional reader proxy is disclosed in Settings. Audio overviews use browser voices, which vary by device and can be cloud-backed. WebGL refraction samples the app's environment, not arbitrary DOM content. Model output can be wrong even when citations resolve.
