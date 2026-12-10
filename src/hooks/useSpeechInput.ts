"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { normalizeSpokenLegal } from "@/lib/speech";

/**
 * VOICE INPUT
 *  - "live":    the browser's built-in speech recognition (Chrome, Edge, Safari). Free, and the
 *               words appear while you speak (streaming).
 *  - "whisper": records the microphone and sends the audio to /api/transcribe (Groq Whisper,
 *               free tier). Works in every browser (incl. Firefox) and spells legal terms better.
 */
export type SttEngine = "live" | "whisper";
export type SttStatus = "idle" | "listening" | "transcribing";

// Minimal typing for the Web Speech API recognizer (not in TypeScript's DOM types).
type Recognizer = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: SpeechRecognitionResultList }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};
type RecognizerCtor = new () => Recognizer;

function recognizerCtor(): RecognizerCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognizerCtor; webkitSpeechRecognition?: RecognizerCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function speechInputSupport() {
  if (typeof window === "undefined") return { live: false, whisper: false };
  return {
    live: recognizerCtor() !== null,
    whisper: Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== "undefined",
  };
}

const AUDIO_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
const MAX_RECORDING_MS = 5 * 60 * 1000;

type Options = {
  engine: SttEngine;
  lang: string;
  /** A finished piece of speech, already cleaned up (e.g. "p p c" → "PPC"). */
  onText: (text: string) => void;
  /** Words still being recognised (live engine only). */
  onInterim?: (text: string) => void;
  /** The speaker has been silent for `silenceMs` after talking (used by hands-free mode). */
  onSilence?: () => void;
  /** Listening has fully stopped and every final word has been delivered. */
  onStopped?: () => void;
  silenceMs?: number;
};

