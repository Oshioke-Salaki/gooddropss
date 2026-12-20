// Quiet background music under the Wrapped story: when it plays, how loud,
// and the person's choice to turn it off (kept on this device).

export const MUSIC_SRC = "/wrapped/music.mp3";
/** Loudness under the story: present but quiet. */
export const MUSIC_VOLUME = 0.22;
export const MUSIC_FADE_IN_S = 1.2;
export const MUSIC_FADE_OUT_S = 0.4;

const MUTED_KEY = "gd_wrapped_music_off";

export function readMusicMuted(): boolean {
  try { return localStorage.getItem(MUTED_KEY) === "1"; } catch { return false; }
}

export function writeMusicMuted(muted: boolean): void {
  try {
    if (muted) localStorage.setItem(MUTED_KEY, "1");
    else localStorage.removeItem(MUTED_KEY);
  } catch { /* private mode: the choice lasts this visit only */ }
}

/** Music plays unless it is turned off, the app is in the background, or the rating card is up. */
export function musicWanted({ muted, visible, slide }: { muted: boolean; visible: boolean; slide: string }): boolean {
  return !muted && visible && slide !== "rate";
}
