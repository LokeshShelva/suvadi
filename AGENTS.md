# Suvadi: rules for any UI work

Suvadi is a private, phone-first memory app (PWA, no backend). Its design system lives in `design-system/`. Before you create or change anything a person sees, use the `suvadi-design` skill, or read `design-system/README.md`.

## Always

- Use the components in `design-system/components.jsx`. If one is missing, build it from the tokens in the same style; do not bring in shadcn, MUI or another kit.
- Never hard-code a color, font, radius or spacing value. Use the CSS variables and type classes in `design-system/tokens.css`.
- Support light and dark. Check at 360px and 390px wide.
- Anything tappable is at least 44px tall. Inputs are at least 16px.
- `leaf` background, `raw` type and the lock mean "the person's own original". Never use them for AI text.
- Cormorant Upright is for the name, titles and answers only.
- Serve the fonts from the app, so they work offline. No font CDN.
- Do not edit files in `design-system/` to fix one screen. Ask first.

## Product decisions that replace the original spec

Where an older spec disagrees, these win.

1. One screen. No Dump, Search & Ask and Command tabs, and no tab bar.
2. One input, `InputBar`, for notes, questions and commands. The person chooses **Save** or **Ask**; the app never guesses. Every answer offers "Save this instead".
3. No inbox queue, no 15-second countdown, no Organize Now button. A capture is written to the device first, then organized at once.
4. A capture that cannot be organized yet stays in the list and says why (`NoteCard` `status`: `organizing`, `offline`, `nokey`, `failed`). It is organized when the phone is online or a key is added.
5. Commands go through Ask. Risky ones still stop at `ActionPlan`; nothing is written before Apply Plan.
6. Tidy Folders and recent activity are in Settings.

These are unchanged: raw text, photos and audio are never altered; archive, never delete; no undo in v1; the API key stays on the device; no full voice transcripts.
