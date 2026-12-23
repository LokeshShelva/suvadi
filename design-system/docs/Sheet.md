# Sheet

The bottom sheet that holds Settings & Vault and Note Detail.

**You provide** `title`, `onClose` and the content as children.

- Tapping the scrim closes it. Your code must trap focus, close on Escape and return focus to whatever opened it.
- Titles may wrap; never truncate a note's title here.
- Do not stack sheets. Lightbox is the only layer allowed above one.
