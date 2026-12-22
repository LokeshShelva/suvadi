# Cloudflare Pages Deployment & Real-Device QA Checklist (Phase 6)

## 1. Cloudflare Pages Build Settings (`P6-T3`)

- **Hosting Tier:** Cloudflare Pages Free (\$0, unlimited static requests, automatic HTTPS — no credit card required).
- **Framework preset:** `Vite`
- **Build command:** `npm run build`
- **Build output directory:** `dist`
- **Node version environment variable:** `NODE_VERSION = 22`
- **Secrets:** **None.** Users enter their own Gemini API key directly in Settings (`localStorage` on their phone).

### Local Secret Check Before Deploy
```bash
npm run typecheck && npm run test:run && npm run build
grep -rn "AIza" dist/ || echo "Clean: no API keys found in dist/"
```

### Security & Caching Headers (`public/_headers`)
- Strict `Content-Security-Policy` allowing only `'self'` + `https://generativelanguage.googleapis.com` (and `blob:` / `data:` for local OPFS image/audio playback).
- `Permissions-Policy: camera=(self), microphone=(self)`.
- `Cache-Control: immutable` on `/assets/*`; `no-cache` on `/index.html` and `/sw.js`.
- Service worker (`vite-plugin-pwa`) caches static app shell assets for offline launch and uses `NetworkOnly` for `generativelanguage.googleapis.com`.

---

## 2. Real-Device QA Matrix (`P6-T4`)

Run on **Android Chrome** and **iOS Safari (installed standalone outside the EU)**:

1. **Install & Persistence (`U3`):** Add to Home Screen → open standalone → Settings → verify `Persistent` badge (or note Safari status) and quota display.
2. **Audio Codecs & Long Voice Memo (`U3`, `U7`):** Record a 30s and a 5–10 min mixed English + Hindi/regional voice memo (`audio/mp4` on iOS, `audio/webm;codecs=opus` on Android) → verify playback preview → Save → Organize.
3. **Uncompressed Photo + Note Bundle (`U5`):** Snap a full-res camera photo + type a Hinglish caption → verify single Capture Bundle in `_inbox/` → verify organized Companion Note preserves full-res image and verbatim `## Raw Note`.
4. **Offline Mode:** Enable Airplane Mode → reload app from Home Screen → dump a text note → run instant offline search → turn network back on → confirm `_inbox/` auto-organizes cleanly.
5. **Ask Mode + Live Re-Inspection + Write-Back:** Ask (by voice!) for a small detail visible only in a receipt photo (not in initial summary) → verify `Re-inspected media` & `Enriched` chips → verify instant offline search now hits the new detail.
6. **Command Mode + Preview Gate:** Run **Tidy Folders** or move `> 3` files → verify **Action Plan Preview** card appears with `No undo in v1` warning → test **Cancel** (nothing changes) → test **Apply Plan**.
7. **Obsidian Round-Trip (`.zip`, `U7`):** Settings → **Export Obsidian Vault (.zip)** → unzip on laptop/phone → open in **Obsidian** → confirm folder hierarchy, YAML frontmatter, `Daily/YYYY-MM-DD.md` links, `[[wikilinks]]`, embedded images, and **playable audio** on both macOS/iOS and Android.
