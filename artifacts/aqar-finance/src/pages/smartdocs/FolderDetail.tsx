import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  ArrowRight, Pencil, X, FileSpreadsheet, Search, Printer, ArrowDownUp,
  Trash2, FileDown, RefreshCw, Wand2, Loader2, Sparkles, Plus, Eye, Download,
} from 'lucide-react';
import { putFileData, getFileData, deleteFileData, deleteFilesData } from '@/lib/fileDb';
import {
  type SmartDoc, type DocFileType, type Folder as DocFolder,
  getItems, saveItems, saveItemsOrThrow, newDocId,
  classifyFile, fileExtension, smartDocName,
} from '@/lib/smartDocs';
import { findByName } from '@/lib/beneficiaries';
import {
  formatMoney, fileToDataUrl, dataUrlToFile,
  processOne, runConcurrent,
} from '@/lib/docExtract';
import { compressImage } from '@/lib/imageUtils';
import { DriveImportBar } from '@/components/DriveImportBar';
import { CARD, TC, LC, LN, TYPE_TINT, typeIcon, Th, Td } from './ui';
import { type ReExtractResult } from './types';
import { EditModal } from './EditModal';
import { SummaryModal } from './SummaryModal';
import { FilePreviewModal } from './previews';
import { DetailsCell } from './DetailsCell';

