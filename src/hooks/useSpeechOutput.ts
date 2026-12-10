"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { chunkLong, speakable, splitForSpeech, takeSentences } from "@/lib/speech";

/**
 * VOICE OUTPUT with the browser's built-in voices (free, no API).
 * Agents' answers arrive word by word; complete sentences are spoken as soon as
 * they are finished, so the court starts talking before the agent has finished writing.
 * Each speaker gets a different voice.
 */
export type CourtVoice = "judge" | "prosecution" | "defense";

type Item = { key: string; voice: CourtVoice; text: string };

const STYLE: Record<CourtVoice, { rate: number; pitch: number }> = {
  judge: { rate: 0.94, pitch: 0.85 },
  prosecution: { rate: 1.03, pitch: 1.0 },
  defense: { rate: 1.0, pitch: 1.1 },
};

// Preferred voice names, best first (macOS, Chrome, Windows). Distinct voices per role.
const PREFERRED: Record<CourtVoice, string[]> = {
  judge: ["Daniel", "Google UK English Male", "Arthur", "Oliver", "Microsoft Ryan", "Microsoft George", "Aaron", "Alex", "Tom"],
  prosecution: ["Google UK English Female", "Serena", "Kate", "Martha", "Karen", "Moira", "Microsoft Sonia", "Microsoft Libby", "Samantha", "Victoria"],
  defense: ["Rishi", "Google US English", "Microsoft Guy", "Aaron", "Nathan", "Evan", "Samantha", "Alex", "Tom"],
};
// Novelty / robotic voices we avoid unless nothing else exists.
const AVOID = /Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox|Junior|Ralph|Kathy|Fred|Grandma|Grandpa|Eddy|Flo|Reed|Rocko|Sandy|Shelley/i;

function qualityRank(v: SpeechSynthesisVoice) {
  return /Premium/i.test(v.name) ? 0 : /Enhanced|Natural|Neural/i.test(v.name) ? 1 : 2;
}

export function pickVoices(all: SpeechSynthesisVoice[]): Partial<Record<CourtVoice, SpeechSynthesisVoice>> {
  const english = all.filter((v) => v.lang?.toLowerCase().startsWith("en"));
  const good = english.filter((v) => !AVOID.test(v.name));
  const used = new Set<string>();
  const out: Partial<Record<CourtVoice, SpeechSynthesisVoice>> = {};
  for (const role of ["judge", "prosecution", "defense"] as CourtVoice[]) {
    let choice: SpeechSynthesisVoice | undefined;
    for (const name of PREFERRED[role]) {
      choice = good
        .filter((v) => v.name.includes(name) && !used.has(v.name))
        .sort((a, b) => qualityRank(a) - qualityRank(b))[0];
      if (choice) break;
    }
    choice ??= good.find((v) => !used.has(v.name)) ?? english.find((v) => !used.has(v.name)) ?? good[0] ?? english[0];
    if (choice) {
      out[role] = choice;
      used.add(choice.name);
    }
  }
  return out;
}

export function speechOutputSupported() {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
}

