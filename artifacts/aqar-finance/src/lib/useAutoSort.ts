import { useEffect, useState } from 'react';
import { loadDevState, DEV_CHANGED_EVENT } from './propertyDev';
import {
  AUTOSORT_EVENT,
  getAutoSortStatus,
  runAutoSort,
  type AutoSortStatus,
} from './autoSortEngine';

/** Live auto-sort progress, for UI indicators. */
export function useAutoSortStatus(): AutoSortStatus {
  const [status, setStatus] = useState<AutoSortStatus>(() => getAutoSortStatus());
  useEffect(() => {
    const on = () => setStatus(getAutoSortStatus());
    window.addEventListener(AUTOSORT_EVENT, on);
    return () => window.removeEventListener(AUTOSORT_EVENT, on);
  }, []);
  return status;
}

/**
 * Automatically distribute inbox photos into before / during / after whenever
 * new un-classified photos appear (on mount, and after every data change such as
 * a Google Drive import or an upload). Safe to mount on multiple pages — the
 * engine has a singleton run guard, and automatic runs only touch photos that
 * have never been classified, so quota is never burned re-processing.
 */
export function useInboxAutoSort(): void {
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (!alive) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (alive) void runAutoSort();
      }, 700);
    };
    // Wait for the IndexedDB-backed cache to hydrate, then attempt a first run.
    loadDevState().then(() => {
      if (alive) schedule();
    });
    // Resume when the app regains focus / becomes visible again. iOS Safari
    // freezes JS in a backgrounded tab, so a long sort pauses when the owner
    // switches apps or locks the phone; re-kicking on visibility/focus makes it
    // pick up the remaining photos automatically the moment they return.
    const onVisible = () => { if (document.visibilityState === 'visible') schedule(); };
    window.addEventListener(DEV_CHANGED_EVENT, schedule);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', schedule);
    return () => {
      alive = false;
      clearTimeout(timer);
      window.removeEventListener(DEV_CHANGED_EVENT, schedule);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', schedule);
    };
  }, []);
}
