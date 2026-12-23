---
name: suvadi-design
description: Builds and changes Suvadi screens with its design system. Use for any UI, styling, component, icon, layout, copy or theme work in this app.
---

# Building Suvadi UI

All paths are from the repository root.

1. Read `design-system/README.md`: materials, voice, color, type, layout and motion.
2. Look at the example that is closest to the task in `design-system/examples/`: `home-*.png`, `ask-*.png`, `note-detail-*.png`, `settings-*.png`, each in light and dark.
3. Read `design-system/docs/<Component>.md` for each component you will use. Props are typed in `design-system/components.d.ts`.
4. Build, then check the list at the end.

## Setup, once

Load these at the app root, in this order:

```js
import './design-system/tokens.css';
import './design-system/components.css';
```

```jsx
import { AppHeader, InputBar, NoteCard } from './design-system/components.jsx';

<div className="sv-app">
  <AppHeader offline={!online} onSettings={openSettings} />
  <main className="sv-main">{/* notes, matches, an answer or a plan */}</main>
  <InputBar value={text} onChange={setText} onSave={save} onAsk={ask} />
</div>
```

- Adjust the import paths to the app's structure. The fonts are loaded relative to `tokens.css`, so keep `fonts/` beside it.
- The service worker must cache `design-system/fonts/`.
- Icons for the manifest are in `design-system/logos/`; see `design-system/manifest.example.json`.
- The theme follows the system. To force one, set `data-theme="light"` or `"dark"` on `<html>`.
- App not in React? Keep `tokens.css` and `components.css`, and write the same markup and `sv-` classes that `components.jsx` renders.

## What the components do not do

They only display. The app must supply recording, file picking, storage, search, Gemini calls and timers for toasts. For `Sheet` and `Lightbox` it must also trap focus, close on Escape and return focus.

## Type classes

`display` `title` `heading` `answer` are the serif. `body` `label` `small` `caption` are the sans. `raw` `raw-small` are the person's words. `mono` `tag` `timer` are machine facts.

## Before you finish

- [ ] No raw hex, px font size or font name in new code
- [ ] Light and dark both checked
- [ ] No sideways scroll at 360px, with a long Hindi or Tamil title
- [ ] At most one filled button on screen
- [ ] Offline, no key, empty and error states exist and keep the draft
- [ ] Nothing from the "Not in this system" list was added