/** Note: when turning voice off, also call `cancel()` to stop the current sentence. */
export function useSpeechOutput({ enabled, rate }: { enabled: boolean; rate: number }) {
  const [speaking, setSpeaking] = useState(false);
  const queueRef = useRef<Item[]>([]);
  const buffersRef = useRef(new Map<string, { voice: CourtVoice; text: string }>());
  const currentRef = useRef<SpeechSynthesisUtterance | null>(null); // kept so Chrome doesn't garbage-collect it
  const voicesRef = useRef<Partial<Record<CourtVoice, SpeechSynthesisVoice>>>({});
  const idleListenersRef = useRef(new Set<() => void>());
  const settingsRef = useRef({ enabled, rate });
  useEffect(() => {
    settingsRef.current = { enabled, rate };
  });

  useEffect(() => {
    if (!speechOutputSupported()) return;
    const load = () => {
      voicesRef.current = pickVoices(window.speechSynthesis.getVoices());
    };
    window.speechSynthesis.cancel(); // clear anything left over from another page
    load();
    window.speechSynthesis.addEventListener("voiceschanged", load);
    return () => {
      window.speechSynthesis.removeEventListener("voiceschanged", load);
      window.speechSynthesis.cancel();
    };
  }, []);

  const pump = useCallback(function pumpQueue() {
    if (!speechOutputSupported() || currentRef.current) return;
    const item = queueRef.current.shift();
    if (!item) {
      setSpeaking(false);
      idleListenersRef.current.forEach((fn) => fn());
      return;
    }
    const text = speakable(item.text);
    if (!text) return pumpQueue();

    const u = new SpeechSynthesisUtterance(text);
    const voice = voicesRef.current[item.voice];
    if (voice) {
      u.voice = voice;
      u.lang = voice.lang;
    } else {
      u.lang = "en-GB";
    }
    u.rate = Math.min(2, STYLE[item.voice].rate * settingsRef.current.rate);
    u.pitch = STYLE[item.voice].pitch;

    let finished = false;
    const next = () => {
      if (finished) return;
      finished = true;
      clearTimeout(watchdog);
      if (currentRef.current === u) currentRef.current = null;
      pumpQueue();
    };
    // Some browsers occasionally never fire "end"; never let the queue get stuck.
    const watchdog = setTimeout(() => {
      if (currentRef.current === u) window.speechSynthesis.cancel();
      next();
    }, Math.max(5000, (text.length * 110) / u.rate));
    u.onend = next;
    u.onerror = next;

    currentRef.current = u;
    setSpeaking(true);
    window.speechSynthesis.speak(u);
  }, []);

  const enqueue = useCallback(
    (key: string, voice: CourtVoice, pieces: string[]) => {
      if (!settingsRef.current.enabled || !speechOutputSupported()) return;
      for (const p of pieces) if (p.trim()) queueRef.current.push({ key, voice, text: p });
      pump();
    },
    [pump],
  );

  /** Speak a whole text (e.g. a saved message or a replay). */
  const say = useCallback(
    (voice: CourtVoice, text: string, key = "say") => enqueue(key, voice, splitForSpeech(text)),
    [enqueue],
  );

  /** Feed streaming words; finished sentences are spoken immediately. */
  const feed = useCallback(
    (key: string, voice: CourtVoice, delta: string) => {
      if (!settingsRef.current.enabled) return;
      const b = buffersRef.current.get(key) ?? { voice, text: "" };
      b.text += delta;
      const { sentences, rest } = takeSentences(b.text);
      b.text = rest;
      buffersRef.current.set(key, b);
      if (sentences.length) enqueue(key, voice, sentences.flatMap((s) => chunkLong(s)));
    },
    [enqueue],
  );

  /** The stream for `key` is complete: speak whatever is left. */
  const end = useCallback(
    (key: string) => {
      const b = buffersRef.current.get(key);
      buffersRef.current.delete(key);
      if (b?.text.trim()) enqueue(key, b.voice, chunkLong(b.text.trim()));
    },
    [enqueue],
  );

  /** Throw away a stream's unspoken words (the agent restarted its answer). */
  const discard = useCallback((key: string) => {
    buffersRef.current.delete(key);
    queueRef.current = queueRef.current.filter((i) => i.key !== key);
  }, []);

  const cancel = useCallback(() => {
    queueRef.current = [];
    buffersRef.current.clear();
    currentRef.current = null;
    if (speechOutputSupported()) window.speechSynthesis.cancel();
    setSpeaking(false);
  }, []);

  /** Run `fn` every time the voice queue becomes empty. Returns an unsubscribe function. */
  const onIdle = useCallback((fn: () => void) => {
    idleListenersRef.current.add(fn);
    return () => {
      idleListenersRef.current.delete(fn);
    };
  }, []);

  const isBusy = useCallback(() => Boolean(currentRef.current) || queueRef.current.length > 0, []);

  return { speaking, say, feed, end, discard, cancel, onIdle, isBusy };
}
