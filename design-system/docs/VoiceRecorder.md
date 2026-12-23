# VoiceRecorder

The recording, playback and error states of a voice memo inside InputBar.

**You provide** `state` (`recording`, `attached`, `error`), `seconds`, `src`, `duration`, `sizeKb`, `error` and the handlers.

Recording starts from the mic in InputBar. One memo per draft, so the mic leaves while one is attached.
