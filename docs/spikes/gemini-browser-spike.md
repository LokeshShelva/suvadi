# Spike P0-T2: Browser Direct Gemini API & Files API CORS Check

**Date:** 2026-12-22
**SDK Installed:** `@google/genai` `2.32.0` (pinned `< 3.0.0` via `^2.32.0`; latest `3.12.0` intentionally avoided per v3 AFC change warning)
**Origin Tested:** `https://second-brain.pages.dev`

---

## 1. CORS Preflight Results (Real `OPTIONS` Probes, No Key Needed)

| Endpoint | HTTP Status | `Access-Control-Allow-Origin` | Allowed Headers |
| :--- | :--- | :--- | :--- |
| `POST /v1beta/models/gemini-3.5-flash-lite:generateContent` | `HTTP/2 200` | `https://second-brain.pages.dev` | `content-type,x-goog-api-key` |
| `POST /upload/v1beta/files` | `HTTP/2 200` | `https://second-brain.pages.dev` | `content-type,x-goog-api-key,x-goog-upload-protocol,x-goog-upload-command,x-goog-upload-header-content-length,x-goog-upload-header-content-type` |
| `GET/DELETE /v1beta/files/{id}` | `HTTP/2 200` | `https://second-brain.pages.dev` | `x-goog-api-key` |

## 2. Actual `POST` Error Shape & Header Exposure (Invalid Probe Key)

- **Important Phase 2 Catch (`P2-T1`):** An invalid Gemini API key returns **`HTTP 400`** (not just `401`/`403`!) with:
  ```json
  {
    "error": {
      "code": 400,
      "message": "API key not valid. Please pass a valid API key.",
      "status": "INVALID_ARGUMENT",
      "details": [{ "reason": "API_KEY_INVALID", "domain": "googleapis.com" }]
    }
  }
  ```
  Phase 2's retry logic MUST inspect `status === "INVALID_ARGUMENT"` / `reason === "API_KEY_INVALID"` (or HTTP `400`/`401`/`403`) and fail fast without retrying.
- **`POST /upload/v1beta/files` CORS headers on 400:**
  - `access-control-allow-origin: https://second-brain.pages.dev`
  - `access-control-expose-headers: Content-Length, Date, Server, Transfer-Encoding, X-GUploader-UploadID, X-Goog-Upload-Status, X-Google-Trace, vary`
  - *Note:* `x-goog-upload-url` is only emitted on a `200 OK` session start (not a `400` invalid key error).

## 3. `@google/genai@2.32.0` Web Bundle Inspection

- Package exports include `.`, `./web`, `./node`, `./tokenizer`, `./tokenizer/node`, `./vertex_internal`.
- `./web` build implements `ai.files.upload({ file: Blob, config })` directly using `fetch()` and reads lowercase `httpResponse.headers['x-goog-upload-url']` (`dist/web/index.mjs:14254`).

## 4. Unknown Status (`U1`, `U2`)

- **U1 (Files API browser CORS):** **Substantially de-risked** — preflight and error responses allow `https://second-brain.pages.dev` and all upload headers. **One remaining live step:** run the dev-only `DevSpikes` button ("Run Live Gemini Checks") with a real Free-tier API key to confirm `200 OK` exposes `x-goog-upload-url` in JS `fetch()` (and verify `429` error payload shape + `gemini-3.5-flash-lite` tool calling).
- **U2 (Free-tier `gemini-3.5-flash-lite` mixed Hindi/English tool calling):** Open until Phase 2 live test (`P2-T4`) with a real Free-tier key and Hinglish audio fixture.

## 5. How to Run the Live Keyed Check Locally

1. Run `npm run dev` and open the app in Chrome.
2. Paste a **test Free-tier** Gemini API key (memory only — never saved to disk).
3. Click **Run Live Gemini Checks** to verify `generateContent`, function calling, inline PNG, Files API upload/get/delete, and `gemini-3.8-flash`.
