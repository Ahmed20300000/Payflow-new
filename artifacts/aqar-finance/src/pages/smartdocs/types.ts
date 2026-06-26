import { type SmartDoc } from '@/lib/smartDocs';

// Discriminated result returned by `reExtractOne` so the UI can show a
// targeted toast for each failure mode instead of one misleading "extraction
// failed" message:
//   - 'busy'     : the same doc is already being re-extracted (double-click protection)
//   - 'no-file'  : the original blob is no longer in IndexedDB (browser data wiped,
//                  PWA storage evicted, or doc migrated from another device).
//                  Re-uploading is the only fix.
//   - 'ai-empty' : AI returned literally nothing useful — retry might help.
//   - 'ok'       : merged doc is in `doc`.
export type ReExtractResult =
  | { status: 'ok'; doc: SmartDoc }
  | { status: 'busy' | 'no-file' | 'ai-empty' };
