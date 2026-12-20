"use client";
// Plays the Wrapped music while the story is open. Web Audio rather than an
// <audio> tag: it loops without a gap, and its volume works on iPhones (an
// <audio> element there always plays at full volume). Browsers only allow
// sound after a tap, so it starts on the first tap or key press if the
// browser refused it on open. Fades in and out; closes with the story.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  MUSIC_FADE_IN_S, MUSIC_FADE_OUT_S, MUSIC_SRC, MUSIC_VOLUME,
  musicWanted, readMusicMuted, writeMusicMuted,
} from "@/lib/wrapped/music";

type Ctx = AudioContext;

export function useWrappedMusic(slide: string): { muted: boolean; toggle: () => void } {
  const [muted, setMuted] = useState(false);
  const [visible, setVisible] = useState(true);
  const ctx = useRef<Ctx | null>(null);
  const gain = useRef<GainNode | null>(null);
  const loading = useRef<Promise<void> | null>(null);
  const closed = useRef(false);
  const wanted = musicWanted({ muted, visible, slide });
  const wantedRef = useRef(wanted);
  wantedRef.current = wanted;

  // Open and close with the story (twice in development, where React remounts).
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      ctx.current?.close().catch(() => {});
      ctx.current = null;
      gain.current = null;
      loading.current = null;
    };
  }, []);

  useEffect(() => { setMuted(readMusicMuted()); }, []);

  useEffect(() => {
    const on = () => setVisible(document.visibilityState === "visible");
    on();
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);

  /** Builds the audio graph and starts the loop, once. Silent until faded in. */
  const ensure = useCallback((): Promise<void> => {
    if (loading.current) return loading.current;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return Promise.resolve();
    const c = new Ctor();
    const g = c.createGain();
    g.gain.value = 0;
    g.connect(c.destination);
    ctx.current = c;
    gain.current = g;
    loading.current = fetch(MUSIC_SRC)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((data) => new Promise<AudioBuffer>((res, rej) => { c.decodeAudioData(data, res, rej); }))
      .then((buf) => {
        if (closed.current || c.state === "closed") return;
        const src = c.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        src.connect(g);
        src.start();
      })
      .catch(() => { /* no music is fine: the story works without it */ });
    return loading.current;
  }, []);

  const fadeTo = useCallback((level: number, seconds: number) => {
    const c = ctx.current, g = gain.current;
    if (!c || !g) return;
    const now = c.currentTime;
    g.gain.cancelScheduledValues(now);
    g.gain.setValueAtTime(g.gain.value, now);
    g.gain.linearRampToValueAtTime(level, now + seconds);
  }, []);

  // Start or stop with what the story is doing.
  useEffect(() => {
    if (wanted) {
      ensure().then(() => {
        const c = ctx.current;
        if (!c || closed.current || !wantedRef.current) return;
        c.resume().then(() => fadeTo(MUSIC_VOLUME, MUSIC_FADE_IN_S)).catch(() => {});
      });
      return;
    }
    const c = ctx.current;
    if (!c) return;
    fadeTo(0, MUSIC_FADE_OUT_S);
    const t = setTimeout(() => { if (!wantedRef.current && c.state === "running") c.suspend().catch(() => {}); }, MUSIC_FADE_OUT_S * 1000 + 60);
    return () => clearTimeout(t);
  }, [wanted, ensure, fadeTo]);

  // If the browser blocked sound on open, the first tap or key press starts it.
  useEffect(() => {
    const unlock = () => {
      if (!wantedRef.current) return;
      ensure();
      const c = ctx.current;
      if (c && c.state !== "running") c.resume().then(() => fadeTo(MUSIC_VOLUME, MUSIC_FADE_IN_S)).catch(() => {});
    };
    window.addEventListener("pointerdown", unlock, true);
    window.addEventListener("keydown", unlock, true);
    return () => {
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
    };
  }, [ensure, fadeTo]);

  const toggle = useCallback(() => {
    setMuted((m) => { writeMusicMuted(!m); return !m; });
  }, []);

  return { muted, toggle };
}