// Show the human name only — strip any email address (optionally wrapped in
// parentheses) so the المرسل / المستلم columns never display a raw email.
function nameOnly(v?: string): string {
  if (!v) return '';
  return v
    .replace(/<[^>]*>/g, ' ')                                       // "Name <a@b.com>" → "Name"
    .replace(/\(?\s*[\w.+%-]+@[\w.-]+\.[A-Za-z]{2,}\s*\)?/g, ' ')   // bare / parenthesized email
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// Upload time shown beneath the document date (the AI-extracted `date` is
// date-only, so the upload timestamp is the only time data we have). Empty
// when createdAt is missing/invalid so the cell never fabricates a time.
function timeOf(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('ar-SA-u-nu-latn', { hour: '2-digit', minute: '2-digit', hour12: true });
}

// Content classification (تصنيف المستند) — distinct from the FILE-type badge
// (نوع المستند). Finance docs surface their specific operation when known.
// Empty string when the AI never classified the doc → cell shows "—".
const CLASSIFY_LABEL: Record<NonNullable<SmartDoc['contentType']>, string> = {
  email: 'إيميل', whatsapp: 'واتساب', finance: 'مالي',
  agreement: 'اتفاقية', doc: 'مستند', other: 'أخرى',
};
function classifyLabel(it: SmartDoc): string {
  if (it.contentType === 'finance' && it.operationType) return it.operationType;
  return it.contentType ? CLASSIFY_LABEL[it.contentType] : '';
}

// ──────────────────────────────────────────────────────────────────────────
// FOLDER DETAIL VIEW (table + stats + upload + edit/delete)
// ──────────────────────────────────────────────────────────────────────────
export function FolderDetail(props: { folder: DocFolder; onBack: () => void; onRename: () => void }) {
  const { folder, onBack, onRename } = props;
  const [items, setItems] = useState<SmartDoc[]>(() => getItems(folder.id));
  const [search, setSearch] = useState('');
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; errors: number }>({ done: 0, total: 0, errors: 0 });
  const [editing, setEditing] = useState<SmartDoc | null>(null);
  const [previewing, setPreviewing] = useState<SmartDoc | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // ── File-type filter (clicking a stat card filters the table) ──
  const [typeFilter, setTypeFilter] = useState<DocFileType | null>(null);
  // ── Sort direction for date column (toggled by "إعادة فرز") ──
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');

  // Persist on every change to keep localStorage and state in sync.
  function persist(next: SmartDoc[]) {
    setItems(next);
    saveItems(folder.id, next);
  }

  // ── Stats ────────────────────────────────────────────────────────────────
  const counts = useMemo(() => {
    const c: Record<DocFileType, number> = { word: 0, pdf: 0, excel: 0, jpg: 0, other: 0 };
    for (const it of items) c[it.fileType] = (c[it.fileType] || 0) + 1;
    return c;
  }, [items]);

  // Aggregate financial transaction totals — grouped by currency so SAR
  // and USD are not blindly summed together.
  const financialSummary = useMemo(() => {
    const totals: Record<string, number> = {};
    let count = 0;
    for (const it of items) {
      if (typeof it.amount === 'number' && it.amount > 0) {
        const cur = (it.currency || 'SAR').toUpperCase();
        totals[cur] = (totals[cur] || 0) + it.amount;
        count++;
      }
    }
    return { count, totals };
  }, [items]);

  // ── Filter (search + file-type) + sort by date ──────────────────────────
  const filtered = useMemo(() => {
    let out = items;
    if (typeFilter) out = out.filter((it) => it.fileType === typeFilter);
    if (search.trim()) {
      const q = search.toLowerCase();
      out = out.filter((it) =>
        [it.title, it.entity, it.sender, it.recipient, it.summaryAr, it.summaryEn, it.originalName, it.smartName]
          .some((v) => (v || '').toLowerCase().includes(q)),
      );
    }
    // Stable date sort (empty dates fall to the end).
    const sorted = [...out].sort((a, b) => {
      const av = a.date || '';
      const bv = b.date || '';
      if (!av && !bv) return 0;
      if (!av) return 1;
      if (!bv) return -1;
      return sortDir === 'desc' ? bv.localeCompare(av) : av.localeCompare(bv);
    });
    return sorted;
  }, [items, search, typeFilter, sortDir]);

  // ── Upload + AI processing ──────────────────────────────────────────────
  // Above this many files in one selection we DEFER the AI extraction: the
  // files are stored fast (compressed) with skeletal rows, and the owner runs
  // the "تفريغ" button afterwards to extract the data in resumable batches.
  // Running a vision call per image for 1000–2000 WhatsApp screenshots inline
  // would never finish on an iPhone (memory + rate-limits + time).
  const BULK_AI_DEFER_THRESHOLD = 25;

  async function handleUpload(files: FileList | null) {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    // For large batches, skip inline AI — just store the files so the upload
    // actually completes; the owner triggers "تفريغ" when ready.
    const deferAI = list.length > BULK_AI_DEFER_THRESHOLD;
    setProcessing(true);
    setProgress({ done: 0, total: list.length, errors: 0 });

    const isIsoDate = (s: string) =>
      /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

    // Authoritative running copy of this folder's items — lets us persist each
    // chunk *synchronously* (so a mid-upload Safari crash keeps what's done)
    // and detect a localStorage quota failure immediately.
    let current = items;
    let addedCount = 0;
    let extractionFailures = 0;
    let quotaFailed = false;

    try {
      // Process + persist in chunks so very large batches (1000–2000 images)
      // never hold everything in memory and survive interruption.
      const CHUNK = 25;
      for (let i = 0; i < list.length && !quotaFailed; i += CHUNK) {
        const chunk = list.slice(i, i + CHUNK);
        const chunkItems: SmartDoc[] = [];

        // Concurrency 3 keeps peak memory bounded on iOS (image decode +
        // canvas compression are heavy) while staying reasonably fast.
        await runConcurrent(chunk, 3, async (file) => {
          let aiFailed = false;
          try {
            const id = newDocId();
            // 1. Persist the blob in IDB. Images are COMPRESSED first (≤1600px,
            //    JPEG q0.78) — without this, thousands of full-res screenshots
            //    blow past iOS Safari's storage/memory limits and the upload
            //    silently fails. Non-images are stored as-is.
            // Detect images by MIME *or* extension: iOS / WhatsApp / Files often
            // hand over a blank or generic MIME for .jpg/.png/.heic, which would
            // otherwise skip compression and store full-res blobs (the original
            // bug). HEIC decodes natively in iOS Safari, so compressImage also
            // transcodes it to JPEG; if a format can't be decoded we fall back
            // to storing the original so the file is never lost.
            const isImg =
              (file.type || '').startsWith('image/') ||
              /\.(jpe?g|png|gif|webp|bmp|heic|heif|tiff?|avif)$/i.test(file.name);
            let dataUrl: string;
            let mime: string;
            let size: number;
            let ext: string;
            if (isImg) {
              try {
                const c = await compressImage(file, { maxWidth: 1600, maxHeight: 1600, quality: 0.78 });
                dataUrl = c.base64;
                mime = c.type;
                size = c.size;
                ext = 'jpg';
              } catch (cErr) {
                console.error('[smartDocs] image compression failed, storing original', file.name, cErr);
                dataUrl = await fileToDataUrl(file);
                mime = file.type || '';
                size = file.size;
                ext = fileExtension(file.name, 'jpg');
              }
            } else {
              dataUrl = await fileToDataUrl(file);
              mime = file.type || '';
              size = file.size;
              ext = fileExtension(file.name, 'bin');
            }
            await putFileData(id, dataUrl);

            // 2. AI extraction — skipped for large (deferred) batches. processOne
            //    never throws; it returns empty metadata on failure. We only
            //    rebuild a File from the (compressed) blob when AI will actually
            //    run — doing it in bulk mode would duplicate every image in
            //    memory for nothing. Images feed AI the compressed copy; other
            //    file types feed the original for best fidelity.
            const ai = deferAI
              ? null
              : await processOne(isImg ? await dataUrlToFile(dataUrl, file.name, mime) : file);
            if (ai) {
              aiFailed =
                !ai.title && !ai.entity && !ai.sender && !ai.recipient &&
                !ai.date && !ai.summaryAr && !ai.summaryEn;
              if (aiFailed) extractionFailures++;
            }

            // 3. Build the row (always — even if AI failed/deferred, the file is
            //    saved). Auto-link sender/recipient to known beneficiaries.
            const sb = ai?.sender ? findByName(ai.sender) : undefined;
            const rb = ai?.recipient ? findByName(ai.recipient) : undefined;
            const fileType = classifyFile(file.name, mime);
            // Date: prefer the AI-extracted document date (strict YYYY-MM-DD).
            // For the inline (≤25) path, fall back to lastModified only when it's
            // clearly historical (>24h old). For DEFERRED rows we leave the date
            // EMPTY — a file's mtime is not the document/chat date and showing it
            // would fabricate data (owner's ZERO-fabrication rule); it shows "—"
            // until «تفريغ» extracts the real date.
            const nowMs = Date.now();
            const fileLastModIso =
              file.lastModified && nowMs - file.lastModified > 24 * 60 * 60 * 1000
                ? new Date(file.lastModified).toISOString().slice(0, 10)
                : '';
            const resolvedDate = ai && isIsoDate(ai.date)
              ? ai.date
              : (deferAI ? '' : fileLastModIso);
            const draft: SmartDoc = {
              id,
              folderId: folder.id,
              title: ai?.title || file.name.replace(/\.[^.]+$/, ''),
              entity: ai?.entity || sb?.organization || rb?.organization || '',
              sender: ai?.sender ?? '',
              senderEmail: sb?.email,
              senderPhone: sb?.phone,
              senderRole:  sb?.role,
              recipient: ai?.recipient ?? '',
              recipientEmail: rb?.email,
              recipientPhone: rb?.phone,
              recipientRole:  rb?.role,
              date: resolvedDate,
              summaryAr: ai?.summaryAr ?? '',
              summaryEn: ai?.summaryEn ?? '',
              contentType: ai?.contentType,
              alerts: ai && ai.alerts.length > 0 ? ai.alerts : undefined,
              operationType: ai?.operationType || undefined,
              amount: ai && ai.amount > 0 ? ai.amount : undefined,
              currency: ai && ai.amount > 0 ? (ai.currency || 'SAR') : undefined,
              parties: ai && ai.contentType === 'agreement' && ai.parties.length > 0
                ? ai.parties
                : undefined,
              companyName: ai && ai.contentType === 'agreement' && ai.companyName
                ? ai.companyName
                : undefined,
              fileType,
              originalName: file.name,
              smartName: '',
              ext,
              mime,
              size,
              createdAt: new Date().toISOString(),
            };
            draft.smartName = smartDocName(draft);
            chunkItems.push(draft);
            setProgress((p) => ({
              ...p,
              done: p.done + 1,
              errors: p.errors + (aiFailed ? 1 : 0),
            }));
          } catch (err) {
            // Hard failure (e.g. IDB write blew up). The file is not added.
            console.error('[smartDocs] failed to process', file.name, err);
            setProgress((p) => ({ ...p, done: p.done + 1, errors: p.errors + 1 }));
          }
        });

        if (chunkItems.length === 0) continue;
        // Persist this chunk to localStorage NOW (newest first) so a mid-upload
        // Safari crash keeps everything done so far (getItems reads it back on
        // reload). We deliberately DON'T setItems per chunk — re-rendering a
        // growing 1000–2000-row table dozens of times would jank the UI on an
        // iPhone — so the state is refreshed once at the end. Editing rows is
        // disabled while processing, so this snapshot can't clobber a live edit.
        // saveItemsOrThrow surfaces a quota failure so we don't leave orphaned
        // blobs with no metadata.
        const next = [...chunkItems, ...current];
        try {
          saveItemsOrThrow(folder.id, next);
          current = next;
          addedCount += chunkItems.length;
        } catch (e) {
          console.error('[smartDocs] storage quota / persist failure', e);
          await deleteFilesData(chunkItems.map((d) => d.id)).catch(() => undefined);
          quotaFailed = true;
        }
      }

      // Single state refresh after all chunks are persisted.
      if (addedCount > 0) setItems(current);

      if (quotaFailed) {
        toast.error(`امتلأت مساحة التخزين على الجهاز — تم حفظ ${addedCount} مستند فقط. احذف مستندات قديمة أو صدّر نسخة احتياطية ثم أعد المحاولة.`);
      } else if (addedCount === 0) {
        toast.error('فشلت معالجة جميع الملفات');
      } else if (deferAI) {
        toast.success(`تم رفع ${addedCount} مستند بسرعة. اضغط زر «تفريغ» لاستخراج بياناتها بالذكاء الاصطناعي.`, { duration: 8000 });
      } else if (extractionFailures > 0) {
        toast.warning(`تمت إضافة ${addedCount} مستند — لكن تعذّر استخراج البيانات الذكية لـ ${extractionFailures} منها (يمكن تعبئتها يدوياً أو عبر «تفريغ»)`);
      } else {
        toast.success(`تمت إضافة ${addedCount} مستند`);
      }
    } finally {
      setProcessing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  // ── Edit ────────────────────────────────────────────────────────────────
  function handleSaveEdit(updated: SmartDoc) {
    const withSmart = { ...updated, smartName: smartDocName(updated) };
    const next = items.map((it) => (it.id === withSmart.id ? withSmart : it));
    persist(next);
    setEditing(null);
    toast.success('تم حفظ التعديلات');
  }

  // ── Delete row ──────────────────────────────────────────────────────────
  async function handleDeleteRow(id: string) {
    if (!window.confirm('هل تريد حذف هذا المستند؟')) return;
    await deleteFileData(id).catch(() => undefined);
    persist(items.filter((it) => it.id !== id));
    toast.success('تم حذف المستند');
  }

  // ── حذف المكرر ─────────────────────────────────────────────────────────
  async function handleRemoveDuplicates() {
    // Strong key: title + size — matches when both exact.
    const groups = new Map<string, SmartDoc[]>();
    const weak: SmartDoc[] = [];
    for (const it of items) {
      const t = (it.title || '').trim().toLowerCase();
      if (!t || it.size <= 0) { weak.push(it); continue; }
      const key = `${t}|${it.size}`;
      const arr = groups.get(key) ?? [];
      arr.push(it);
      groups.set(key, arr);
    }
    const keep: SmartDoc[] = [...weak];
    const drop: SmartDoc[] = [];
    for (const [, group] of groups) {
      if (group.length === 1) { keep.push(group[0]); continue; }
      const sorted = [...group].sort((a, b) =>
        new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      );
      keep.push(sorted[0]);
      drop.push(...sorted.slice(1));
    }
    if (drop.length === 0) { toast.info('لا توجد مستندات مكررة'); return; }
    if (!window.confirm(`سيتم حذف ${drop.length} مستند مكرر — هل تريد المتابعة؟`)) return;
    await Promise.allSettled(drop.map((d) => deleteFileData(d.id)));
    persist(keep);
    toast.success(`تم حذف ${drop.length} مستند مكرر`);
  }

  // ── تسمية ذكية ─────────────────────────────────────────────────────────
  // A document is "really titled" only when the AI (or the user) supplied a
  // meaningful title — *not* just the original filename like "IMG_8569".
  // smartDocName() falls back to originalName when title is empty, which used
  // to make this action lie ("جميع المستندات لها أسماء ذكية بالفعل") even when
  // every row was a bare camera filename. Detect that explicitly here.
  function hasRealTitle(it: SmartDoc): boolean {
    const t = (it.title || '').trim();
    if (!t) return false;
    const bareOriginal = (it.originalName || '').replace(/\.[^.]+$/, '').trim();
    if (t === bareOriginal) return false;
    // Generic camera/scanner filenames like IMG_1234, DSC_0001, PXL_..., scan_001.
    if (/^(IMG|DSC|PXL|MVIMG|VID|PHOTO|SCAN|DOC|FILE)[_-]?\d+$/i.test(t)) return false;
    return true;
  }

  async function handleSmartRenameAll() {
    if (processing) return;
    const untitled = items.filter((it) => !hasRealTitle(it));
    // Pass 1 — rebuild smartName for every row that already has a real title
    // but a stale label (e.g. user edited title manually but didn't refresh).
    let relabelled = 0;
    const relabelledItems = items.map((it) => {
      if (!hasRealTitle(it)) return it;
      const newName = smartDocName(it);
      if (newName !== it.smartName) relabelled++;
      return { ...it, smartName: newName };
    });
    if (relabelled > 0) {
      persist(relabelledItems);
    }

    // Pass 2 — rows that have no real title can't be "named" deterministically;
    // they need a fresh AI extraction to get a meaningful title from content.
    if (untitled.length === 0) {
      if (relabelled > 0) toast.success(`تمت إعادة تسمية ${relabelled} مستند`);
      else toast.info('جميع المستندات لها أسماء ذكية بالفعل');
      return;
    }

    const ok = window.confirm(
      `يوجد ${untitled.length} مستند بدون عنوان حقيقي (مجرد اسم ملف مثل IMG_xxxx). ` +
      `لتسميتها تسمية ذكية يجب تشغيل التفريغ الذكي عليها لاستخراج عنوان من المحتوى. ` +
      `قد يستغرق ذلك بضع دقائق. متابعة؟`,
    );
    if (!ok) {
      if (relabelled > 0) toast.success(`تمت إعادة تسمية ${relabelled} مستند`);
      return;
    }

    setProcessing(true);
    setProgress({ done: 0, total: untitled.length, errors: 0 });
    let successes = 0;
    let failures = 0;
    try {
      await runConcurrent(untitled, 2, async (it) => {
        try {
          const dataUrl = await getFileData(it.id);
          if (!dataUrl) {
            failures++;
            setProgress((p) => ({ ...p, done: p.done + 1, errors: p.errors + 1 }));
            return;
          }
          const file = await dataUrlToFile(dataUrl, it.originalName, it.mime);
          const ai = await processOne(file);
          const aiEmpty = !ai.title && !ai.sender && !ai.recipient && !ai.entity && !ai.summaryAr;
          if (aiEmpty) {
            failures++;
            setProgress((p) => ({ ...p, done: p.done + 1, errors: p.errors + 1 }));
            return;
          }
          const sb = ai.sender ? findByName(ai.sender) : undefined;
          const rb = ai.recipient ? findByName(ai.recipient) : undefined;
          // Smart-rename specific override: if the current title is NOT a
          // real one (empty / equals filename / IMG_xxxx style), prefer the
          // freshly-extracted ai.title even when it.title is truthy. Without
          // this, the safe-merge `it.title || ai.title` would keep the bogus
          // filename and the whole point of the action would be defeated.
          const preferredTitle = hasRealTitle(it)
            ? (it.title || ai.title || it.title)
            : (ai.title?.trim() ? ai.title : it.title);
          const merged: SmartDoc = {
            ...it,
            title:     preferredTitle,
            entity:    it.entity    || ai.entity    || sb?.organization || rb?.organization || '',
            sender:    it.sender    || ai.sender    || '',
            recipient: it.recipient || ai.recipient || '',
            senderEmail:    it.senderEmail    || sb?.email,
            senderPhone:    it.senderPhone    || sb?.phone,
            senderRole:     it.senderRole     || sb?.role,
            recipientEmail: it.recipientEmail || rb?.email,
            recipientPhone: it.recipientPhone || rb?.phone,
            recipientRole:  it.recipientRole  || rb?.role,
            date: it.date?.trim()
              ? it.date
              : (ai.date && /^\d{4}-\d{2}-\d{2}$/.test(ai.date) ? ai.date : it.date),
            summaryAr: it.summaryAr || ai.summaryAr,
            summaryEn: it.summaryEn || ai.summaryEn,
            contentType: it.contentType || ai.contentType,
            alerts: it.alerts && it.alerts.length > 0 ? it.alerts
                  : (ai.alerts.length > 0 ? ai.alerts : undefined),
            operationType: it.operationType || ai.operationType || undefined,
            amount:        (it.amount && it.amount > 0) ? it.amount
                         : (ai.amount > 0 ? ai.amount : undefined),
            currency:      it.currency || (ai.amount > 0 ? (ai.currency || 'SAR') : undefined),
            parties: (it.parties && it.parties.length > 0) ? it.parties
                   : (ai.contentType === 'agreement' && ai.parties.length > 0 ? ai.parties : undefined),
            companyName: it.companyName
                       || (ai.contentType === 'agreement' && ai.companyName ? ai.companyName : undefined),
          };
          merged.smartName = smartDocName(merged);
          setItems((prev) => {
            const next = prev.map((x) => (x.id === merged.id ? merged : x));
            saveItems(folder.id, next);
            return next;
          });
          successes++;
          setProgress((p) => ({ ...p, done: p.done + 1 }));
        } catch (e) {
          console.error('[smartDocs] smart-rename re-process failed', it.originalName, e);
          failures++;
          setProgress((p) => ({ ...p, done: p.done + 1, errors: p.errors + 1 }));
        }
      });
    } finally {
      setProcessing(false);
    }

    if (successes > 0 && failures === 0) {
      toast.success(`تمت تسمية ${successes} مستند بنجاح${relabelled > 0 ? ` (و ${relabelled} إعادة تسمية)` : ''}`);
    } else if (successes > 0 && failures > 0) {
      toast.success(`تمت تسمية ${successes} مستند، وفشل ${failures}`);
    } else {
      toast.error(`تعذّرت التسمية الذكية على ${failures} مستند — قد تكون جودة الصورة منخفضة`);
    }
  }

  // ── معالجة الكل (bulk AI re-extraction) ────────────────────────────────
  // Re-runs the AI extractor on every document whose metadata is empty
  // (no sender, no recipient, no entity, no Arabic summary). Useful when
  // a batch was uploaded before the extractor was reachable, when older
  // docs predate a prompt improvement, or when the user wants to backfill
  // metadata after adding new beneficiaries. Reads each blob from IndexedDB,
  // converts it back to a File, runs `processOne`, then merges the result
  // — preserving any field the user had already filled in manually.
  function isUnprocessed(it: SmartDoc): boolean {
    // A row is "unprocessed" when none of the AI-derived fields ever got
    // populated — either the extraction failed at upload time, or the file
    // pre-dates the AI prompt improvements. We also include rows whose
    // date is empty: that's the visible signal the user gave us in their
    // last report ("لم يستخرج تاريخ المستند الصحيح"), and the most natural
    // way to backfill those is to re-run the same extraction pipeline.
    return !it.sender?.trim()
        && !it.recipient?.trim()
        && !it.entity?.trim()
        && !it.summaryAr?.trim()
        || !it.date?.trim();
  }

  async function handleProcessAll() {
    const targets = items.filter(isUnprocessed);
    if (targets.length === 0) {
      toast.info('جميع المستندات تمت معالجتها — لا يوجد ما يحتاج إلى استخراج');
      return;
    }
    if (!window.confirm(
      `سيتم تشغيل المعالجة الذكية على ${targets.length} مستند — قد يستغرق ذلك بضع دقائق. متابعة؟`,
    )) return;

    setProcessing(true);
    setProgress({ done: 0, total: targets.length, errors: 0 });
    let successes = 0;
    let failures = 0;

    try {
      // Concurrency 2 — same as upload flow, balances throughput vs rate limits.
      await runConcurrent(targets, 2, async (it) => {
        try {
          const dataUrl = await getFileData(it.id);
          if (!dataUrl) {
            failures++;
            setProgress((p) => ({ ...p, done: p.done + 1, errors: p.errors + 1 }));
            return;
          }
          const file = await dataUrlToFile(dataUrl, it.originalName, it.mime);
          const ai = await processOne(file);
          // Empty result ⇒ extractor failed silently — count as failure
          // and don't overwrite anything the user already entered.
          const aiEmpty = !ai.title && !ai.sender && !ai.recipient && !ai.entity && !ai.summaryAr;
          if (aiEmpty) {
            failures++;
            setProgress((p) => ({ ...p, done: p.done + 1, errors: p.errors + 1 }));
            return;
          }
          // Auto-link sender/recipient to existing beneficiaries (same as
          // upload flow), so contact icons light up after re-processing.
          const sb = ai.sender ? findByName(ai.sender) : undefined;
          const rb = ai.recipient ? findByName(ai.recipient) : undefined;
          // Merge — only fill empty fields, preserve any manual edits.
          const merged: SmartDoc = {
            ...it,
            title:     it.title     || ai.title     || it.title,
            entity:    it.entity    || ai.entity    || sb?.organization || rb?.organization || '',
            sender:    it.sender    || ai.sender    || '',
            recipient: it.recipient || ai.recipient || '',
            senderEmail:    it.senderEmail    || sb?.email,
            senderPhone:    it.senderPhone    || sb?.phone,
            senderRole:     it.senderRole     || sb?.role,
            recipientEmail: it.recipientEmail || rb?.email,
            recipientPhone: it.recipientPhone || rb?.phone,
            recipientRole:  it.recipientRole  || rb?.role,
            // Backfill the document date from the fresh AI run when the
            // existing row has no date — required so handleProcessAll
            // actually fixes the rows isUnprocessed() now flags for missing
            // dates. Strict YYYY-MM-DD only; never overwrite a manually
            // entered date.
            date: it.date?.trim()
              ? it.date
              : (ai.date && /^\d{4}-\d{2}-\d{2}$/.test(ai.date) ? ai.date : it.date),
            summaryAr: it.summaryAr || ai.summaryAr,
            summaryEn: it.summaryEn || ai.summaryEn,
            contentType: it.contentType || ai.contentType,
            alerts: it.alerts && it.alerts.length > 0 ? it.alerts
                  : (ai.alerts.length > 0 ? ai.alerts : undefined),
            operationType: it.operationType || ai.operationType || undefined,
            amount:        (it.amount && it.amount > 0) ? it.amount
                         : (ai.amount > 0 ? ai.amount : undefined),
            currency:      it.currency || (ai.amount > 0 ? (ai.currency || 'SAR') : undefined),
            parties: (it.parties && it.parties.length > 0) ? it.parties
                   : (ai.contentType === 'agreement' && ai.parties.length > 0 ? ai.parties : undefined),
            companyName: it.companyName
                       || (ai.contentType === 'agreement' && ai.companyName ? ai.companyName : undefined),
          };
          merged.smartName = smartDocName(merged);
          // Persist via functional update so concurrent workers don't clobber.
          setItems((prev) => {
            const next = prev.map((x) => (x.id === merged.id ? merged : x));
            saveItems(folder.id, next);
            return next;
          });
          successes++;
          setProgress((p) => ({ ...p, done: p.done + 1 }));
        } catch (e) {
          console.error('[smartDocs] re-process failed', it.originalName, e);
          failures++;
          setProgress((p) => ({ ...p, done: p.done + 1, errors: p.errors + 1 }));
        }
      });

      if (successes === 0) {
        toast.error(`فشلت معالجة ${failures} مستند — تأكد من اتصال الإنترنت ثم أعد المحاولة`);
      } else if (failures > 0) {
        toast.warning(`تمت معالجة ${successes} مستند بنجاح، وتعذرت معالجة ${failures}`);
      } else {
        toast.success(`تمت معالجة ${successes} مستند بنجاح`);
      }
    } finally {
      setProcessing(false);
    }
  }

  // ── Download original blob ──────────────────────────────────────────────
  async function handleDownload(it: SmartDoc) {
    const data = await getFileData(it.id);
    if (!data) { toast.error('الملف غير موجود في المخزن المحلي'); return; }
    const a = document.createElement('a');
    a.href = data;
    a.download = it.smartName || it.originalName;
    a.click();
  }

  // ── Preview ─────────────────────────────────────────────────────────────
  async function handlePreview(it: SmartDoc) {
    const data = await getFileData(it.id);
    if (!data) { toast.error('الملف غير موجود في المخزن المحلي'); return; }
    setPreviewUrl(data);
    setPreviewing(it);
  }

  // ── Re-extract ONE — runs the AI extractor on a single document and
  // overwrites its AI fields. Returns the merged doc on success, null on
  // failure. Used both by the bulk "إعادة تفريغ" toolbar action and by the
  // per-document button inside the summary modal (so a user who opens an
  // old doc with an empty summary can refill it without leaving the modal).
  // An in-flight lock keyed by doc id prevents the same doc from being
  // re-extracted concurrently (e.g. user double-taps the modal button while
  // a bulk run is still in progress for the same id).
  const inFlightRef = useRef<Set<string>>(new Set());
  // See module-level ReExtractResult above for the discriminator semantics.
  async function reExtractOne(it: SmartDoc): Promise<ReExtractResult> {
    if (inFlightRef.current.has(it.id)) return { status: 'busy' };
    inFlightRef.current.add(it.id);
    try {
    const dataUrl = await getFileData(it.id);
    if (!dataUrl) return { status: 'no-file' };
    const file = await dataUrlToFile(dataUrl, it.originalName, it.mime);
    const ai = await processOne(file);
    const aiEmpty = !ai.title && !ai.sender && !ai.recipient && !ai.entity && !ai.summaryAr;
    if (aiEmpty) return { status: 'ai-empty' };
    const sb = ai.sender ? findByName(ai.sender) : undefined;
    const rb = ai.recipient ? findByName(ai.recipient) : undefined;
    // Safe merge — never wipe an existing field with an empty AI value.
    // The AI can be partial (e.g. extracts only title+date for letters /
    // scanned PDFs); the user's earlier good data must survive a re-extract.
    // We only overwrite a field when the AI returns a non-empty replacement.
    const merged: SmartDoc = {
      ...it,
      title:     ai.title     || it.title,
      entity:    ai.entity    || it.entity    || sb?.organization || rb?.organization || '',
      sender:    ai.sender    || it.sender    || '',
      recipient: ai.recipient || it.recipient || '',
      senderEmail:    sb?.email    || it.senderEmail,
      senderPhone:    sb?.phone    || it.senderPhone,
      senderRole:     sb?.role     || it.senderRole,
      recipientEmail: rb?.email    || it.recipientEmail,
      recipientPhone: rb?.phone    || it.recipientPhone,
      recipientRole:  rb?.role     || it.recipientRole,
      date:      ai.date && /^\d{4}-\d{2}-\d{2}$/.test(ai.date) ? ai.date : it.date,
      summaryAr: ai.summaryAr.trim() ? ai.summaryAr : it.summaryAr,
      summaryEn: ai.summaryEn.trim() ? ai.summaryEn : it.summaryEn,
      contentType: ai.contentType && ai.contentType !== 'other' ? ai.contentType : (it.contentType || ai.contentType),
      alerts: ai.alerts.length > 0 ? ai.alerts : it.alerts,
      operationType: ai.operationType || it.operationType,
      amount:        ai.amount > 0 ? ai.amount : it.amount,
      currency:      ai.amount > 0 ? (ai.currency || 'SAR') : it.currency,
      parties: ai.contentType === 'agreement' && ai.parties.length > 0 ? ai.parties : it.parties,
      companyName: ai.contentType === 'agreement' && ai.companyName ? ai.companyName : it.companyName,
    };
    merged.smartName = smartDocName(merged);
    setItems((prev) => {
      const next = prev.map((x) => (x.id === merged.id ? merged : x));
      saveItems(folder.id, next);
      return next;
    });
    // If this doc is currently open in the summary modal, swap in the
    // refreshed copy so the modal re-renders with the new fields.
    setPreviewing((cur) => (cur && cur.id === merged.id ? merged : cur));
    return { status: 'ok', doc: merged };
    } finally {
      inFlightRef.current.delete(it.id);
    }
  }

  // ── Re-extract ALL — runs the AI extractor again on every doc and merges
  // the result into the existing rows. We never wipe an existing field with
  // an empty AI value, so the user's previous good data (whether AI- or
  // hand-entered) survives the re-run. Used by the "إعادة تفريغ" toolbar.
  async function handleReExtractAll() {
    const targets = typeFilter ? items.filter((it) => it.fileType === typeFilter) : items;
    if (targets.length === 0) {
      toast.info('لا يوجد مستندات لإعادة التفريغ');
      return;
    }
    if (!window.confirm(
      `سيتم إعادة تفريغ ${targets.length} مستند. القيم الجديدة من الذكاء الاصطناعي ستُحدّث الحقول الفارغة فقط — البيانات الموجودة لن تُمسح. متابعة؟`,
    )) return;

    setProcessing(true);
    setProgress({ done: 0, total: targets.length, errors: 0 });
    let successes = 0;
    let failures = 0;
    try {
      await runConcurrent(targets, 2, async (it) => {
        try {
          const r = await reExtractOne(it);
          if (r.status !== 'ok') {
            failures++;
            setProgress((p) => ({ ...p, done: p.done + 1, errors: p.errors + 1 }));
            return;
          }
          successes++;
          setProgress((p) => ({ ...p, done: p.done + 1 }));
        } catch (e) {
          console.error('[smartDocs] re-extract failed', it.originalName, e);
          failures++;
          setProgress((p) => ({ ...p, done: p.done + 1, errors: p.errors + 1 }));
        }
      });

      if (successes === 0) {
        toast.error(`فشل إعادة تفريغ ${failures} مستند`);
      } else if (failures > 0) {
        toast.warning(`أعيد تفريغ ${successes} مستند، وتعذر ${failures}`);
      } else {
        toast.success(`أعيد تفريغ ${successes} مستند بنجاح`);
      }
    } finally {
      setProcessing(false);
    }
  }

  // ── Export filtered rows to an Excel-readable file (HTML table .xls). ──
  function handleExportExcel() {
    if (filtered.length === 0) {
      toast.info('لا توجد مستندات للتصدير');
      return;
    }
    // Guard against Excel formula injection — any cell starting with =, +, -, @
    // would be evaluated as a formula in Excel. Prepend a leading apostrophe
    // so Excel treats the value as plain text. THEN HTML-escape for safety.
    const safe = (raw: unknown) => {
      const s = String(raw ?? '');
      return /^[=+\-@]/.test(s) ? `'${s}` : s;
    };
    const esc = (raw: unknown) =>
      safe(raw).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const headers = [
      'التاريخ', 'عنوان الموضوع', 'الجهة', 'المرسل', 'المستلم', 'تفاصيل الموضوع', 'النوع', 'اسم الملف',
    ];
    const rows = filtered.map((it) => [
      it.date || '', it.title || '', it.entity || '', it.sender || '', it.recipient || '',
      it.summaryAr || it.summaryEn || '', TYPE_TINT[it.fileType].label, it.smartName || it.originalName,
    ]);
    const html =
      `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">` +
      `<head><meta charset="UTF-8"><style>td,th{border:1px solid #999;padding:6px;font-family:Cairo,Arial,sans-serif;font-size:12px;text-align:right;}th{background:#ececec;font-weight:bold;}</style></head>` +
      `<body dir="rtl"><table>` +
      `<thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>` +
      `<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody>` +
      `</table></body></html>`;
    // BOM so Excel detects UTF-8 correctly with Arabic.
    const blob = new Blob(['\uFEFF' + html], { type: 'application/vnd.ms-excel;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const suffix = typeFilter ? `-${TYPE_TINT[typeFilter].label}` : '';
    a.download = `${folder.name}${suffix}-${new Date().toISOString().slice(0, 10)}.xls`;
    a.click();
    // Delay revoke — Safari can intermittently cancel the download if the
    // blob URL is revoked synchronously after click().
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast.success(`تم تصدير ${filtered.length} مستند إلى Excel`);
  }

  // ── Print the filtered table in a clean window. ──
  function handlePrint() {
    if (filtered.length === 0) {
      toast.info('لا توجد مستندات للطباعة');
      return;
    }
    const esc = (s: string) =>
      String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const heading = typeFilter ? `مستندات ${TYPE_TINT[typeFilter].label} — ${folder.name}` : `${folder.name}`;
    const rows = filtered.map((it) => `
      <tr>
        <td>${esc(it.date || '—')}</td>
        <td>${esc(it.title || '—')}</td>
        <td>${esc(it.entity || '—')}</td>
        <td>${esc(it.sender || '—')}</td>
        <td>${esc(it.recipient || '—')}</td>
        <td>${esc(TYPE_TINT[it.fileType].label)}</td>
      </tr>`).join('');
    const html = `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>${esc(heading)}</title>
      <style>
        body{font-family:Cairo,Arial,sans-serif;color:#000;padding:24px;}
        h1{font-size:18px;margin:0 0 14px;}
        .meta{font-size:12px;color:#555;margin-bottom:14px;}
        table{width:100%;border-collapse:collapse;font-size:12px;}
        th,td{border:1px solid #999;padding:6px 8px;text-align:right;}
        th{background:#ececec;font-weight:bold;}
        tr{page-break-inside:avoid;}
      </style></head><body>
      <h1>${esc(heading)}</h1>
      <div class="meta">${filtered.length} مستند — ${esc(new Date().toLocaleString('ar-SA'))}</div>
      <table><thead><tr>
        <th>التاريخ</th><th>العنوان</th><th>الجهة</th><th>المرسل</th><th>المستلم</th><th>النوع</th>
      </tr></thead><tbody>${rows}</tbody></table>
      <script>window.onload=function(){setTimeout(function(){window.print();},250);};</script>
    </body></html>`;
    const w = window.open('', '_blank');
    if (!w) { toast.error('تعذر فتح نافذة الطباعة — فعّل النوافذ المنبثقة'); return; }
    w.document.open(); w.document.write(html); w.document.close();
  }

  // ── Toggle sort direction on the date column ──
  function handleResort() {
    setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    toast.success(sortDir === 'desc' ? 'تم الفرز تصاعدياً' : 'تم الفرز تنازلياً');
  }

  // ── UI ──────────────────────────────────────────────────────────────────
  const fileTypes: DocFileType[] = ['word', 'pdf', 'excel', 'jpg', 'other'];

  return (
    <>
      {/* Header — title reflects the active type filter so the user
          can see which subset they're viewing (مستندات Word / PDF / …). */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18, gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button onClick={onBack} title="رجوع"
            style={{ padding: 8, borderRadius: 8, border: `1px solid ${LN}`, background: '#fff', cursor: 'pointer', display: 'flex' }}>
            <ArrowRight style={{ width: 14, height: 14, color: TC }} />
          </button>
          <div>
            <h1 style={{ fontSize: 22, fontWeight: 800, margin: 0, color: TC, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {typeFilter ? `مستندات ${TYPE_TINT[typeFilter].label}` : folder.name}
              {!typeFilter && (
                <button onClick={onRename} title="إعادة تسمية المجلد"
                  style={{ padding: 4, borderRadius: 6, border: 'none', background: 'transparent', cursor: 'pointer', display: 'flex' }}>
                  <Pencil style={{ width: 13, height: 13, color: LC }} />
                </button>
              )}
              {typeFilter && (
                <button onClick={() => setTypeFilter(null)} title="عرض جميع الأنواع"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 10px', borderRadius: 999, border: `1px solid ${LN}`, background: '#fff', color: '#444', fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: "'Cairo',sans-serif" }}>
                  <X style={{ width: 11, height: 11 }} /> إلغاء التصفية
                </button>
              )}
            </h1>
            <p style={{ fontSize: 12, color: LC, margin: '4px 0 0' }}>
              {typeFilter
                ? `${filtered.length} مستند ضمن "${folder.name}"`
                : `${items.length} مستند بالمجلد`}
            </p>
          </div>
        </div>
      </div>

      {/* Google Drive import — pulls Word / Excel / PDF / WhatsApp / document
          images from the configured "documents" Drive folder straight into THIS
          SmartDocs folder (AI-extracted, same as a manual upload). */}
      <DriveImportBar
        category="documents"
        targetFolderId={folder.id}
        onDone={() => setItems(getItems(folder.id))}
      />

      {/* Stat cards — clickable file-type filters. The active type gets a
          dark border and tinted background; clicking it again clears the
          filter. The two-letter file-type (Word / PDF / Excel / JPG / …)
          becomes a tab the user can drill into. */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 16 }}>
        {fileTypes.map((t) => {
          const active = typeFilter === t;
          return (
            <button
              key={t}
              type="button"
              onClick={() => setTypeFilter(active ? null : t)}
              title={active ? 'إلغاء التصفية' : `عرض مستندات ${TYPE_TINT[t].label} فقط`}
              style={{
                ...CARD,
                padding: 16,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
                borderRadius: 14,
                cursor: 'pointer',
                textAlign: 'right',
                fontFamily: "'Cairo',sans-serif",
                border: `1.5px solid ${active ? '#1f1f1f' : LN}`,
                background: active ? TYPE_TINT[t].bg : '#fff',
                transition: 'background 0.15s, border-color 0.15s',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                <p style={{ fontSize: 12, color: active ? TC : LC, margin: 0, lineHeight: 1.45, flex: 1, fontWeight: active ? 700 : 400 }}>
                  إجمالي مستندات {TYPE_TINT[t].label}
                </p>
                <div style={{ background: active ? '#fff' : TYPE_TINT[t].bg, padding: 9, borderRadius: 11, display: 'flex', flexShrink: 0 }}>
                  {typeIcon(t, 18)}
                </div>
              </div>
              <p style={{ fontSize: 26, fontWeight: 800, color: TC, margin: 0, lineHeight: 1 }}>{counts[t]}</p>
            </button>
          );
        })}
      </div>

      {/* Financial summary bar — only shown when at least one document in the
          folder carries an amount. Sums per currency so SAR and USD don't
          get blindly added together. */}
      {financialSummary.count > 0 && (
        <div style={{ ...CARD, padding: 14, marginBottom: 16, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ background: '#ecfdf5', padding: 10, borderRadius: 12, display: 'flex' }}>
              <FileSpreadsheet style={{ width: 18, height: 18, color: '#15803d' }} />
            </div>
            <div>
              <p style={{ fontSize: 11, color: LC, margin: 0 }}>عمليات مالية بالمجلد</p>
              <p style={{ fontSize: 18, fontWeight: 800, color: TC, margin: '2px 0 0' }}>{financialSummary.count} عملية</p>
            </div>
          </div>
          <div style={{ width: 1, alignSelf: 'stretch', background: LN }} />
          <div style={{ flex: 1, display: 'flex', flexWrap: 'wrap', gap: 16 }}>
            {Object.entries(financialSummary.totals).map(([cur, total]) => (
              <div key={cur}>
                <p style={{ fontSize: 11, color: LC, margin: 0 }}>إجمالي {cur}</p>
                <p style={{ fontSize: 18, fontWeight: 800, color: TC, margin: '2px 0 0', fontVariantNumeric: 'tabular-nums' }}>
                  {formatMoney(total, cur)}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Toolbar — full action set: إضافة، تفريغ، تسمية ذكية، إعادة تفريغ،
          تصدير Excel، حذف المكرر، إعادة فرز، طباعة، بحث. Each button uses the
          same monochrome chip style; "إضافة" stands out as the primary CTA. */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 14 }}>
        <div style={{ flex: 1, minWidth: 220, position: 'relative' }}>
          <Search style={{ width: 14, height: 14, color: LC, position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)' }} />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="بحث في العنوان والملخص والمرسل..."
            style={{ width: '100%', padding: '9px 36px 9px 12px', borderRadius: 9, border: `1px solid ${LN}`, fontSize: 12, fontFamily: "'Cairo',sans-serif", background: '#fff' }} />
        </div>

        <button onClick={handlePrint}
          title="طباعة قائمة المستندات الحالية"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '8px 12px', borderRadius: 9, border: `1px solid ${LN}`, background: '#fff', color: '#444', fontSize: 11, cursor: 'pointer', fontFamily: "'Cairo',sans-serif" }}>
          <Printer style={{ width: 12, height: 12 }} /> طباعة
        </button>

        <button onClick={handleResort}
          title={`إعادة الفرز حسب التاريخ (${sortDir === 'desc' ? 'الأحدث أولاً' : 'الأقدم أولاً'})`}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '8px 12px', borderRadius: 9, border: `1px solid ${LN}`, background: '#fff', color: '#444', fontSize: 11, cursor: 'pointer', fontFamily: "'Cairo',sans-serif" }}>
          <ArrowDownUp style={{ width: 12, height: 12 }} /> إعادة فرز
        </button>

        <button onClick={handleRemoveDuplicates}
          title="حذف المستندات المكررة (نفس العنوان + نفس الحجم)"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '8px 12px', borderRadius: 9, border: `1px solid ${LN}`, background: '#fff', color: '#444', fontSize: 11, cursor: 'pointer', fontFamily: "'Cairo',sans-serif" }}>
          <Trash2 style={{ width: 12, height: 12 }} /> حذف المكرر
        </button>

        <button onClick={handleExportExcel}
          title="تصدير القائمة الحالية إلى ملف Excel (.xls)"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '8px 12px', borderRadius: 9, border: `1px solid ${LN}`, background: '#fff', color: '#444', fontSize: 11, cursor: 'pointer', fontFamily: "'Cairo',sans-serif" }}>
          <FileDown style={{ width: 12, height: 12 }} /> تصدير Excel
        </button>

        <button onClick={handleReExtractAll} disabled={processing}
          title="إعادة تشغيل الذكاء الاصطناعي على كل المستندات لتحديث الحقول الفارغة فقط — البيانات الموجودة لن تُمسح"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '8px 12px', borderRadius: 9, border: `1px solid ${LN}`, background: '#fff', color: '#444', fontSize: 11, cursor: processing ? 'wait' : 'pointer', fontFamily: "'Cairo',sans-serif", opacity: processing ? 0.6 : 1 }}>
          <RefreshCw style={{ width: 12, height: 12 }} /> إعادة تفريغ
        </button>

        <button onClick={handleSmartRenameAll} disabled={processing}
          title="إعادة تسمية كل المستندات بصيغة: المستند - العنوان - التاريخ. للمستندات بدون عنوان حقيقي يتم تشغيل التفريغ الذكي لاستخراج عنوان من المحتوى."
          style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '8px 12px', borderRadius: 9, border: `1px solid ${LN}`, background: '#fff', color: '#444', fontSize: 11, cursor: processing ? 'wait' : 'pointer', fontFamily: "'Cairo',sans-serif", opacity: processing ? 0.6 : 1 }}>
          <Wand2 style={{ width: 12, height: 12 }} /> تسمية ذكية
        </button>

        <button onClick={handleProcessAll} disabled={processing}
          title="تفريغ بيانات المستندات الناقصة فقط بالذكاء الاصطناعي"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '8px 12px', borderRadius: 9, border: `1px solid ${LN}`, background: '#fff', color: '#1f1f1f', fontSize: 11, cursor: processing ? 'wait' : 'pointer', fontFamily: "'Cairo',sans-serif", fontWeight: 700, opacity: processing ? 0.6 : 1 }}>
          {processing
            ? <Loader2 style={{ width: 12, height: 12, animation: 'spin 1s linear infinite' }} />
            : <Sparkles style={{ width: 12, height: 12 }} />}
          {processing ? `جاري التفريغ... (${progress.done}/${progress.total})` : 'تفريغ'}
        </button>

        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '9px 16px', borderRadius: 9, border: 'none', background: processing ? '#bdbdbd' : '#ececec', color: '#1f1f1f', fontSize: 12, cursor: processing ? 'wait' : 'pointer', fontFamily: "'Cairo',sans-serif", userSelect: 'none', fontWeight: 700 }}>
          {processing ? <Loader2 style={{ width: 13, height: 13, animation: 'spin 1s linear infinite' }} /> : <Plus style={{ width: 13, height: 13 }} />}
          {processing ? `جاري المعالجة... (${progress.done}/${progress.total})` : 'إضافة'}
          {/* No `accept` filter on purpose: on iOS Safari an extension-based
              accept list makes files appear greyed-out / unselectable when the
              user picks through a third-party source (e.g. WhatsApp chat
              exports — _chat.txt or a media .zip). Allowing any file lets them
              upload from any source; the pipeline already handles unknown
              types gracefully (filename-only fallback, blob always saved). */}
          <input ref={fileInputRef} type="file" multiple
            disabled={processing}
            onChange={(e) => handleUpload(e.target.files)}
            style={{ display: 'none' }} />
        </label>
      </div>

      {/* Table */}
      <div style={{ ...CARD, overflow: 'hidden' }}>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', minWidth: 1400, tableLayout: 'fixed', borderCollapse: 'collapse', fontSize: 12, fontFamily: "'Cairo',sans-serif" }}>
            <thead>
              <tr style={{ background: '#f9fafb', textAlign: 'right' }}>
                <Th style={{ whiteSpace: 'nowrap', width: 100 }}>التاريخ</Th>
                <Th style={{ textAlign: 'center', width: 96 }}>نوع المستند</Th>
                <Th style={{ textAlign: 'center', width: 112 }}>تصنيف المستند</Th>
                <Th style={{ width: 130 }}>الجهة</Th>
                <Th style={{ width: 300 }}>عنوان الموضوع</Th>
                <Th style={{ width: 130 }}>المرسل</Th>
                <Th style={{ width: 130 }}>المستلم</Th>
                <Th style={{ width: 210 }}>تفاصيل الموضوع</Th>
                <Th style={{ textAlign: 'center', width: 84 }}>المستند</Th>
                <Th style={{ textAlign: 'center', width: 92 }}>الإجراء</Th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((it) => {
                const cls = classifyLabel(it);
                const uploadTime = timeOf(it.createdAt);
                const entity = it.entity || it.companyName || '';
                return (
                <tr key={it.id} style={{ borderTop: `1px solid ${LN}` }}>
                  <Td style={{ whiteSpace: 'nowrap' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.35 }}>
                      <span style={{ color: LC }}>{it.date || '—'}</span>
                      {uploadTime && (
                        <span title="وقت الرفع" style={{ fontSize: 10, color: LC, opacity: 0.75 }}>{uploadTime}</span>
                      )}
                    </div>
                  </Td>
                  <Td style={{ textAlign: 'center' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', borderRadius: 5, background: TYPE_TINT[it.fileType].bg, color: TYPE_TINT[it.fileType].fg, fontSize: 10, fontWeight: 700 }}>
                      {TYPE_TINT[it.fileType].label}
                    </span>
                  </Td>
                  <Td style={{ textAlign: 'center' }}>
                    {cls
                      ? <span title={cls} style={{ display: 'inline-block', maxWidth: '100%', padding: '2px 8px', borderRadius: 12, background: '#f0f0f0', color: TC, fontSize: 10, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', verticalAlign: 'middle' }}>{cls}</span>
                      : <span style={{ color: LC }}>—</span>}
                  </Td>
                  <Td style={{ color: LC, fontSize: 11 }}>
                    <span title={entity} style={{ display: 'block', maxWidth: '100%', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {entity || '—'}
                    </span>
                  </Td>
                  <Td>
                    <span title={it.title || ''} style={{ display: 'block', fontWeight: 600, color: TC, maxWidth: 300, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {it.title || '—'}
                    </span>
                  </Td>
                  <Td style={{ color: LC, fontSize: 11 }}>
                    <span title={nameOnly(it.sender) || ''} style={{ display: 'block', maxWidth: 130, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {nameOnly(it.sender) || '—'}
                    </span>
                  </Td>
                  <Td style={{ color: LC, fontSize: 11 }}>
                    <span title={nameOnly(it.recipient) || ''} style={{ display: 'block', maxWidth: 130, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {nameOnly(it.recipient) || '—'}
                    </span>
                  </Td>
                  <Td style={{ width: 210, maxWidth: 210 }}>
                    <DetailsCell doc={it} onOpen={() => setPreviewing(it)} />
                  </Td>
                  <Td style={{ textAlign: 'center' }}>
                    <div style={{ display: 'inline-flex', gap: 4 }}>
                      <button onClick={() => handlePreview(it)} title="عرض"
                        style={{ padding: 5, borderRadius: 6, border: `1px solid ${LN}`, background: '#fff', cursor: 'pointer', display: 'flex' }}>
                        <Eye style={{ width: 12, height: 12, color: TC }} />
                      </button>
                      <button onClick={() => handleDownload(it)} title="تحميل"
                        style={{ padding: 5, borderRadius: 6, border: `1px solid ${LN}`, background: '#fff', cursor: 'pointer', display: 'flex' }}>
                        <Download style={{ width: 12, height: 12, color: TC }} />
                      </button>
                    </div>
                  </Td>
                  <Td style={{ textAlign: 'center' }}>
                    <div style={{ display: 'inline-flex', gap: 4 }}>
                      <button onClick={() => setEditing(it)} title="تعديل" disabled={processing}
                        style={{ padding: 5, borderRadius: 6, border: `1px solid ${LN}`, background: '#fff', cursor: processing ? 'not-allowed' : 'pointer', opacity: processing ? 0.5 : 1, display: 'flex' }}>
                        <Pencil style={{ width: 12, height: 12, color: TC }} />
                      </button>
                      <button onClick={() => handleDeleteRow(it.id)} title="حذف" disabled={processing}
                        style={{ padding: 5, borderRadius: 6, border: `1px solid ${LN}`, background: '#fff', cursor: processing ? 'not-allowed' : 'pointer', opacity: processing ? 0.5 : 1, display: 'flex' }}>
                        <Trash2 style={{ width: 12, height: 12, color: '#b91c1c' }} />
                      </button>
                    </div>
                  </Td>
                </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr><td colSpan={10} style={{ padding: 40, textAlign: 'center', color: LC }}>
                  {items.length === 0
                    ? 'ابدأ برفع مستنداتك من زر "إضافة" في الأعلى'
                    : typeFilter
                      ? `لا توجد مستندات من نوع ${TYPE_TINT[typeFilter].label}`
                      : 'لا توجد نتائج للبحث'}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit modal */}
      {editing && (
        <EditModal doc={editing} onClose={() => setEditing(null)} onSave={handleSaveEdit} />
      )}

      {/* Summary preview modal */}
      {previewing && !previewUrl && (
        <SummaryModal doc={previewing} onClose={() => setPreviewing(null)} onReExtract={reExtractOne} />
      )}

      {/* File preview modal */}
      {previewing && previewUrl && (
        <FilePreviewModal doc={previewing} url={previewUrl}
          onClose={() => { setPreviewing(null); setPreviewUrl(''); }} />
      )}
    </>
  );
}
