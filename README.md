# Suvadi (Second Brain PWA)

A private, mobile-first, local-first PWA that stores your notes, raw uncompressed photos, and voice memos in an **Obsidian-compatible folder structure** directly on your device (`OPFS` + `IndexedDB`), organized and searchable by an in-browser **multimodal Gemini agent**.

- **Zero backend server & zero database** — BYO Gemini API key stored locally on-device.
- **Raw captures are sacred** — original photos, audio, and verbatim `## Raw Note` text are never overwritten or deleted (archive-only soft delete).
- **Bilingual code-switching support** — English + Indian/regional keywords so queries in either language match.
- **3-tab mobile UI** — **Dump** (text, camera/gallery, voice + ~15s debounced auto-organize), **Search & Ask** (instant offline search + text/voice Q&A with Live Re-Inspection & Metadata Write-Back), and **Command** (natural-language organizing + `Tidy Folders` + **Action Plan Preview** before bulk/destructive changes).
- **1-tap Obsidian `.zip` export** matching the exact folder hierarchy and byte-identical raw media.

## Development & Tests

Requires Node.js **22+**.

```bash
npm install
npm run typecheck
npm run test:run
npm run build
```

## Deploy to Cloudflare Pages

1. In **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**, select `LokeshShelva/suvadi`.
2. Configure:
   - **Framework preset:** `Vite`
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
   - **Environment variable:** `NODE_VERSION` = `22`
   - **Secrets:** None
3. Deploy and open the HTTPS `*.pages.dev` URL on your phone (**Add to Home Screen** on iOS Safari for persistent storage).
4. Open **Settings** inside the app, enter your Gemini API key, and tap **Test Connection**.

See [docs/cloudflare-pages-deploy.md](docs/cloudflare-pages-deploy.md) for the real-device QA checklist and [docs/spikes/](docs/spikes/) for browser CORS and OPFS/codec spike notes.
