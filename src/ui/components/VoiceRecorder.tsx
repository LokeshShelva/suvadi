import { useEffect, useRef, useState } from 'react';
import { selectAudioCodec } from '../../lib/mediaProbe';
import { IconClose, IconMic, IconStop } from './Icons';

interface VoiceRecorderProps {
  audioBlob: Blob | null;
  onChange: (blob: Blob | null) => void;
  compact?: boolean;
  label?: string;
}

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function VoiceRecorder({ audioBlob, onChange, compact = false, label = 'Voice' }: VoiceRecorderProps) {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    if (!audioBlob) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(audioBlob);
    setPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [audioBlob]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const stopRecording = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    setRecording(false);
  };

  const startRecording = async () => {
    setError(null);
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setError('Microphone recording is unavailable in this browser (HTTPS required on mobile).');
      return;
    }

    const codec = selectAudioCodec();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];

      const recorder = codec
        ? new MediaRecorder(stream, { mimeType: codec.mimeType })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        const mimeType = recorder.mimeType || codec?.mimeType || 'audio/mp4';
        const finalBlob = new Blob(chunksRef.current, { type: mimeType });
        chunksRef.current = [];
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        if (finalBlob.size > 0) onChange(finalBlob);
      };

      recorderRef.current = recorder;
      recorder.start(250);
      setElapsed(0);
      setRecording(true);
      timerRef.current = setInterval(() => setElapsed((prev) => prev + 1), 1000);
    } catch (err) {
      setError(
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Microphone permission denied. Allow mic access in browser settings.'
          : 'Could not start recording. Check microphone availability.',
      );
    }
  };

  if (recording) {
    return (
      <div className="voice-pill" role="status" aria-live="polite">
        <div className="row-between">
          <div className="row">
            <span className="recording-dot" />
            <span className="timer">{formatTimer(elapsed)}</span>
            <span className="faint">Recording…</span>
          </div>
          <button type="button" className="btn btn-danger btn-sm" onClick={stopRecording}>
            <IconStop size={14} /> Stop
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {!audioBlob && (
        <button
          type="button"
          className={compact ? 'btn btn-secondary btn-icon' : 'btn btn-secondary'}
          onClick={() => void startRecording()}
          aria-label={`Record ${label}`}
          title={`Record ${label}`}
        >
          <IconMic size={18} />
          {!compact && <span>{label}</span>}
        </button>
      )}

      {audioBlob && previewUrl && (
        <div className="voice-pill">
          <div className="row-between">
            <span className="faint mono">
              Voice attached · {Math.max(1, Math.round(audioBlob.size / 1024))} KB
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => onChange(null)}
              aria-label="Remove recording"
            >
              <IconClose size={15} /> Remove
            </button>
          </div>
          <audio controls src={previewUrl} preload="metadata" />
        </div>
      )}

      {error && <p className="faint" style={{ color: 'var(--danger)' }}>{error}</p>}
    </div>
  );
}
