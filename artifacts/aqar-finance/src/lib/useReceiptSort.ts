import { useEffect, useState } from 'react';
import { getReceipts, RECEIPTS_CHANGED_EVENT } from './receiptsStore';
import {
  RECEIPT_SORT_EVENT,
  getReceiptSortStatus,
  runReceiptSort,
  hasPendingReceipts,
  type ReceiptSortStatus,
} from './receiptSortEngine';

/** Live background receipt-processing progress, for UI indicators. */
export function useReceiptSortStatus(): ReceiptSortStatus {
  const [status, setStatus] = useState<ReceiptSortStatus>(() => getReceiptSortStatus());
  useEffect(() => {
    const on = () => setStatus(getReceiptSortStatus());
    window.addEventListener(RECEIPT_SORT_EVENT, on);
    return () => window.removeEventListener(RECEIPT_SORT_EVENT, on);
  }, []);
  return status;
}

/**
 * Automatically process pending (skeletal, bulk-uploaded) receipts with AI in
 * the background — on mount, after every receipts change (a fresh bulk upload
 * fires RECEIPTS_CHANGED_EVENT), and whenever the app regains focus/visibility.
 * Safe to mount on multiple pages: the engine has a singleton run guard, and a
 * run only touches rows explicitly queued with aiStatus:'pending', so quota is
 * never burned re-processing already-done rows.
 *
 * iOS Safari freezes JS in a backgrounded tab, so a long run pauses when the
 * owner switches apps or locks the phone; re-kicking on visibility/focus makes
 * it pick up the remaining receipts the moment they return.
 */
export function useReceiptAutoSort(): void {
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (!alive) return;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        if (!alive) return;
        // Cheap guard: only spin up a run when there's actually pending work.
        try {
          if (hasPendingReceipts(await getReceipts())) void runReceiptSort();
        } catch { /* store not ready yet — a later event will retry */ }
      }, 700);
    };
    schedule(); // first attempt after mount
    const onVisible = () => { if (document.visibilityState === 'visible') schedule(); };
    window.addEventListener(RECEIPTS_CHANGED_EVENT, schedule);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', schedule);
    return () => {
      alive = false;
      clearTimeout(timer);
      window.removeEventListener(RECEIPTS_CHANGED_EVENT, schedule);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', schedule);
    };
  }, []);
}
