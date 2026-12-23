import { useCallback, useEffect, useRef, useState } from 'react';
import { selectAudioCodec } from '../lib/mediaProbe';
import type { VoiceRecorderProps } from '../../design-system/components.jsx';

export interface VoiceRecorderController {
  audioBlob: Blob | null;
  durationSec: number;
  voiceProps: VoiceRecorderProps;
  startRecording: () => Promise<void>;
  stopRecording: () => void;
  clear: () => void;
  restore: (blob: Blob | null, duration?: number) => void;
}

/**
 * Headless voice recorder wrapping MediaRecorder + codec selection.
 * Returns props formatted directly for design-system InputBar / VoiceRecorder.
 */
export function useVoiceRecorder(): VoiceRecorderController {
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const elapsedRef = useRef(0);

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

  const stopRecording = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    setRecording(false);
  }, []);

  const startRecording = useCallback(async () => {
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
        if (finalBlob.size > 0) {
          setDurationSec(elapsedRef.current);
          setAudioBlob(finalBlob);
        }
      };

      recorderRef.current = recorder;
      recorder.start(250);
      elapsedRef.current = 0;
      setElapsed(0);
      setRecording(true);
      timerRef.current = setInterval(() => {
        elapsedRef.current += 1;
        setElapsed(elapsedRef.current);
      }, 1000);
    } catch (err) {
      setError(
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Microphone permission denied. Allow mic access in browser settings.'
          : 'Could not start recording. Check microphone availability.',
      );
    }
  }, []);

  const clear = useCallback(() => {
    setAudioBlob(null);
    setDurationSec(0);
    setError(null);
  }, []);

  const restore = useCallback((blob: Blob | null, duration = 0) => {
    setAudioBlob(blob);
    setDurationSec(duration);
    setError(null);
  }, []);

  let voiceProps: VoiceRecorderProps;
  if (recording) {
    voiceProps = {
      state: 'recording',
      seconds: elapsed,
      onStop: stopRecording,
    };
  } else if (error) {
    voiceProps = {
      state: 'error',
      error,
    };
  } else if (audioBlob && previewUrl) {
    voiceProps = {
      state: 'attached',
      src: previewUrl,
      duration: durationSec,
      sizeKb: Math.max(1, Math.round(audioBlob.size / 1024)),
      onRemove: clear,
    };
  } else {
    voiceProps = { state: 'idle' };
  }

  return {
    audioBlob,
    durationSec,
    voiceProps,
    startRecording,
    stopRecording,
    clear,
    restore,
  };
}