export function useSpeechInput(opts: Options) {
  const [status, setStatus] = useState<SttStatus>("idle");
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);
  const [level, setLevel] = useState(0);

  // Latest callbacks/options without re-creating start/stop.
  const optsRef = useRef(opts);
  useEffect(() => {
    optsRef.current = opts;
  });

  const wantRef = useRef(false); // user wants to be listening
  const recognizerRef = useRef<Recognizer | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const heardRef = useRef(false);
  const lastSpeechRef = useRef(0);
  const silenceFiredRef = useRef(false);
  const langRef = useRef(opts.lang);

  const markSpeech = () => {
    heardRef.current = true;
    lastSpeechRef.current = Date.now();
    silenceFiredRef.current = false;
  };

  const fail = useCallback((message: string, code?: string) => {
    wantRef.current = false;
    setError({ message, code });
    try {
      recognizerRef.current?.abort();
    } catch {
      /* ignore */
    }
  }, []);

  // ---------------------------------------------------------------- live (browser) engine
  const startLive = useCallback(function startRecognizer() {
    const Ctor = recognizerCtor();
    if (!Ctor) return fail("This browser has no live speech recognition. Use Chrome, Edge or Safari, or switch to Whisper mode.", "unsupported");
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.lang = langRef.current;

    rec.onresult = (e) => {
      markSpeech();
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const t = r[0]?.transcript ?? "";
        if (r.isFinal) {
          const clean = normalizeSpokenLegal(t);
          if (clean) optsRef.current.onText(clean);
        } else {
          interim += t;
        }
      }
      optsRef.current.onInterim?.(normalizeSpokenLegal(interim));
    };
    rec.onerror = (e) => {
      switch (e.error) {
        case "no-speech":
        case "aborted":
          return; // harmless: onend restarts if we still want to listen
        case "language-not-supported":
          if (langRef.current !== "en-US") {
            langRef.current = "en-US"; // retry with US English on the next restart
            return;
          }
          return fail("Speech recognition does not support this language here.", e.error);
        case "not-allowed":
        case "service-not-allowed":
          return fail(
            "Microphone access is blocked. Allow the microphone for this site (click the icon in the address bar), or switch to Whisper mode.",
            e.error,
          );
        case "audio-capture":
          return fail("No microphone was found.", e.error);
        case "network":
          return fail("Live recognition could not reach the browser's speech service. Switch to Whisper mode.", e.error);
        default:
          return fail(`Speech recognition error: ${e.error}`, e.error);
      }
    };
    rec.onend = () => {
      optsRef.current.onInterim?.("");
      // Browsers end recognition after silence or ~1 minute; keep going while the user wants to talk.
      if (wantRef.current) {
        setTimeout(() => {
          if (!wantRef.current) return;
          try {
            startRecognizer();
          } catch {
            setStatus("idle");
          }
        }, 150);
        return;
      }
      recognizerRef.current = null;
      setStatus("idle");
      optsRef.current.onStopped?.();
    };

    recognizerRef.current = rec;
    rec.start();
    setStatus("listening");
  }, [fail]);

  // ---------------------------------------------------------------- whisper (record + upload) engine
  const startWhisper = useCallback(async () => {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch {
      return fail("Microphone access is blocked. Allow the microphone for this site in the address bar.", "not-allowed");
    }
    if (!wantRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    const mimeType = AUDIO_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };

    // Loudness meter + silence detection.
    const audioCtx = new AudioContext();
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 1024;
    audioCtx.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    const meter = setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      const rms = Math.sqrt(samples.reduce((s, x) => s + x * x, 0) / samples.length);
      setLevel(Math.min(1, rms * 8));
      if (rms > 0.02) markSpeech();
    }, 120);
    const maxTimer = setTimeout(() => recorder.state !== "inactive" && recorder.stop(), MAX_RECORDING_MS);

    const release = () => {
      clearInterval(meter);
      clearTimeout(maxTimer);
      stream.getTracks().forEach((t) => t.stop());
      audioCtx.close().catch(() => {});
      setLevel(0);
    };
    cleanupRef.current = release;

    recorder.onstop = async () => {
      release();
      cleanupRef.current = null;
      recorderRef.current = null;
      const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/webm" });
      if (blob.size < 2000) {
        setStatus("idle");
        optsRef.current.onStopped?.();
        return;
      }
      setStatus("transcribing");
      try {
        const ext = blob.type.includes("mp4") ? "mp4" : blob.type.includes("ogg") ? "ogg" : "webm";
        const form = new FormData();
        form.append("audio", blob, `speech.${ext}`);
        const res = await fetch("/api/transcribe", { method: "POST", body: form });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) setError({ message: data.error ?? "Transcription failed. Please try again." });
        else if (data.text) optsRef.current.onText(data.text);
      } catch {
        setError({ message: "Could not reach the server to transcribe your speech." });
      }
      setStatus("idle");
      optsRef.current.onStopped?.();
    };

    recorderRef.current = recorder;
    recorder.start(1000);
    setStatus("listening");
  }, [fail]);

  // ---------------------------------------------------------------- public controls
  const start = useCallback(() => {
    if (wantRef.current) return;
    setError(null);
    wantRef.current = true;
    heardRef.current = false;
    silenceFiredRef.current = false;
    langRef.current = optsRef.current.lang;
    if (optsRef.current.engine === "live") startLive();
    else void startWhisper();
  }, [startLive, startWhisper]);

  const stop = useCallback(() => {
    wantRef.current = false;
    try {
      recognizerRef.current?.stop();
    } catch {
      /* ignore */
    }
    if (recorderRef.current && recorderRef.current.state !== "inactive") recorderRef.current.stop();
  }, []);

  // Silence detection for hands-free mode (both engines).
  useEffect(() => {
    if (status !== "listening") return;
    const t = setInterval(() => {
      const { onSilence, silenceMs = 2500 } = optsRef.current;
      if (!onSilence || !heardRef.current || silenceFiredRef.current) return;
      if (Date.now() - lastSpeechRef.current > silenceMs) {
        silenceFiredRef.current = true;
        onSilence();
      }
    }, 250);
    return () => clearInterval(t);
  }, [status]);

  // Release the microphone when leaving the page.
  useEffect(
    () => () => {
      wantRef.current = false;
      try {
        recognizerRef.current?.abort();
      } catch {
        /* ignore */
      }
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        recorderRef.current.onstop = null;
        recorderRef.current.stop();
      }
      cleanupRef.current?.();
    },
    [],
  );

  return { status, error, level, start, stop, clearError: () => setError(null) };
}
