# AnswerCard

An answer drawn only from the Vault, with the notes it came from.

**You provide** the answer as children, `question`, `found`, `sources` (NoteCard props), `onSaveInstead`, and `reinspected`, `enriched`, `fallback` when they happened on this run.

- It has no box of its own. The answer is the largest text on the screen.
- Always pass `onSaveInstead`: it rescues a note sent to Ask by mistake.
- When nothing was found, say so and set `found={false}`. Never fill the gap with general knowledge.
