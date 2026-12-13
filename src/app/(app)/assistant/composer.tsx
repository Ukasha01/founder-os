"use client";

import { stripMarkdown } from "@/lib/ai/reply";
import { useEffect, useRef, useState } from "react";
import { askAssistant } from "./actions";
import { uploadAssistantFile } from "@/lib/ai/upload";
import { SubmitButton } from "@/components/submit-button";
import { input } from "@/lib/ui";
import { MESSAGES, classifyRecognitionError, diagnose, micPermissionState, type VoiceIssue } from "@/lib/voice";

// Minimal typing for the browser speech APIs (not in TypeScript's DOM lib everywhere).
type Rec = { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null };
type RecCtor = new () => Rec;
const LANGS = [["en-US", "English"], ["ur-PK", "اردو (Urdu)"], ["en-IN", "English (accent: South Asia)"]] as const;
const store = { get: (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };

export function Composer({ enabled, lastReply }: { enabled: boolean; lastReply: { id: string; text: string } | null }) {
  const form = useRef<HTMLFormElement>(null);
  const rec = useRef<Rec | null>(null);
  const [text, setText] = useState("");
  const [listening, setListening] = useState(false);
  const [voice, setVoice] = useState(false);
  const [lang, setLang] = useState("en-US");
  const [autoSend, setAutoSend] = useState(true);
  const [speak, setSpeak] = useState(false);
  const [supported, setSupported] = useState(false);
  const [msg, setMsg] = useState("");
  const [files, setFiles] = useState<{ path: string; name: string }[]>([]);
  const [uploading, setUploading] = useState(false);
  const attach = async (list: FileList | null) => {
    const f = list?.[0]; if (!f) return;
    setUploading(true); setMsg("");
    const r = await uploadAssistantFile(f);
    if ("error" in r) setMsg(r.error); else setFiles((x) => [...x, r].slice(0, 2));
    setUploading(false);
  };

  useEffect(() => {
    const t = setTimeout(() => {
      const w = window as unknown as { SpeechRecognition?: RecCtor; webkitSpeechRecognition?: RecCtor };
      setSupported(!!(w.SpeechRecognition || w.webkitSpeechRecognition));
      setLang(store.get("fos-lang", "en-US")); setAutoSend(store.get("fos-autosend", "1") === "1"); setSpeak(store.get("fos-speak", "0") === "1");
    }, 0);
    return () => clearTimeout(t);
  }, []);

  // Read the newest reply aloud once (only if switched on).
  useEffect(() => {
    if (!speak || !lastReply || !("speechSynthesis" in window)) return;
    const key = `fos-spoken-${lastReply.id}`;
    if (store.get(key, "") === "1") return;
    store.set(key, "1");
    const u = new SpeechSynthesisUtterance(stripMarkdown(lastReply.text).slice(0, 600));
    u.lang = lang; window.speechSynthesis.cancel(); window.speechSynthesis.speak(u);
  }, [speak, lastReply, lang]);

  const say = (issue: VoiceIssue | null) => setMsg(issue && issue !== "ignore" ? MESSAGES[issue] : "");
  const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  const start = async () => {
    if (listening) return;
    const w = window as unknown as { SpeechRecognition?: RecCtor; webkitSpeechRecognition?: RecCtor };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) return say("unsupported");
    if (!window.isSecureContext) return say("insecure_context");
    setMsg("");
    // Ask for the microphone first so the browser shows its permission prompt, but only where that is safe:
    // when permission is still undecided, and never on iOS (opening the mic first can stop Safari's recogniser).
    const state = await micPermissionState();
    if (state === "denied") return say(await diagnose() ?? "permission_denied");
    if (state === "prompt" && !isIOS()) { const issue = await diagnose(); if (issue) return say(issue); }

    const r = new Ctor();
    r.lang = lang; r.interimResults = true; r.continuous = false;
    let finalText = "", failed = false;
    r.onresult = (e) => { finalText = Array.from(e.results).map((x) => x[0].transcript).join(" ").trim(); setText(finalText); setVoice(true); };
    r.onerror = async (e) => {
      failed = true;
      // "not-allowed" is reported for several different causes. Check the real microphone before blaming permission.
      const probe = ["not-allowed", "service-not-allowed", "audio-capture"].includes(e.error) ? await diagnose() : null;
      say(classifyRecognitionError(e.error, probe));
    };
    r.onend = () => { setListening(false); if (!failed && autoSend && finalText) setTimeout(() => form.current?.requestSubmit(), 50); };
    rec.current = r;
    try { r.start(); setListening(true); } catch { say("unknown"); }
  };
  const testMic = async () => { setMsg("Testing the microphone…"); const issue = await diagnose(); setMsg(issue ? MESSAGES[issue] : "The microphone works. If voice still fails, the browser's speech service is the problem, not permission."); };
  const stop = () => rec.current?.stop();

  return (
    <div className="sticky bottom-20 mt-6 md:bottom-4">
      {msg && <p role="alert" className="mb-2 rounded-xl bg-amber-50 p-2 text-sm text-amber-900">{msg}</p>}
      <form ref={form} action={askAssistant} onSubmit={() => { setTimeout(() => setFiles([]), 0); }} className="flex items-center gap-2 rounded-2xl border border-line bg-surface p-2 shadow-pop">
        <input type="hidden" name="voice" value={voice ? "1" : "0"} />
        {files.map((f) => <input key={f.path} type="hidden" name="file" value={f.path} />)}
        <label aria-label="Attach a photo, screenshot or PDF" title="Attach a photo, screenshot or PDF" className={`grid h-10 w-10 shrink-0 cursor-pointer place-items-center rounded-full bg-tint text-lg transition hover:bg-line active:scale-90 ${!enabled || uploading ? "pointer-events-none opacity-50" : ""}`}>
          {uploading ? "…" : "📎"}
          <input type="file" accept="image/*,application/pdf" className="sr-only" disabled={!enabled || uploading || files.length >= 2} onChange={(e) => { void attach(e.target.files); e.target.value = ""; }} />
        </label>
        {supported && (
          <button type="button" onClick={listening ? stop : () => void start()} disabled={!enabled} aria-pressed={listening} aria-label={listening ? "Stop listening" : "Speak"}
            className={`grid h-10 w-10 shrink-0 place-items-center rounded-full transition active:scale-90 ${listening ? "animate-pulse bg-rose-500 text-white" : "bg-tint text-ink hover:bg-line"}`}>
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
          </button>
        )}
        <input name="message" value={text} onChange={(e) => { setText(e.target.value); setVoice(false); }} required={!files.length} maxLength={2000} autoComplete="off" disabled={!enabled}
          placeholder={!enabled ? "Assistant is not switched on yet" : listening ? "Listening…" : "Type or tap the mic and speak"} className={`${input} min-w-0 flex-1 border-0 focus:ring-0`} aria-label="Message the assistant" />
        <SubmitButton variant="primary">Send</SubmitButton>
      </form>
      {files.length > 0 && (
        <p className="mt-2 flex flex-wrap gap-2 text-xs">{files.map((f) => <span key={f.path} className="inline-flex items-center gap-1 rounded-full bg-tint px-3 py-1.5">📎 {f.name}<button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles((x) => x.filter((y) => y.path !== f.path))} className="text-neutral-500 hover:text-ink">×</button></span>)}</p>
      )}
      <details className="mt-2 text-xs text-neutral-500">
        <summary className="cursor-pointer">Voice settings</summary>
        <div className="mt-2 flex flex-wrap items-center gap-4 rounded-xl bg-surface p-3">
          <label className="flex items-center gap-2">Speak in
            <select value={lang} onChange={(e) => { setLang(e.target.value); store.set("fos-lang", e.target.value); }} className="rounded-md border border-line px-2 py-1">{LANGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={autoSend} onChange={(e) => { setAutoSend(e.target.checked); store.set("fos-autosend", e.target.checked ? "1" : "0"); }} />Send when I stop talking</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={speak} onChange={(e) => { setSpeak(e.target.checked); store.set("fos-speak", e.target.checked ? "1" : "0"); }} />Read replies aloud</label>
          <button type="button" onClick={() => void testMic()} className="rounded-md border border-line px-2 py-1 hover:bg-tint">Test microphone</button>
          {!supported && <p className="w-full">{MESSAGES.unsupported}</p>}
        </div>
      </details>
    </div>
  );
}
