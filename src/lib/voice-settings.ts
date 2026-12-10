"use client";

import { useSyncExternalStore } from "react";
import type { SttEngine } from "@/hooks/useSpeechInput";
import { speechInputSupport } from "@/hooks/useSpeechInput";
import { speechOutputSupported } from "@/hooks/useSpeechOutput";

/** Voice preferences, remembered in this browser (localStorage). */
export type VoiceSettings = {
  voiceOn: boolean; // AI replies are spoken aloud
  rate: number; // speaking speed
  engine: SttEngine; // "live" (browser) or "whisper" (Groq)
  lang: string; // recognition accent
  handsFree: boolean; // auto-listen and auto-submit after a pause
};

const KEY = "mootcourt-voice";
const DEFAULTS: VoiceSettings = { voiceOn: true, rate: 1, engine: "live", lang: "en-IN", handsFree: false };

let cache: VoiceSettings | null = null;
const listeners = new Set<() => void>();

function read(): VoiceSettings {
  if (cache) return cache;
  let stored: Partial<VoiceSettings> = {};
  try {
    stored = JSON.parse(window.localStorage.getItem(KEY) ?? "{}");
  } catch {
    /* storage unavailable: use defaults */
  }
  const merged = { ...DEFAULTS, ...stored };
  // Fall back to Whisper where the browser has no live recognition (e.g. Firefox).
  if (merged.engine === "live" && !speechInputSupport().live) merged.engine = "whisper";
  cache = merged;
  return cache;
}

export function updateVoiceSettings(patch: Partial<VoiceSettings>) {
  cache = { ...read(), ...patch };
  try {
    window.localStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useVoiceSettings(): VoiceSettings {
  return useSyncExternalStore(subscribe, read, () => DEFAULTS);
}

// What this browser can do (false during server rendering).
type Support = { liveInput: boolean; whisperInput: boolean; output: boolean };
const NO_SUPPORT: Support = { liveInput: false, whisperInput: false, output: false };
let supportCache: Support | null = null;
function readSupport(): Support {
  if (!supportCache) {
    const input = speechInputSupport();
    supportCache = { liveInput: input.live, whisperInput: input.whisper, output: speechOutputSupported() };
  }
  return supportCache;
}
const noSubscribe = () => () => {};

export function useSpeechSupport(): Support {
  return useSyncExternalStore(noSubscribe, readSupport, () => NO_SUPPORT);
}
