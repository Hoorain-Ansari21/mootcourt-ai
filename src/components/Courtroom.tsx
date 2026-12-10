"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Gavel,
  Hand,
  Loader2,
  Send,
  Flag,
  Lightbulb,
  X,
  RotateCcw,
  Mic,
  Square,
  Volume2,
  VolumeX,
  Settings2,
  RefreshCw,
} from "lucide-react";
import MessageBubble from "./MessageBubble";
import LiveBubble, { type LiveState } from "./LiveBubble";
import Scorecard from "./Scorecard";
import type { AgentRole, CaseBrief, CourtEvent, MessageRow, Phase, TrialRow } from "@/lib/types";
import { opposingSide, sideLabel } from "@/lib/types";
import { CourtRequestError, postCourtStream, postJson } from "@/lib/court-client";
import { useSpeechInput } from "@/hooks/useSpeechInput";
import { useSpeechOutput, type CourtVoice } from "@/hooks/useSpeechOutput";
import { updateVoiceSettings, useSpeechSupport, useVoiceSettings } from "@/lib/voice-settings";

const MAX_ROUNDS = 5;

const PHASES: { key: Phase; label: string }[] = [
  { key: "opening", label: "Opening" },
  { key: "arguments", label: "Arguments" },
  { key: "closing", label: "Closing" },
  { key: "completed", label: "Judgment" },
];

const PLACEHOLDER: Record<Phase, string> = {
  opening: "Deliver your opening statement (type, or press Speak): your theory of the case, the key evidence, and the law you rely on (e.g. section 379 PPC)…",
  arguments: "Make your argument (type, or press Speak). Cite provisions precisely, e.g. 'section 103 CrPC' or 'Article 38 QSO'. The judge verifies every citation.",
  closing: "Deliver your closing argument. Summarise why the court should decide in your favour…",
  completed: "The trial is over.",
};

const GROUNDS = [
  ["misstates_facts", "Misstates the facts"],
  ["no_evidence_on_record", "No evidence on record"],
  ["wrong_law", "Wrong law cited"],
  ["inadmissible_evidence", "Inadmissible evidence"],
  ["speculation", "Speculation"],
  ["irrelevant", "Irrelevant"],
] as const;

type Busy = null | "turn" | "object" | "closing" | "verdict";

/** Appends a dictated phrase to what is already in the box. */
function joinSpeech(prev: string, phrase: string) {
  const p = phrase.trim();
  if (!p) return prev;
  if (!prev.trim()) return p.charAt(0).toUpperCase() + p.slice(1);
  return prev.replace(/\s*$/, " ") + p;
}

