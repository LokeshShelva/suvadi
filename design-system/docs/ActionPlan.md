# ActionPlan

The gate before any risky change. Nothing is written until Apply Plan.

**You provide** `summary` as a question, `reasons`, `warnings`, `operations` as `{op, path, to}` or `{op:'rule', rule}`, `applying`, `onCancel` and `onApply`.

- Its dark outline is used nowhere else.
- Keep the "No undo/rollback in v1" line in every plan, right above the buttons.
- List every operation. Never write "and 4 more".
