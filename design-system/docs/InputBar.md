# InputBar

The one input for everything: a note to keep, a question to ask, or an instruction to carry out.

**You provide** `value`, `photos`, `voice` (VoiceRecorder props), the handlers, `busy` (`save` or `ask`), `canAsk` (false when offline or without a key) and `error`.

- At rest it is one line: text, plus, mic. Ask and Save appear only when there is something to act on.
- Save is primary because it can never lose anything. Ask is quiet, and stands for both questions and instructions.
- With photos and no words, only Save shows.
- The app never guesses between the two.
- Clear it the moment the capture is stored on the device, before Gemini runs. If storing fails, keep the draft and pass `error`.
- Show matching notes above it while the person types.