export default function Courtroom(props: {
  initialTrial: TrialRow;
  initialMessages: MessageRow[];
  caseTitle: string;
  brief: CaseBrief | null;
  justStarted?: boolean;
}) {
  const [trial, setTrial] = useState(props.initialTrial);
  const [messages, setMessages] = useState(props.initialMessages);
  const [text, setText] = useState("");
  const [interim, setInterim] = useState("");
  const [busy, setBusy] = useState<Busy>(null);
  const [live, setLive] = useState<LiveState | null>(null);
  const [error, setError] = useState<{ message: string; reload?: boolean } | null>(null);
  const [objecting, setObjecting] = useState(false);
  const [ground, setGround] = useState<string>(GROUNDS[0][0]);
  const [reason, setReason] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  const opp = sideLabel(opposingSide(trial.user_side));
  const closingDelivered = messages.some((m) => m.role === "user" && m.phase === "closing");
  const needsVerdict = trial.phase === "closing" && closingDelivered;
  const hasOpposing = messages.some((m) => m.role === "opposing");
  const inputOpen = trial.phase !== "completed" && !needsVerdict;

  // ------------------------------------------------------------------ voice output
  const settings = useVoiceSettings();
  const support = useSpeechSupport();
  const voiceOn = settings.voiceOn && support.output;
  const { speaking, say, feed, end, discard, cancel, isBusy: voiceBusy } = useSpeechOutput({
    enabled: voiceOn,
    rate: settings.rate,
  });

  const voiceFor = useCallback(
    (role: AgentRole): CourtVoice => (role === "opposing" ? opposingSide(trial.user_side) : "judge"),
    [trial.user_side],
  );

  const speakMessage = useCallback(
    (m: MessageRow) => {
      const key = `msg-${m.id}`;
      if (m.role === "opposing") say(voiceFor("opposing"), m.content, key);
      else if (m.role === "judge") say("judge", m.content, key);
      else if (m.role === "system") {
        if (m.content.startsWith("OBJECTION")) {
          const detail = m.content.replace(/^OBJECTION by the [^—]+—\s*/, "");
          say(voiceFor("opposing"), `Objection, My Lord! ${detail.charAt(0).toUpperCase()}${detail.slice(1)}`, key);
        } else {
          say("judge", m.content, key);
        }
      }
    },
    [say, voiceFor],
  );

  // ------------------------------------------------------------------ streaming events
  const streamKeyRef = useRef("");
  const streamedRef = useRef(false);
  const busyRef = useRef<Busy>(null);
  const textRef = useRef("");
  useEffect(() => {
    busyRef.current = busy;
  });

  const handleEvent = useCallback(
    (e: CourtEvent, added: number[], optimisticId?: number) => {
      switch (e.type) {
        case "speaker":
          streamKeyRef.current = `${e.role}-${Date.now()}`;
          streamedRef.current = false;
          setLive({ role: e.role, text: "", tools: [] });
          break;
        case "tool":
          setLive((l) => {
            if (!l || l.role !== e.role) return l;
            if (e.status === "start") return { ...l, tools: [...l.tools, { tool: e.tool, status: "start" }] };
            const tools = [...l.tools];
            const i = tools.findIndex((t) => t.tool === e.tool && t.status === "start");
            const done = { tool: e.tool, status: "done" as const, summary: e.summary, ok: e.ok };
            if (i >= 0) tools[i] = done;
            else tools.push(done);
            return { ...l, tools };
          });
          break;
        case "delta":
          setLive((l) =>
            l && l.role === e.role ? { ...l, text: l.text + e.text } : { role: e.role, text: e.text, tools: [] },
          );
          feed(streamKeyRef.current, voiceFor(e.role), e.text); // speak each sentence as soon as it is complete
          streamedRef.current = true;
          break;
        case "reset":
          setLive((l) => (l && l.role === e.role ? { ...l, text: "" } : l));
          discard(streamKeyRef.current);
          streamedRef.current = false;
          break;
        case "message": {
          const m = e.message;
          added.push(m.id);
          setMessages((prev) => [...prev.filter((x) => !(m.role === "user" && x.id === optimisticId)), m]);
          if (m.role === "opposing" || m.role === "judge") {
            setLive(null);
            if (streamedRef.current) end(streamKeyRef.current);
            else speakMessage(m);
            streamedRef.current = false;
          } else if (m.role === "system") {
            speakMessage(m);
          }
          break;
        }
        case "trial":
        case "done":
          setTrial(e.trial);
          break;
      }
    },
    [feed, discard, end, speakMessage, voiceFor],
  );

  /** Calls a streaming court route; on failure the server has rolled back, so we do too. */
  const runStream = useCallback(
    async (kind: Exclude<Busy, null>, path: string, body: unknown, optimistic?: MessageRow) => {
      setBusy(kind);
      busyRef.current = kind;
      setError(null);
      const added: number[] = [];
      try {
        await postCourtStream(`/api/trials/${trial.id}/${path}`, body, (e) => handleEvent(e, added, optimistic?.id));
        return true;
      } catch (err) {
        const interrupted = err instanceof CourtRequestError && err.interrupted;
        setMessages((prev) => prev.filter((m) => m.id !== optimistic?.id && (interrupted || !added.includes(m.id))));
        cancel();
        setError({
          message: interrupted
            ? "The connection to the court was interrupted. Reload the page to see the latest proceedings."
            : err instanceof Error
              ? err.message
              : "Something went wrong.",
          reload: interrupted,
        });
        return false;
      } finally {
        setLive(null);
        setBusy(null);
        busyRef.current = null;
      }
    },
    [trial.id, handleEvent, cancel],
  );

  const submit = useCallback(async () => {
    const content = textRef.current.trim();
    if (content.length < 15 || busyRef.current) return;
    const phaseBefore = trial.phase;
    textRef.current = "";
    setText("");
    setInterim("");
    // Show the student's words immediately (the server sends back the saved copy).
    const optimistic: MessageRow = {
      id: -Date.now(),
      trial_id: trial.id,
      role: "user",
      phase: phaseBefore,
      content,
      sources: [],
      tool_trace: [],
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimistic]);
    const ok = await runStream("turn", "turn", { text: content }, optimistic);
    if (!ok) {
      textRef.current = content;
      setText(content); // put the argument back so nothing is lost
      return;
    }
    if (phaseBefore === "closing") await runStream("verdict", "verdict", {});
  }, [trial.id, trial.phase, runStream]);

  async function object() {
    if (reason.trim().length < 10) return setError({ message: "Give a short reason for the objection (10+ characters)." });
    const ok = await runStream("object", "object", { ground, reason: reason.trim() });
    if (ok) {
      setObjecting(false);
      setReason("");
    }
  }

  async function toClosing() {
    setBusy("closing");
    setError(null);
    try {
      const data = await postJson(`/api/trials/${trial.id}/closing`, {});
      setMessages((prev) => [...prev, ...data.messages]);
      setTrial(data.trial);
      data.messages.forEach(speakMessage);
    } catch (err) {
      setError({ message: err instanceof Error ? err.message : "Something went wrong." });
    } finally {
      setBusy(null);
    }
  }

  // ------------------------------------------------------------------ voice input
  const micAvailable = settings.engine === "live" ? support.liveInput : support.whisperInput;
  const pendingSubmitRef = useRef(false);
  const stopMicRef = useRef<() => void>(() => {});

  const {
    status: micStatus,
    error: micError,
    level,
    start: startMic,
    stop: stopMic,
    clearError: clearMicError,
  } = useSpeechInput({
    engine: settings.engine,
    lang: settings.lang,
    onText: (t) => {
      // Update the ref immediately: hands-free may submit in the same tick.
      textRef.current = joinSpeech(textRef.current, t);
      setText(textRef.current);
    },
    onInterim: setInterim,
    // Hands-free: a pause of 2.5 s after speaking submits the argument.
    onSilence: settings.handsFree
      ? () => {
          pendingSubmitRef.current = true;
          stopMicRef.current();
        }
      : undefined,
    onStopped: () => {
      setInterim("");
      if (pendingSubmitRef.current) {
        pendingSubmitRef.current = false;
        void submit();
      }
    },
  });
  useEffect(() => {
    stopMicRef.current = stopMic;
  }, [stopMic]);

  const listening = micStatus === "listening";

  function toggleMic() {
    if (listening) return stopMic();
    if (micStatus === "transcribing") return;
    cancel(); // start talking = interrupt the AI voice
    clearMicError();
    startMic();
  }

  function onSubmitClick() {
    if (listening) {
      pendingSubmitRef.current = true; // submit once the last words are recognised
      stopMic();
    } else {
      void submit();
    }
  }

  // Hands-free loop: listen whenever it's your turn and the court has finished speaking.
  useEffect(() => {
    if (!settings.handsFree || !micAvailable || !inputOpen || objecting) return;
    if (busy || speaking || micStatus !== "idle" || micError) return;
    const t = setTimeout(() => {
      if (!voiceBusy() && !busyRef.current) startMic();
    }, 700);
    return () => clearTimeout(t);
  }, [settings.handsFree, micAvailable, inputOpen, objecting, busy, speaking, micStatus, micError, startMic, voiceBusy]);

  // Stop listening when the trial ends.
  useEffect(() => {
    if (!inputOpen && listening) stopMic();
  }, [inputOpen, listening, stopMic]);

  // Read the prosecution's opening aloud right after "Argue for the Defense".
  const introSpokenRef = useRef(false);
  useEffect(() => {
    if (!props.justStarted || introSpokenRef.current || !voiceOn) return;
    introSpokenRef.current = true;
    props.initialMessages.forEach(speakMessage);
    window.history.replaceState(null, "", window.location.pathname);
  }, [props.justStarted, props.initialMessages, voiceOn, speakMessage]);

  // Keep the newest words in view.
  const liveChunk = Math.floor((live?.text.length ?? 0) / 160);
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, live?.role, live?.tools.length, liveChunk, busy]);

  function toggleVoice() {
    if (voiceOn) cancel();
    updateVoiceSettings({ voiceOn: !settings.voiceOn });
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
      <div className="min-w-0 space-y-4">
        <header className="rounded-xl border border-ink/10 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <Link href={`/cases/${trial.case_id}`} className="text-sm text-ink-soft hover:text-gold">
                ← Case brief
              </Link>
              <h1 className="truncate text-2xl">{props.caseTitle}</h1>
            </div>
            <span
              className={`rounded-full px-3 py-1 text-sm font-medium ${
                trial.user_side === "defense" ? "bg-navy-soft text-navy" : "bg-maroon-soft text-maroon"
              }`}
            >
              You: {sideLabel(trial.user_side)}
            </span>
          </div>
          <PhaseBar phase={trial.phase} round={trial.round} />
        </header>

        {trial.phase === "completed" && trial.verdict && trial.score != null && (
          <Scorecard verdict={trial.verdict} score={trial.score} />
        )}

        <div className="space-y-4">
          {messages.map((m) => (
            <MessageBubble
              key={m.id}
              m={m}
              userSide={trial.user_side}
              onSpeak={support.output && m.role !== "user" ? () => speakMessage(m) : undefined}
            />
          ))}
          {live && <LiveBubble live={live} userSide={trial.user_side} />}
          {busy && !live && (
            <div className="flex items-center gap-2 text-sm text-ink-soft">
              <Loader2 className="h-4 w-4 animate-spin text-gold" aria-hidden />
              {busy === "closing" ? "The court is moving to closing arguments…" : "The court is considering…"}
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {error && (
          <div className="flex items-start justify-between gap-3 rounded-lg bg-maroon-soft px-4 py-3 text-sm text-maroon">
            <span>{error.message}</span>
            <span className="flex shrink-0 items-center gap-2">
              {error.reload && (
                <button onClick={() => window.location.reload()} className="inline-flex items-center gap-1 font-medium underline">
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Reload
                </button>
              )}
              <button onClick={() => setError(null)} aria-label="Dismiss">
                <X className="h-4 w-4" />
              </button>
            </span>
          </div>
        )}

        {trial.phase === "completed" ? (
          <div className="flex flex-wrap gap-3">
            <Link
              href={`/cases/${trial.case_id}`}
              className="inline-flex items-center gap-2 rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-parchment"
            >
              <RotateCcw className="h-4 w-4" aria-hidden /> Argue this case again
            </Link>
            <Link href="/dashboard" className="rounded-lg border border-ink/20 px-4 py-2.5 text-sm font-medium">
              Back to dashboard
            </Link>
            {speaking && <StopVoiceButton onClick={cancel} />}
          </div>
        ) : needsVerdict ? (
          <button
            onClick={() => runStream("verdict", "verdict", {})}
            disabled={busy !== null}
            className="inline-flex items-center gap-2 rounded-lg bg-gold px-5 py-3 font-medium text-ink disabled:opacity-60"
          >
            <Gavel className="h-5 w-5" aria-hidden /> Request the verdict
          </button>
        ) : (
          <div className="space-y-2 rounded-xl border border-ink/15 bg-white p-3 shadow-lg sm:sticky sm:bottom-3">
            {/* ---------------- voice bar ---------------- */}
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {micAvailable && (
                <button
                  onClick={toggleMic}
                  disabled={busy !== null || micStatus === "transcribing"}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 font-medium disabled:opacity-50 ${
                    listening ? "bg-maroon text-white" : "bg-gold text-ink hover:bg-gold/90"
                  }`}
                  aria-pressed={listening}
                >
                  {listening ? <Square className="h-4 w-4" aria-hidden /> : micStatus === "transcribing" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Mic className="h-4 w-4" aria-hidden />}
                  {listening ? "Stop" : micStatus === "transcribing" ? "Transcribing…" : "Speak"}
                </button>
              )}
              {listening && <ListeningIndicator level={settings.engine === "whisper" ? level : null} handsFree={settings.handsFree} />}
              {support.output && (
                <button
                  onClick={toggleVoice}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-ink/15 px-3 py-2 hover:bg-ink/5"
                  aria-pressed={voiceOn}
                  title="Read the court's replies aloud"
                >
                  {voiceOn ? <Volume2 className="h-4 w-4 text-gold" aria-hidden /> : <VolumeX className="h-4 w-4" aria-hidden />}
                  Voice {voiceOn ? "on" : "off"}
                </button>
              )}
              {speaking && <StopVoiceButton onClick={cancel} />}
              {micAvailable && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-ink/15 px-3 py-2 hover:bg-ink/5" title="Listen automatically and submit after a pause">
                  <input
                    type="checkbox"
                    checked={settings.handsFree}
                    onChange={(e) => {
                      updateVoiceSettings({ handsFree: e.target.checked });
                      if (!e.target.checked && listening) stopMic();
                    }}
                    className="accent-[#b58a3c]"
                  />
                  Hands-free
                </label>
              )}
              {(support.liveInput || support.whisperInput || support.output) && (
                <button
                  onClick={() => setShowSettings((v) => !v)}
                  className="ml-auto rounded-lg p-2 text-ink-soft hover:bg-ink/5 hover:text-ink"
                  aria-label="Voice settings"
                  aria-expanded={showSettings}
                >
                  <Settings2 className="h-4 w-4" aria-hidden />
                </button>
              )}
            </div>

            {showSettings && (
              <VoiceSettingsPanel
                engine={settings.engine}
                lang={settings.lang}
                rate={settings.rate}
                canLive={support.liveInput}
                canWhisper={support.whisperInput}
                canSpeak={support.output}
                disabled={listening}
              />
            )}

            {micError && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg bg-maroon-soft px-3 py-2 text-sm text-maroon">
                <span>{micError.message}</span>
                {settings.engine === "live" && support.whisperInput && (
                  <button
                    onClick={() => {
                      clearMicError();
                      updateVoiceSettings({ engine: "whisper" });
                    }}
                    className="font-medium underline"
                  >
                    Use Whisper mode
                  </button>
                )}
              </div>
            )}

            {objecting && (
              <div className="space-y-2 rounded-lg bg-maroon-soft p-3">
                <p className="text-sm font-medium text-maroon">Object to the {opp}&apos;s last statement</p>
                <div className="flex flex-wrap gap-2">
                  <select
                    value={ground}
                    onChange={(e) => setGround(e.target.value)}
                    className="rounded-md border border-ink/20 bg-white px-2 py-1.5 text-sm"
                  >
                    {GROUNDS.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                  <input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Reason, e.g. 'Case file ¶5 says the recovery was witnessed only by police'"
                    className="min-w-0 flex-1 rounded-md border border-ink/20 bg-white px-2 py-1.5 text-sm"
                  />
                  <button
                    onClick={object}
                    disabled={busy !== null}
                    className="rounded-md bg-maroon px-3 py-1.5 text-sm font-medium text-white disabled:opacity-60"
                  >
                    Object!
                  </button>
                </div>
              </div>
            )}

            <textarea
              value={text}
              onChange={(e) => {
                textRef.current = e.target.value;
                setText(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) onSubmitClick();
              }}
              disabled={busy !== null}
              rows={4}
              placeholder={PLACEHOLDER[trial.phase]}
              className="w-full resize-y rounded-lg border border-ink/15 px-3 py-2 text-sm outline-none focus:border-gold focus:ring-2 focus:ring-gold/30 disabled:bg-ink/5"
            />
            {interim && <p className="-mt-1 px-1 text-sm italic text-ink-soft">…{interim}</p>}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                {hasOpposing && (
                  <button
                    onClick={() => setObjecting((v) => !v)}
                    disabled={busy !== null}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-maroon/40 px-3 py-2 text-sm text-maroon hover:bg-maroon-soft disabled:opacity-60"
                  >
                    <Hand className="h-4 w-4" aria-hidden /> Objection
                  </button>
                )}
                {trial.phase === "arguments" && trial.round >= 1 && (
                  <button
                    onClick={toClosing}
                    disabled={busy !== null}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-ink/20 px-3 py-2 text-sm hover:bg-ink/5 disabled:opacity-60"
                  >
                    <Flag className="h-4 w-4" aria-hidden /> Proceed to closing
                  </button>
                )}
              </div>
              <button
                onClick={onSubmitClick}
                disabled={busy !== null || (!listening && text.trim().length < 15)}
                className="inline-flex items-center gap-2 rounded-lg bg-ink px-4 py-2 text-sm font-medium text-parchment hover:bg-ink-soft disabled:opacity-50"
              >
                <Send className="h-4 w-4" aria-hidden />
                {listening ? "Stop & submit" : trial.phase === "closing" ? "Deliver closing" : "Address the court"}
              </button>
            </div>
            <p className="text-xs text-ink-soft">
              Ctrl + Enter to submit{micAvailable ? " · Press Speak and argue out loud; you can edit the text before submitting" : ""}
            </p>
          </div>
        )}
      </div>

      <aside className="space-y-4 lg:sticky lg:top-4 lg:self-start">
        {props.brief && <BriefPanel brief={props.brief} />}
        <div className="rounded-xl border border-ink/10 bg-white p-4 text-sm">
          <h2 className="mb-2 flex items-center gap-1.5 text-base">
            <Lightbulb className="h-4 w-4 text-gold" aria-hidden /> Advocacy tips
          </h2>
          <ul className="list-disc space-y-1.5 pl-4 text-ink-soft">
            <li>Cite precisely: the judge checks every section you mention against the law library.</li>
            <li>Refer to the record (FIR, statements, recovery memo). Invented facts lose marks.</li>
            <li>Use the Objection button when the {opp} misstates the facts.</li>
            <li>You have up to {MAX_ROUNDS} rounds of argument before closing.</li>
            <li>Speaking? Say &ldquo;section 379 P P C&rdquo; clearly. Hands-free submits when you pause.</li>
          </ul>
        </div>
      </aside>
    </div>
  );
}

function StopVoiceButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="inline-flex items-center gap-1.5 rounded-lg border border-ink/15 px-3 py-2 text-sm hover:bg-ink/5"
    >
      <VolumeX className="h-4 w-4" aria-hidden /> Stop speaking
    </button>
  );
}

function ListeningIndicator({ level, handsFree }: { level: number | null; handsFree: boolean }) {
  return (
    <span className="inline-flex items-center gap-2 text-maroon">
      <span className="relative flex h-2.5 w-2.5">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-maroon opacity-60" />
        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-maroon" />
      </span>
      {level !== null && (
        <span className="h-1.5 w-16 overflow-hidden rounded-full bg-ink/10" aria-hidden>
          <span className="block h-full bg-maroon transition-[width] duration-100" style={{ width: `${Math.round(level * 100)}%` }} />
        </span>
      )}
      {handsFree ? "Listening (pause to submit)" : "Listening…"}
    </span>
  );
}

function VoiceSettingsPanel(p: {
  engine: "live" | "whisper";
  lang: string;
  rate: number;
  canLive: boolean;
  canWhisper: boolean;
  canSpeak: boolean;
  disabled: boolean;
}) {
  const field = "w-full rounded-md border border-ink/20 bg-white px-2 py-1.5 text-sm disabled:opacity-60";
  return (
    <div className="grid gap-3 rounded-lg bg-ink/5 p-3 text-sm sm:grid-cols-3">
      {(p.canLive || p.canWhisper) && (
        <label className="space-y-1">
          <span className="block text-xs font-medium text-ink-soft">Speech recognition</span>
          <select
            value={p.engine}
            disabled={p.disabled}
            onChange={(e) => updateVoiceSettings({ engine: e.target.value as "live" | "whisper" })}
            className={field}
          >
            {p.canLive && <option value="live">Live: words appear as you speak</option>}
            {p.canWhisper && <option value="whisper">Whisper: more accurate legal terms</option>}
          </select>
        </label>
      )}
      {p.canLive && p.engine === "live" && (
        <label className="space-y-1">
          <span className="block text-xs font-medium text-ink-soft">Your accent</span>
          <select value={p.lang} disabled={p.disabled} onChange={(e) => updateVoiceSettings({ lang: e.target.value })} className={field}>
            <option value="en-IN">English (Pakistan / South Asia)</option>
            <option value="en-GB">English (UK)</option>
            <option value="en-US">English (US)</option>
          </select>
        </label>
      )}
      {p.canSpeak && (
        <label className="space-y-1">
          <span className="block text-xs font-medium text-ink-soft">Voice speed</span>
          <select value={p.rate} onChange={(e) => updateVoiceSettings({ rate: Number(e.target.value) })} className={field}>
            <option value={0.85}>Slow</option>
            <option value={1}>Normal</option>
            <option value={1.15}>Fast</option>
            <option value={1.3}>Very fast</option>
          </select>
        </label>
      )}
      <p className="text-xs text-ink-soft sm:col-span-3">
        Live mode uses your browser&apos;s free speech service (best in Chrome or Edge). Whisper mode records your
        turn and transcribes it with Groq&apos;s free tier, which spells legal terms more reliably.
        Replies are read by your computer&apos;s built-in voices.
      </p>
    </div>
  );
}

function PhaseBar({ phase, round }: { phase: Phase; round: number }) {
  const current = PHASES.findIndex((p) => p.key === phase);
  return (
    <ol className="mt-3 grid grid-cols-4 gap-1 text-xs">
      {PHASES.map((p, i) => (
        <li key={p.key}>
          <div className={`h-1.5 rounded-full ${i < current ? "bg-gold" : i === current ? "bg-ink" : "bg-ink/10"}`} />
          <p className={`mt-1 ${i === current ? "font-semibold text-ink" : "text-ink-soft"}`}>
            {p.label}
            {p.key === "arguments" && phase === "arguments" ? ` (${round}/${MAX_ROUNDS})` : ""}
          </p>
        </li>
      ))}
    </ol>
  );
}

function BriefPanel({ brief }: { brief: CaseBrief }) {
  return (
    <div className="rounded-xl border border-ink/10 bg-white p-4 text-sm">
      <h2 className="mb-2 text-base">Case at a glance</h2>
      <div className="mb-3 flex flex-wrap gap-1">
        {brief.charges.map((c, i) => (
          <span key={i} className="cite-chip" title={c.offence}>
            {c.act} {c.act === "QSO" ? "Art." : "s."}
            {c.section_no}
          </span>
        ))}
      </div>
      <p className="mb-1 font-medium">Key facts</p>
      <ul className="list-disc space-y-1 pl-4 text-ink-soft">
        {brief.key_facts.slice(0, 6).map((f, i) => (
          <li key={i}>{f}</li>
        ))}
      </ul>
    </div>
  );
}
