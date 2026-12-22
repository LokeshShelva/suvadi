import { useState } from 'react';
import { GoogleGenAI, Type } from '@google/genai';
import {
  PREFERRED_AUDIO_CODECS,
  probeBrowserStorage,
  selectAudioCodec,
  type StorageProbeResult,
} from '../lib/mediaProbe';

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const REASONING_MODEL = 'gemini-3.8-flash';

export function DevSpikes() {
  const [apiKey, setApiKey] = useState('');
  const [log, setLog] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [storageResult, setStorageResult] = useState<StorageProbeResult | null>(null);

  const append = (line: string) => {
    setLog((prev) => [...prev, `[${new Date().toISOString().slice(11, 19)}] ${line}`]);
  };

  const runStorageProbe = async () => {
    const codec = selectAudioCodec();
    append(`Audio codec selected: ${codec ? `${codec.mimeType} (.${codec.extension})` : 'none'}`);
    const details = PREFERRED_AUDIO_CODECS.map((c) => {
      const supported =
        typeof MediaRecorder !== 'undefined' &&
        typeof MediaRecorder.isTypeSupported === 'function' &&
        MediaRecorder.isTypeSupported(c.mimeType);
      return `${c.mimeType}=${supported}`;
    }).join(', ');
    append(`Codec matrix: ${details}`);

    const probe = await probeBrowserStorage();
    setStorageResult(probe);
    append(`OPFS supported=${probe.opfsSupported}, roundTripOk=${probe.opfsRoundTripOk}`);
    append(
      `Storage persistSupported=${probe.persistSupported}, persisted=${probe.persisted}, usage=${probe.usageBytes}, quota=${probe.quotaBytes}`,
    );
    if (probe.error) append(`Storage error: ${probe.error}`);
  };

  const runGeminiChecks = async () => {
    if (!apiKey.trim()) {
      append('Enter a test Free-tier Gemini API key first.');
      return;
    }
    setRunning(true);
    try {
      const ai = new GoogleGenAI({ apiKey: apiKey.trim() });

      // 1. Text + function calling on gemini-3.5-flash-lite
      append(`Testing generateContent + function calling on ${DEFAULT_MODEL}...`);
      const fcStart = performance.now();
      const fcResp = await ai.models.generateContent({
        model: DEFAULT_MODEL,
        contents: 'Call ping_vault with message "namaste duniya" and count 2.',
        config: {
          tools: [
            {
              functionDeclarations: [
                {
                  name: 'ping_vault',
                  description: 'Test tool call roundtrip.',
                  parameters: {
                    type: Type.OBJECT,
                    properties: {
                      message: { type: Type.STRING },
                      count: { type: Type.NUMBER },
                    },
                    required: ['message', 'count'],
                  },
                },
              ],
            },
          ],
        },
      });
      append(
        `${DEFAULT_MODEL} OK in ${Math.round(performance.now() - fcStart)}ms — functionCalls=${JSON.stringify(fcResp.functionCalls ?? [])}`,
      );

      // 2. Inline image (1x1 PNG)
      const tinyPngBase64 =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
      append(`Testing inline image on ${DEFAULT_MODEL}...`);
      const imgResp = await ai.models.generateContent({
        model: DEFAULT_MODEL,
        contents: [
          { inlineData: { data: tinyPngBase64, mimeType: 'image/png' } },
          'What dominant color is this 1x1 image? Reply in 3 words.',
        ],
      });
      append(`Inline image OK — text="${(imgResp.text ?? '').trim()}"`);

      // 3. Files API upload + poll + delete
      append('Testing Files API upload from browser...');
      const blob = new Blob(['Hello from Second Brain PWA browser spike.'], { type: 'text/plain' });
      const uploaded = await ai.files.upload({
        file: blob,
        config: { mimeType: 'text/plain', displayName: 'sb-browser-spike.txt' },
      });
      append(`Files API upload OK — name=${uploaded.name}, state=${uploaded.state}, uri=${uploaded.uri}`);
      if (uploaded.name) {
        const fetched = await ai.files.get({ name: uploaded.name });
        append(`Files API get OK — state=${fetched.state}`);
        await ai.files.delete({ name: uploaded.name });
        append('Files API delete OK.');
      }

      // 4. Smoke test reasoning model
      append(`Testing ${REASONING_MODEL}...`);
      const rResp = await ai.models.generateContent({
        model: REASONING_MODEL,
        contents: 'Reply with OK.',
      });
      append(`${REASONING_MODEL} OK — text="${(rResp.text ?? '').trim()}"`);
    } catch (err) {
      append(`ERROR: ${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}`);
    } finally {
      setRunning(false);
    }
  };

  return (
    <section className="spike-panel">
      <h2>Phase 0 Dev Spikes</h2>
      <p className="muted">
        Dev-only probe page (excluded from production build). Verifies P0-T2 (Gemini browser CORS &amp; Files API) and
        P0-T3 (MediaRecorder codecs, OPFS &amp; persistent storage).
      </p>

      <div className="spike-card">
        <h3>P0-T3: Browser Storage &amp; Audio Codec Probe</h3>
        <button type="button" onClick={runStorageProbe}>
          Run Storage &amp; Codec Probe
        </button>
        {storageResult && (
          <pre className="spike-pre">{JSON.stringify(storageResult, null, 2)}</pre>
        )}
      </div>

      <div className="spike-card">
        <h3>P0-T2: Gemini Browser CORS &amp; Files API Probe</h3>
        <input
          type="password"
          placeholder="Test Free-tier Gemini API key (memory only)"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
        />
        <button type="button" disabled={running} onClick={runGeminiChecks}>
          {running ? 'Running...' : 'Run Live Gemini Checks'}
        </button>
      </div>

      <div className="spike-card">
        <h3>Output Log</h3>
        <pre className="spike-pre">{log.length ? log.join('\n') : 'No checks run yet.'}</pre>
      </div>
    </section>
  );
}
