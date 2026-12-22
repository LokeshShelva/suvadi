# Spike P0-T3: Browser MediaRecorder, OPFS & Persistent Storage Check

**Date:** 2026-12-22
**Environment:** Headless Chromium (via browser subagent on `http://localhost:5173`)

---

## Verified Probe Output

```json
{
  "opfsSupported": true,
  "opfsRoundTripOk": true,
  "persistSupported": true,
  "persisted": false,
  "usageBytes": 0,
  "quotaBytes": 10737418240
}
```

```text
Audio codec selected: audio/mp4 (.m4a)
Codec matrix: audio/mp4=true, audio/webm;codecs=opus=true, audio/webm=true, audio/ogg;codecs=opus=false
OPFS supported=true, roundTripOk=true
Storage persistSupported=true, persisted=false, usage=0, quota=10737418240
```

## Takeaways for Subsequent Phases

1. **OPFS works cleanly:** Byte-for-byte write/read/delete round-trip passed with **10 GB** reported quota (`10737418240` bytes).
2. **`persist()` available:** `persisted` starts `false` until `navigator.storage.persist()` is invoked (and granted by the browser / installed PWA). Phase 1 (`P1-T3`) should call `navigator.storage.persist()` on boot and surface the result in Settings (`P5-T6`).
3. **Audio codec preference works:** `selectAudioCodec()` selected `audio/mp4 (.m4a)` ahead of `audio/webm;codecs=opus`. Where supported, `.m4a` gives the best cross-platform playback in Obsidian (helpful for **U7**).
4. **Console errors:** Zero app/runtime errors; only expected `404` on `/favicon.ico` (fixed when app icons/manifest are added in `P6-T1`).
5. **Still pending real-device check (`P6-T4`):** iOS Safari standalone PWA `OPFS` + `MediaRecorder` `audio/mp4` stability and Android Chrome `audio/mp4` vs `audio/webm;codecs=opus` recording (**U3**, **U7**).
