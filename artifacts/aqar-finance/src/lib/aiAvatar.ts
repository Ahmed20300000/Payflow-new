// ── PayFlow AI avatar (owner-editable) ───────────────────────────────────────
// The AI assistant image shown on the PayFlow AI page (header, empty-state,
// message bubbles) and the global floating chat button. The owner can replace
// it with their own photo from the page; the chosen image is compressed to a
// small JPEG and stored as a data-URL in localStorage so it survives reloads
// and is swept into the /backup export (key prefix `aqar`). Falls back to the
// bundled `ai-advisor-v2.jpg` when none is set.

import { useState, useEffect } from 'react';
import { compressImage } from './imageUtils';

const KEY = 'aqar_ai_avatar_v1';
const EVT = 'aqar:ai-avatar-changed';
const DEFAULT_SRC = `${import.meta.env.BASE_URL}ai-advisor-v2.jpg`;

export function getAiAvatar(): string {
  try {
    return localStorage.getItem(KEY) || DEFAULT_SRC;
  } catch {
    return DEFAULT_SRC;
  }
}

export function isCustomAiAvatar(): boolean {
  try {
    return !!localStorage.getItem(KEY);
  } catch {
    return false;
  }
}

/** Compress the picked file to a small square-ish JPEG and persist it. */
export async function setAiAvatarFromFile(file: File): Promise<void> {
  const { base64 } = await compressImage(file, { maxWidth: 320, maxHeight: 320, quality: 0.85 });
  localStorage.setItem(KEY, base64);
  window.dispatchEvent(new Event(EVT));
}

/** Revert to the bundled default avatar. */
export function resetAiAvatar(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event(EVT));
}

/** Reactive avatar source — re-renders on change (same tab or another tab). */
export function useAiAvatar(): { src: string; isCustom: boolean } {
  const [state, setState] = useState(() => ({ src: getAiAvatar(), isCustom: isCustomAiAvatar() }));
  useEffect(() => {
    const sync = () => setState({ src: getAiAvatar(), isCustom: isCustomAiAvatar() });
    window.addEventListener(EVT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(EVT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  return state;
}
