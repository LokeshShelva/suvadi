# NoteCard

One note, whether it was filed last week or saved a second ago.

**You provide** `title`, `folder`, `summary`, `media`, and `tags`, `date`, `rawSnippet` or `enriched` where the list needs them.

For a capture that is not filed yet, pass `status` with `rawSnippet`:

| status | Shown |
| --- | --- |
| `organizing` | A pulse and "Organizing…" |
| `offline` | Files itself when back online |
| `nokey` | Needs a Gemini key |
| `failed` | The reason, with Retry |

- The person's words appear first, on leaf. The title replaces them when Gemini is done, in the same place, so nothing jumps to another list.
- Titles wrap in full. Only the summary is cut, at two lines.
