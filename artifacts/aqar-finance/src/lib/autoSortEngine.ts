// ── Automatic inbox → stage auto-sort engine ─────────────────────────────────
// Distributes inbox photos into before / during / after WITHOUT a manual tap.
// A module-level singleton guard ensures only ONE run happens at a time even
// when triggered from multiple pages (the landing page + the inbox page).
//
// Two kinds of work happen on every run:
//   1. RE-FILE (free, no AI): any inbox photo the AI already tagged as
//      before/during/after but that never got filed — e.g. legacy photos left
//      stuck because their trade was "unrecognized". We file them by STAGE
//      (under 'general' when the trade is unknown) so they always leave the
//      inbox. This costs no quota because the AI result already exists.
//   2. CLASSIFY (AI): photos never classified yet. On an AUTOMATIC run we only
//      touch ones not already attempted this session, so quota is never burned
//      re-processing. The manual button passes { force:true } to also re-run AI
//      on whatever is still stuck (failed / 'changes' photos).

import {
  inboxPhotos,
  tradeFolders,
  applyAutoSort,
  getDevStateSync,
  type AutoSortPlan,
  type AutoSortApplied,
  type SectionKey,
  type DevPhoto,
  type DevAiSuggestion,
} from './propertyDev';
import { suggestPhotoClassification } from './propertyDevAi';
import { getFileData } from './fileDb';

export const AUTOSORT_EVENT = 'aqar:property-dev-autosort';

export interface AutoSortStatus {
  running: boolean;
  done: number;
  total: number;
}

type FileTarget = { stage: 'before' | 'during' | 'after'; section: SectionKey };

let running = false;
let status: AutoSortStatus = { running: false, done: 0, total: 0 };
const attempted = new Set<string>(); // photo ids AI-classified this session (auto runs only)
let lastEmit = 0;

export function getAutoSortStatus(): AutoSortStatus {
  return status;
}

function emit(force = false): void {
  const now = Date.now();
  if (!force && now - lastEmit < 250) return; // throttle re-renders
  lastEmit = now;
  status = { ...status };
  window.dispatchEvent(new CustomEvent(AUTOSORT_EVENT));
}

async function pool<T>(items: T[], limit: number, worker: (x: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(limit, queue.length) }, async () => {
      for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
        await worker(next);
      }
    }),
  );
}

/** A before/during/after placement for an AI result, or undefined when the AI
 *  did not assign one of those three stages ('changes' / failed / unclassified).
 *  When the stage is known but the trade isn't, we fall back to 'general' so the
 *  photo always leaves the inbox. */
function placementFor(ai: DevAiSuggestion | undefined, validTrades: Set<SectionKey>): FileTarget | undefined {
  if (ai && (ai.stage === 'before' || ai.stage === 'during' || ai.stage === 'after')) {
    return { stage: ai.stage, section: ai.section && validTrades.has(ai.section) ? ai.section : 'general' };
  }
  return undefined;
}

/** True when there is at least one inbox photo an automatic run would act on. */
export function hasAutoPending(): boolean {
  const inbox = inboxPhotos(getDevStateSync());
  const validTrades = new Set<SectionKey>(tradeFolders(getDevStateSync()).map((f) => f.key));
  return inbox.some((p) => placementFor(p.ai, validTrades) || (!p.ai && !attempted.has(p.id)));
}

/**
 * Distribute inbox photos into before / during / after in ONE commit.
 * `force` (manual button) also re-runs AI on whatever is still stuck;
 * otherwise only never-classified, not-yet-attempted photos get an AI call,
 * while already-classified-but-unfiled photos are re-filed for free.
 * Returns the authoritative tally, or null if there was nothing to do.
 */
export async function runAutoSort(opts?: { force?: boolean }): Promise<AutoSortApplied | null> {
  if (running) return null;

  const inbox = inboxPhotos(getDevStateSync());
  const validTrades = new Set<SectionKey>(tradeFolders(getDevStateSync()).map((f) => f.key));

  // Free re-files: photos already tagged before/during/after but still in inbox.
  const directPlans: AutoSortPlan[] = [];
  const needsAi: DevPhoto[] = [];
  for (const p of inbox) {
    const placement = placementFor(p.ai, validTrades);
    if (placement) {
      directPlans.push({ photoId: p.id, ai: p.ai!, file: placement });
    } else if (!p.ai) {
      if (opts?.force || !attempted.has(p.id)) needsAi.push(p);
    } else if (opts?.force) {
      // failed / 'changes' photo — only retried via the manual "re-sort all".
      needsAi.push(p);
    }
  }

  if (directPlans.length === 0 && needsAi.length === 0) return null;

  running = true;
  let done = directPlans.length; // free re-files are effectively instant
  status = { running: true, done, total: directPlans.length + needsAi.length };
  emit(true);
  needsAi.forEach((p) => attempted.add(p.id));

  const plans: AutoSortPlan[] = [...directPlans];

  try {
    await pool(needsAi, 4, async (p) => {
      try {
        const dataUrl = await getFileData(p.displayBlobId);
        if (!dataUrl) {
          plans.push({ photoId: p.id, ai: { confidence: 0, reasonAr: 'تعذّر قراءة الصورة' } });
          return;
        }
        const ai = await suggestPhotoClassification(dataUrl, p.exif, p.filename);
        const placement = placementFor(ai, validTrades);
        plans.push(placement ? { photoId: p.id, ai, file: placement } : { photoId: p.id, ai });
      } catch {
        plans.push({ photoId: p.id, ai: { confidence: 0, reasonAr: 'فشل التصنيف' } });
      } finally {
        done += 1;
        status.done = done;
        emit();
      }
    });
    return await applyAutoSort(plans);
  } finally {
    running = false;
    status = { running: false, done: 0, total: 0 };
    emit(true);
  }
}
