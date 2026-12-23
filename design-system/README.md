# Suvadi design system

Suvadi is a private memory app for one person's phone. It is one screen with one input. People drop in a rough note, photo or voice memo, often one-handed and often in two languages, and it is filed at once. The interface stays nearly invisible, so the person's own words are the brightest thing on it.

## The one rule: two materials

Everything on screen is either what the person captured or what the machine made of it. They never share a look.

| | Raw Capture | AI Understanding |
| --- | --- | --- |
| Ground | `leaf` | `card` or `canvas` |
| Type | `raw`, a serif | `body`, the interface sans |
| Marker | Lock | Sparkle |
| Can it change? | Never | Yes, and it says Enriched when it does |

Use `leaf` and `raw` only for text the person saved, photos they took, audio they recorded, and verbatim quotes from those. Text still in the input bar is plain, because it could yet be a question. It turns to leaf the moment it is saved.

## One screen, one input

- `InputBar` sits at the bottom, always. It takes notes, questions and instructions.
- **Save** keeps the text and starts organizing it at once. **Ask** sends it to the agent, which either answers or, for an instruction, does it or shows an `ActionPlan`.
- The app never decides between Save and Ask for the person. Every answer offers "Save this instead".
- Above the bar is one area. It shows notes by day at rest, matches while typing, and the answer or plan after Ask. The type filter appears only above matches.
- A capture is written to the device first, then sent to Gemini. The bar clears as soon as it is on the device.
- There is no queue, countdown or Organize button. A note not filed yet stays in its place in the list and says why: organizing, offline, no key, or failed with Retry. When the phone is back online or a key is added, those notes file themselves.
- Settings holds what is used rarely: the key, model routing, backup, Tidy Folders, Vault files and the activity log. Mention the key on the first note that needs it, not at launch.

## Voice

Write short, plain sentences that say what happened and what still works.

- Say where things went, using real Vault names: "Moved to Archive/".
- Buttons are one or two words: Save, Ask, Cancel, Apply Plan. Sentences use sentence case.
- Speak to "you". The agent is "the agent" or "Gemini", never "I".
- Errors name the failure and reassure about the capture: "Free-tier limit reached. Your note is safe."
- Empty states teach one next step: "Ask to re-inspect raw photos and voice notes."
- Say Archive, never Delete. Do not promise undo.
- No emoji and no exclamation marks.

## Color

The interface is neutral. Color belongs to the leaf first, then to one `accent`.

- `canvas` is the page and `card` sits on it, separated by a 1px `hairline`. `subtle` recedes. Nothing on the page has a shadow; only a menu, a toast and a sheet do.
- `accent` fills at most one primary button on screen, plus checked boxes and switches. For words and icons use `accent-ink`.
- `success`, `warning` and `danger` report something out of the ordinary, always with a word. Show nothing for normal.
- Put `on-accent` and `on-danger` on their fills.
- Outline controls in `edge`. `hairline` is too faint to be the only edge of something tappable.

The palette is Peacock, in light and dark, following `prefers-color-scheme`. The mark keeps its peacock tile in both. In dark, the accent brightens and its label turns dark. Success is an olive green, kept well away from the peacock accent. In both themes text holds at least 4.5:1 and control outlines at least 3:1.

## Type

Each family has one job.

- **Cormorant Upright** for the name, titles and answers. It is a thin serif with the rounded letters of a medieval hand and a modern finish. It draws small, so its sizes run larger than Anek's: never set it below 20px, and never use it for buttons, labels or running text. Figures are always lining, so MX7-40921 reads clearly. Hindi and Tamil titles use Tiro, which is just as light.
- **Anek** for the rest of the interface. It was drawn as one family across Indian scripts, so हिसाब and "battery" in one line keep the same weight and color.
- **EB Garamond** for Raw Capture only, with Tiro for Hindi and Tamil. It is a quiet book serif, light but sturdy enough to read a long note in.
- **System monospace** for facts the machine keeps: dates, paths, sizes, timers, #tags and `_meta/` files.

Serve the font files from the app itself so they work offline. For Telugu, Kannada, Bengali, Gurmukhi and other scripts, Anek and Tiro both have sibling fonts; add the ones your user writes in.

Line heights are generous so that vowel signs above and below the line are never clipped. Do not tighten them, do not set text in all caps, and do not add letter spacing: both break Indic scripts. Let text wrap anywhere it must. Titles are never cut; only card summaries are, at two lines. Inputs stay at 16px or larger so iOS does not zoom.

## Component style

- Flat fills, 1px lines, 8px corners, 12px on cards. No gradients, no decorative icons, no colored card edges.
- Titles get their presence from size, not weight: 500 for large ones, 600 for `heading`. Buttons are 550, reading text 400.
- A card holds one thing. Never put a card inside a card; use space or a `hairline` rule.
- Folder, tags and date are one line of muted text. A chip is for a state.
- One filled button at a time. Others are outlined or plain text.

## Layout

- Design at 390px, check at 360px and 430px. From 541px the app is one centered column, `column-max` wide, with a hairline on each side.
- Side gutter and card padding `space-4`, notes `space-3` apart, sections in a sheet `space-6` apart.
- Header and input bar stick to the edges and add the safe areas themselves.
- Everything tappable is at least `target` tall, even where it looks smaller.
- One sheet at a time. Only the photo lightbox opens above a sheet.

## Motion

Motion only explains. A sheet rises in 240ms, a toast in 180ms, and the recording and organizing dots pulse. Nothing else moves, and under Reduce Motion nothing does.

## Safety

Version 1 has no undo, so the interface must make risk visible before it happens.

- Risky commands stop at `ActionPlan`. It lists every operation and always carries the no-undo line.
- Archiving takes two taps, through `ArchiveAction`.
- A note that cannot be stored on the device never leaves the input bar.
- Provenance chips are evidence. Show Re-inspected media, Enriched or 429 fallback only when they happened.

## The mark

Three palm leaves joined by one cord that traces an S. A palm-leaf manuscript keeps its pages because of the cord, which is what the app does with loose thoughts.

- Use `suvadi-app-icon-512.png` and `-192.png` in the web manifest, `suvadi-apple-touch-icon.png` for iOS, and the maskable file for Android's cropped shapes.
- In the interface use the `BrandMark` component. The lockup file is for documents and web pages.
- Keep clear space of one leaf's height around it. Do not tilt it or round its leaves.
- Its two colors are `mark` and `mark-leaf`. They are the same in light and dark.

## Icons

Icons are from Lucide (ISC license): 24-unit grid, drawn at a 1.75 stroke with round ends. Use the `Icon` component in the app, so icons take the text color. 

A sparkle means Gemini will act. A lock means the content is immutable. Do not use either for anything else.

## Not in this system

There are no components for tabs, an inbox queue, sign-in, cloud sync, sharing, permanent delete, undo or version history, full transcripts, PDF or link capture, notifications, or calendar and task integrations. Do not add them to a Suvadi screen.
