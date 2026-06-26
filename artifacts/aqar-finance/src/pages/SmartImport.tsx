import { useState, useRef, useCallback, useEffect } from 'react';
import {
  Cloud, HardDrive, Upload, Check, X, RefreshCw, FolderOpen,
  Image as ImageIcon, FileText, Zap, Link, ChevronRight,
  AlertCircle, Info, Camera, Loader2, Download, CheckCircle2,
  Settings, ExternalLink, Trash2, Scissors
} from 'lucide-react';
import { toast } from 'sonner';
import { compressImage, detectCategory, formatFileSize, isImage } from '@/lib/imageUtils';
import { putFileData } from '@/lib/fileDb';
import { addReceipts } from '@/lib/receiptsStore';
import { sha256OfDataUrl } from '@/lib/receiptDedup';

// ── الحوالات: إدراج إيصالات هيكلية في صفحة الحوالات ─────────────────────────
// عندما يحفظ المستخدم ملفات تحت تصنيف "الحوالات" نُنشئ صفّاً مقابلاً في
// المخزن المشترك (IndexedDB) ونخزّن البلوب في IndexedDB تحت نفس المعرّف.
// البيانات تبقى فارغة (التاريخ، المبلغ، المرسل…) — المستخدم يضغط
// "إعادة استخراج" من صفحة الحوالات لتعبئتها بالـAI لاحقاً. وبهذا الملف
// يظهر فوراً في صفحة الحوالات بالإضافة إلى مركز المستندات.
interface ReceiptSkeleton {
  id: string;
  date: string;
  operationType: string;
  senderName: string;
  senderAccount: string;
  amount: number;
  recipientName: string;
  recipientAccount: string;
  costCenter: string;
  referenceNumber: string;
  phone: string;
  documentName: string;
  createdAt: string;
  documentUrl?: string; // inline fallback if the files-store write fails
  fileHash?: string;
  originalFileHash?: string;
}
async function createTransferReceipts(items: { id: string; name: string; data: string }[]) {
  if (!items.length) return;
  const nowIso = new Date().toISOString();
  // ZERO-FABRICATION: skeleton rows carry NO invented metadata (no today's date,
  // no default operation, no synthetic reference). الذكاء الاصطناعي يملؤها لاحقاً
  // عبر «إعادة استخراج». نحسب بصمة الملف لكل عنصر حتى يكتشف حارس التكرار رفع نفس
  // الملف مرّتين حتى قبل الاستخراج.
  const hashes = await Promise.all(items.map(it => sha256OfDataUrl(it.data).catch(() => null)));
  const newRows: ReceiptSkeleton[] = items.map((it, i) => ({
    id: it.id,
    date: '',
    operationType: '',
    senderName: '', senderAccount: '',
    amount: 0,
    recipientName: '', recipientAccount: '',
    costCenter: '',
    referenceNumber: '',
    phone: '',
    documentName: it.name,
    createdAt: nowIso,
    ...(hashes[i] ? { fileHash: hashes[i]!, originalFileHash: hashes[i]! } : {}),
  }));
  // كتابة البلوبات إلى IndexedDB أولاً (parallel). نتتبّع أي فشل في الكتابة حتى
  // لا تضيع الصورة: أي صف فشلت كتابة بلوبه نمرّره بـ documentUrl مضمّن، فيتولّى
  // persistRows داخل المخزن إعادة محاولة نقله — أو الإبقاء عليه مضمّناً بأمان —
  // بدل حذفه نهائياً.
  const failed = new Set<string>();
  await Promise.all(items.map(it =>
    putFileData(it.id, it.data).catch(() => { failed.add(it.id); }),
  ));
  const rowsToAdd: ReceiptSkeleton[] = failed.size === 0
    ? newRows
    : newRows.map((row, i) => (failed.has(row.id) ? { ...row, documentUrl: items[i].data } : row));
  // addReceipts يدمج بشكل ذرّي (مع منع التكرار) ويُطلق حدث aqar:transfers-changed.
  const res = await addReceipts(rowsToAdd, { uploadedBy: 'استيراد ذكي' });
  if (res.duplicates > 0) toast.warning(`تم تجاهل ${res.duplicates} حوالة مكررة (مرفوعة مسبقاً)`);
  for (const it of items) {
    window.dispatchEvent(new CustomEvent('aqar:receipt-blob-updated', { detail: { id: it.id } }));
  }
}

// تفكيك ملف PDF متعدد الصفحات إلى ملفات منفصلة (صفحة واحدة لكل ملف).
// يُستخدم خصيصاً لإيصالات/حوالات مدمجة في PDF واحد — كل إيصال يصبح ملفاً
// مستقلاً ينزل في صفحته الخاصة داخل مركز المستندات بحيث يستخرجه الذكاء
// الاصطناعي كحوالة منفصلة. يحافظ على الجودة لأن pdf-lib ينسخ الصفحات
// مباشرةً بدون إعادة رسم (لا فقد دقة، لا فقد طبقة النص).
async function splitPdfIntoPages(file: File): Promise<File[]> {
  const { PDFDocument } = await import('pdf-lib');
  const buf = await file.arrayBuffer();
  // ignoreEncryption: نحاول نسخ صفحات PDFs المحمية بكلمة مرور فارغة بدل
  // الفشل الكامل — الكثير من ملفات البنوك "محمية" اسمياً فقط.
  const src = await PDFDocument.load(buf, { ignoreEncryption: true });
  const pageCount = src.getPageCount();
  if (pageCount <= 1) return [file]; // لا حاجة للتفكيك

  const baseName = file.name.replace(/\.pdf$/i, '');
  const out: File[] = [];
  for (let i = 0; i < pageCount; i++) {
    const dest = await PDFDocument.create();
    const [copied] = await dest.copyPages(src, [i]);
    dest.addPage(copied);
    const bytes = await dest.save();
    // ‏Uint8Array → Blob → File. اسم الملف يتضمن رقم الصفحة بصيغة عربية
    // مرتبة (٠١، ٠٢...) ليبقى الترتيب الأبجدي = الترتيب الزمني للحوالات.
    const pad = String(i + 1).padStart(String(pageCount).length, '0');
    const name = `${baseName} — صفحة ${pad} من ${pageCount}.pdf`;
    // ‏BlobPart بدل ArrayBufferLike لتفادي عدم توافق TS مع SharedArrayBuffer.
    out.push(new File([bytes as BlobPart], name, { type: 'application/pdf' }));
  }
  return out;
}

const TC = '#000';
const LC = '#6a6a6a';
const LN = '#d8d8d8';
const CARD: React.CSSProperties = {
  background: '#ffffff',
  border: '1px solid #d8d8d8',
  borderRadius: 16,
  padding: '20px 22px',
};

// ── Types ────────────────────────────────────────────────────────────────────
interface ImportFile {
  id: string;
  name: string;
  size: number;
  type: string;
  category: string;
  preview?: string;
  data?: string;
  source: 'device' | 'gdrive' | 'onedrive' | 'gphotos';
  status: 'pending' | 'compressing' | 'ready' | 'imported' | 'error';
  progress?: number;
}

type ServiceId = 'gdrive' | 'onedrive' | 'gphotos' | 'icloud';
interface ServiceStatus { connected: boolean; label: string; labelEn: string; }

// ── Helpers ──────────────────────────────────────────────────────────────────
function uid() { return Math.random().toString(36).slice(2) + Date.now().toString(36); }

function loadDocFiles() {
  try { return JSON.parse(localStorage.getItem('aqar_doc_files') || '[]'); } catch { return []; }
}
function saveDocFiles(files: any[]) {
  localStorage.setItem('aqar_doc_files', JSON.stringify(files));
}
function loadDocFolders() {
  try { return JSON.parse(localStorage.getItem('aqar_doc_folders') || '[]'); } catch { return []; }
}
function getFolderIdByName(name: string): string | null {
  const folders = loadDocFolders();
  const f = folders.find((f: any) => f.name === name);
  return f ? f.id : null;
}

const CATEGORY_MAP: Record<string, string> = {
  'الحوالات': 'root-transfers',
  'صور الأعمال': 'root-work',
  'كشوفات الحسابات': 'root-costcenters',
  'عقود المستأجرين': 'root-tenants',
  'مستندات أخرى': 'root-other',
};

function getOrCreateFolder(category: string): string {
  const folders = loadDocFolders();
  const mapped = CATEGORY_MAP[category] || 'root-other';
  const existing = folders.find((f: any) => f.id === mapped || f.name === category);
  if (existing) return existing.id;
  return mapped;
}

// ── Service Card ──────────────────────────────────────────────────────────────
const SERVICES: {
  id: ServiceId; label: string; labelEn: string;
  desc: string; available: boolean; setupUrl?: string;
}[] = [
  { id: 'gdrive',    label: 'Google Drive',   labelEn: 'Google Drive',   desc: 'اتصل بـ Google Drive لسحب الوثائق والصور تلقائياً', available: true,  setupUrl: 'https://console.cloud.google.com' },
  { id: 'gphotos',  label: 'صور Google',     labelEn: 'Google Photos',  desc: 'سحب صور الحوالات وصور الأعمال من مكتبتك', available: true,  setupUrl: 'https://console.cloud.google.com' },
  { id: 'onedrive', label: 'OneDrive',        labelEn: 'OneDrive',       desc: 'ربط حساب Microsoft واستيراد الملفات', available: true,  setupUrl: 'https://portal.azure.com' },
  { id: 'icloud',   label: 'iCloud',          labelEn: 'iCloud',         desc: 'Apple لا تتيح وصول تطبيقات الويب لـ iCloud', available: false },
];

// ── Google Picker ──────────────────────────────────────────────────────────────
declare global { interface Window { gapi: any; google: any; onGoogleApiLoad?: () => void; } }

function loadGoogleApi(): Promise<void> {
  return new Promise(resolve => {
    if (window.gapi) { resolve(); return; }
    const s = document.createElement('script');
    s.src = 'https://apis.google.com/js/api.js';
    s.onload = () => resolve();
    document.body.appendChild(s);
  });
}
function loadGsiApi(): Promise<void> {
  return new Promise(resolve => {
    if (window.google?.accounts) { resolve(); return; }
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = () => resolve();
    document.body.appendChild(s);
  });
}

// ── OneDrive Picker ───────────────────────────────────────────────────────────
function openOneDrivePicker(clientId: string, onFiles: (files: any[]) => void) {
  const s = document.createElement('script');
  s.src = 'https://js.live.net/v7.2/OneDrive.js';
  s.onload = () => {
    const options = {
      clientId,
      action: 'download',
      multiSelect: true,
      advanced: { redirectUri: window.location.href },
      success: (response: any) => onFiles(response.value || []),
      cancel: () => {},
      error: () => toast.error('فشل الاتصال بـ OneDrive'),
    };
    (window as any).OneDrive.open(options);
  };
  s.onerror = () => toast.error('تعذّر تحميل OneDrive SDK');
  document.body.appendChild(s);
}

// ══════════════════════════════════════════════════════════════════════════════
export default function SmartImport({ dark = false }: { dark?: boolean }) {
  const bg     = dark ? '#09090b' : '#ffffff';
  const cardBg = dark ? '#18181b' : '#ffffff';
  const border = dark ? '#27272a' : LN;
  const tc     = dark ? '#f4f4f5' : TC;
  const lc     = dark ? '#71717a' : LC;
  const inputBg = dark ? '#27272a' : '#f0f0f0';

  const cardStyle: React.CSSProperties = { background: cardBg, border: `1px solid ${border}`, borderRadius: 16, padding: '20px 22px' };

  // Pending imports queue
  const [queue, setQueue] = useState<ImportFile[]>([]);
  const [dragging, setDragging] = useState(false);
  const [settings, setSettings] = useState(false);
  // تفكيك PDF متعدد الصفحات تلقائياً (مفيد للحوالات المدمجة في ملف واحد).
  // محفوظ في localStorage حتى يبقى تفضيل المستخدم بين الجلسات.
  const [autoSplitPdf, setAutoSplitPdf] = useState<boolean>(() => {
    const v = localStorage.getItem('aqar_smart_split_pdf');
    return v == null ? true : v === '1';
  });
  useEffect(() => { localStorage.setItem('aqar_smart_split_pdf', autoSplitPdf ? '1' : '0'); }, [autoSplitPdf]);

  // Google credentials (stored in localStorage)
  const [gClientId, setGClientId] = useState(localStorage.getItem('aqar_g_client_id') || '');
  const [gApiKey, setGApiKey] = useState(localStorage.getItem('aqar_g_api_key') || '');
  const [msClientId, setMsClientId] = useState(localStorage.getItem('aqar_ms_client_id') || '');

  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  // ── compress + add to queue ──────────────────────────────────────────────
  const addFiles = useCallback(async (rawFiles: File[], source: ImportFile['source'] = 'device') => {
    // قبل أي شيء: لو الميزة مفعّلة، فكّك PDFs المدمجة إلى صفحات منفصلة
    // حتى يصبح كل إيصال/حوالة ملفاً مستقلاً في القائمة.
    let processedFiles: File[] = rawFiles;
    if (autoSplitPdf) {
      const expanded: File[] = [];
      let splitCount = 0;
      for (const f of rawFiles) {
        if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
          try {
            const parts = await splitPdfIntoPages(f);
            if (parts.length > 1) splitCount += parts.length;
            expanded.push(...parts);
          } catch (err) {
            // إذا فشل التفكيك (PDF تالف أو مشفر فعلاً) نُبقي الملف الأصلي.
            console.warn('PDF split failed for', f.name, err);
            expanded.push(f);
          }
        } else {
          expanded.push(f);
        }
      }
      if (splitCount > 0) toast.success(`تم تفكيك PDF إلى ${splitCount} حوالة منفصلة`);
      processedFiles = expanded;
    }

    const newItems: ImportFile[] = processedFiles.map(f => ({
      id: uid(), name: f.name, size: f.size, type: f.type,
      category: detectCategory(f.name),
      source, status: 'compressing' as const,
    }));
    setQueue(prev => [...prev, ...newItems]);

    for (let i = 0; i < processedFiles.length; i++) {
      const file = processedFiles[i];
      const item = newItems[i];
      try {
        let base64 = '';
        let finalSize = file.size;
        let finalType = file.type;

        if (isImage(file.type)) {
          const compressed = await compressImage(file, { maxWidth: 1600, maxHeight: 1600, quality: 0.78 });
          base64 = compressed.base64;
          finalSize = compressed.size;
          finalType = compressed.type;
        } else {
          base64 = await new Promise<string>((res, rej) => {
            const r = new FileReader();
            r.onload = () => res(r.result as string);
            r.onerror = rej;
            r.readAsDataURL(file);
          });
        }

        setQueue(prev => prev.map(q => q.id === item.id ? {
          ...q, data: base64, size: finalSize, type: finalType,
          preview: isImage(finalType) ? base64 : undefined,
          status: 'ready',
        } : q));
      } catch {
        setQueue(prev => prev.map(q => q.id === item.id ? { ...q, status: 'error' } : q));
      }
    }
  }, [autoSplitPdf]);

  // ── drag & drop ──────────────────────────────────────────────────────────
  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault(); setDragging(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length) addFiles(files);
  }, [addFiles]);

  // ── Google Drive Picker ──────────────────────────────────────────────────
  const openGooglePicker = async () => {
    const clientId = gClientId.trim();
    const apiKey   = gApiKey.trim();
    if (!clientId || !apiKey) { toast.error('أدخل Client ID و API Key أولاً'); setSettings(true); return; }
    try {
      await Promise.all([loadGoogleApi(), loadGsiApi()]);
      await new Promise<void>((res, rej) => window.gapi.load('picker', { callback: res, onerror: rej }));

      const token = await new Promise<string>((res, rej) => {
        const client = window.google.accounts.oauth2.initTokenClient({
          client_id: clientId,
          scope: 'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/photoslibrary.readonly',
          callback: (resp: any) => resp.error ? rej(resp.error) : res(resp.access_token),
        });
        client.requestAccessToken();
      });

      const picker = new window.google.picker.PickerBuilder()
        .addView(window.google.picker.ViewId.DOCS)
        .addView(window.google.picker.ViewId.PHOTOS)
        .setOAuthToken(token)
        .setDeveloperKey(apiKey)
        .setCallback(async (data: any) => {
          if (data.action !== 'picked') return;
          const docs = data.docs as any[];
          toast.info(`جاري استيراد ${docs.length} ملف...`);
          const blobs = await Promise.all(docs.map(async d => {
            const resp = await fetch(
              `https://www.googleapis.com/drive/v3/files/${d.id}?alt=media`,
              { headers: { Authorization: `Bearer ${token}` } }
            );
            const blob = await resp.blob();
            return new File([blob], d.name, { type: d.mimeType });
          }));
          addFiles(blobs, 'gdrive');
        })
        .build();
      picker.setVisible(true);
    } catch (err: any) {
      toast.error('فشل الاتصال بـ Google: ' + (err?.message || err));
    }
  };

  // ── OneDrive Picker ──────────────────────────────────────────────────────
  const openOneDrive = () => {
    const clientId = msClientId.trim();
    if (!clientId) { toast.error('أدخل Microsoft Client ID أولاً'); setSettings(true); return; }
    openOneDrivePicker(clientId, async (files) => {
      if (!files.length) return;
      toast.info(`جاري استيراد ${files.length} ملف...`);
      const blobs = await Promise.all(files.map(async (f: any) => {
        const resp = await fetch(f['@microsoft.graph.downloadUrl']);
        const blob = await resp.blob();
        return new File([blob], f.name, { type: blob.type || 'application/octet-stream' });
      }));
      addFiles(blobs, 'onedrive');
    });
  };

  // ── Save to Documents ────────────────────────────────────────────────────
  const importSelected = async () => {
    const ready = queue.filter(q => q.status === 'ready' && q.data);
    if (!ready.length) { toast.error('لا توجد ملفات جاهزة'); return; }

    const existing = loadDocFiles();
    const newDocs = ready.map(q => ({
      id: uid(), name: q.name, type: q.type, size: q.size,
      data: q.data!,
      folderId: getOrCreateFolder(q.category),
      uploadedAt: new Date().toISOString(),
      // نحفظ التصنيف الأصلي + معرف الإيصال المقابل (إن وُجد) ليبقى الربط
      // واضحاً للمراجعة لاحقاً.
      sourceCategory: q.category,
    }));
    saveDocFiles([...existing, ...newDocs]);

    // الملفات تحت تصنيف "الحوالات" تُنسخ أيضاً كصفوف هيكلية في صفحة الحوالات
    // (المستخدم يضغط "إعادة استخراج" هناك لتعبئة الحقول بالـAI). البلوبات
    // تُكتب في IndexedDB تحت معرّف الإيصال الجديد.
    const transferDocs = ready
      .filter(q => q.category === 'الحوالات')
      .map((q, i) => ({ id: newDocs[ready.indexOf(q)].id, name: q.name, data: q.data! }));
    if (transferDocs.length > 0) {
      try {
        await createTransferReceipts(transferDocs);
        toast.success(`تم استيراد ${ready.length} ملف ✓  ${transferDocs.length} حوالة أُضيفت لصفحة الحوالات`);
      } catch (e) {
        console.warn('createTransferReceipts failed', e);
        toast.success(`تم استيراد ${ready.length} ملف بنجاح ✓`);
      }
    } else {
      toast.success(`تم استيراد ${ready.length} ملف بنجاح ✓`);
    }
    setQueue(prev => prev.map(q => q.status === 'ready' ? { ...q, status: 'imported' } : q));
  };

  // وصف وجهة الحفظ بناءً على تصنيفات الملفات الجاهزة:
  // - كلها حوالات → "صفحة الحوالات"
  // - مختلطة فيها حوالات → "صفحة الحوالات + مركز المستندات"
  // - غير ذلك → "مركز المستندات"
  function destinationLabel(): string {
    const readyItems = queue.filter(q => q.status === 'ready');
    if (!readyItems.length) return 'مركز المستندات';
    const hasTransfers = readyItems.some(q => q.category === 'الحوالات');
    const allTransfers = readyItems.every(q => q.category === 'الحوالات');
    if (allTransfers) return 'صفحة الحوالات';
    if (hasTransfers) return 'صفحة الحوالات + مركز المستندات';
    return 'مركز المستندات';
  }

  const removeItem = (id: string) => setQueue(prev => prev.filter(q => q.id !== id));
  const clearImported = () => setQueue(prev => prev.filter(q => q.status !== 'imported'));

  const readyCount = queue.filter(q => q.status === 'ready').length;
  const comprCount = queue.filter(q => q.status === 'compressing').length;

  // ── Settings Panel ───────────────────────────────────────────────────────
  const saveSettings = () => {
    localStorage.setItem('aqar_g_client_id', gClientId);
    localStorage.setItem('aqar_g_api_key', gApiKey);
    localStorage.setItem('aqar_ms_client_id', msClientId);
    toast.success('تم حفظ الإعدادات');
    setSettings(false);
  };

  return (
    <div dir="rtl" style={{ color: tc }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 28, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 800, marginBottom: 4 }}>الاستيراد الذكي</h1>
          <p style={{ fontSize: 13, color: lc }}>استورد الوثائق والصور تلقائياً من أجهزتك والسحابة</p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {readyCount > 0 && (
            <button onClick={importSelected} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '10px 18px', borderRadius: 10, border: 'none', background: dark ? tc : '#ececec', color: dark ? '#18181b' : '#1f1f1f', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
              <Download style={{ width: 14, height: 14 }} />
              حفظ في {destinationLabel()} ({readyCount})
            </button>
          )}
          <button onClick={() => setSettings(s => !s)} style={{ padding: '10px 14px', borderRadius: 10, border: `1px solid ${border}`, background: cardBg, color: lc, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
            <Settings style={{ width: 14, height: 14 }} />
            إعدادات API
          </button>
        </div>
      </div>

      {/* Settings panel */}
      {settings && (
        <div style={{ ...cardStyle, marginBottom: 20, background: '#f0f0f0', borderColor: LN }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
            <Info style={{ width: 15, height: 15, color: tc }} />
            <p style={{ fontSize: 13, fontWeight: 700, color: tc }}>إعداد بيانات الاتصال بالسحابة</p>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
            {[
              { label: 'Google Client ID', value: gClientId, set: setGClientId, placeholder: '123456.apps.googleusercontent.com' },
              { label: 'Google API Key', value: gApiKey, set: setGApiKey, placeholder: 'AIza...' },
              { label: 'Microsoft Client ID', value: msClientId, set: setMsClientId, placeholder: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx' },
            ].map(({ label, value, set, placeholder }) => (
              <div key={label}>
                <p style={{ fontSize: 11, fontWeight: 600, color: lc, marginBottom: 4 }}>{label}</p>
                <input value={value} onChange={e => set(e.target.value)} placeholder={placeholder}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${border}`, background: inputBg, fontSize: 12, color: tc, outline: 'none', boxSizing: 'border-box', fontFamily: 'inherit' }} />
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={saveSettings} style={{ padding: '8px 16px', borderRadius: 8, border: 'none', background: dark ? tc : '#ececec', color: dark ? cardBg : '#1f1f1f', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>حفظ</button>
            <a href="https://console.cloud.google.com" target="_blank" rel="noopener noreferrer" style={{ padding: '8px 12px', borderRadius: 8, border: `1px solid ${border}`, background: cardBg, color: lc, fontSize: 12, textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 4 }}>
              <ExternalLink style={{ width: 11, height: 11 }} /> Google Cloud
            </a>
            <a href="https://portal.azure.com" target="_blank" rel="noopener noreferrer" style={{ padding: '8px 12px', borderRadius: 8, border: `1px solid ${border}`, background: cardBg, color: lc, fontSize: 12, textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 4 }}>
              <ExternalLink style={{ width: 11, height: 11 }} /> Azure Portal
            </a>
          </div>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.6fr', gap: 20, alignItems: 'start' }}>
        {/* LEFT — Sources */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>

          {/* Device / Drop Zone */}
          <div style={cardStyle}>
            <p style={{ fontSize: 13, fontWeight: 700, color: tc, marginBottom: 12 }}>من الجهاز</p>

            {/* Drop zone */}
            <div
              onDragOver={e => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              style={{
                border: `2px dashed ${dragging ? tc : border}`,
                borderRadius: 12, padding: '24px 16px',
                textAlign: 'center', marginBottom: 12,
                background: dragging ? (dark ? '#27272a' : '#f0f0f0') : 'transparent',
                transition: 'all 0.15s', cursor: 'pointer',
              }}
              onClick={() => fileRef.current?.click()}
            >
              <Upload style={{ width: 24, height: 24, color: lc, marginBottom: 8 }} />
              <p style={{ fontSize: 13, fontWeight: 600, color: tc, marginBottom: 2 }}>اسحب الملفات هنا</p>
              <p style={{ fontSize: 11, color: lc }}>أو اضغط للاختيار · صور، PDF، مستندات</p>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <button onClick={() => fileRef.current?.click()} style={{ padding: '9px 10px', borderRadius: 10, border: `1px solid ${border}`, background: inputBg, color: tc, fontSize: 12, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                <FolderOpen style={{ width: 13, height: 13 }} /> اختيار ملفات
              </button>
              <button onClick={() => cameraRef.current?.click()} style={{ padding: '9px 10px', borderRadius: 10, border: `1px solid ${border}`, background: inputBg, color: tc, fontSize: 12, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                <Camera style={{ width: 13, height: 13 }} /> كاميرا
              </button>
            </div>

            {/* تفكيك PDF متعدد الصفحات تلقائياً */}
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginTop: 10, padding: '8px 10px', borderRadius: 8, background: inputBg, border: `1px solid ${border}`, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={autoSplitPdf}
                onChange={e => setAutoSplitPdf(e.target.checked)}
                style={{ marginTop: 2, accentColor: tc, cursor: 'pointer' }}
              />
              <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, fontWeight: 600, color: tc }}>
                  <Scissors style={{ width: 12, height: 12 }} />
                  تفكيك ملفات PDF المدمجة تلقائياً
                </span>
                <span style={{ fontSize: 10, color: lc, lineHeight: 1.5 }}>
                  كل صفحة تصبح ملفاً مستقلاً — مثالي لإيصالات وحوالات متعددة في PDF واحد
                </span>
              </span>
            </label>

            <input ref={fileRef} type="file" multiple accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx"
              style={{ display: 'none' }} onChange={e => { if (e.target.files) addFiles(Array.from(e.target.files)); e.target.value = ''; }} />
            <input ref={cameraRef} type="file" accept="image/*" capture="environment"
              style={{ display: 'none' }} onChange={e => { if (e.target.files) addFiles(Array.from(e.target.files)); e.target.value = ''; }} />
          </div>

          {/* Cloud Sources */}
          {SERVICES.map(svc => (
            <div key={svc.id} style={{ ...cardStyle, opacity: svc.available ? 1 : 0.5 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div>
                  <p style={{ fontSize: 13, fontWeight: 700, color: tc }}>{svc.label}</p>
                  <p style={{ fontSize: 10, color: lc }}>{svc.labelEn}</p>
                </div>
                {svc.available ? (
                  <button
                    onClick={svc.id === 'gdrive' || svc.id === 'gphotos' ? openGooglePicker : svc.id === 'onedrive' ? openOneDrive : undefined}
                    style={{ padding: '7px 14px', borderRadius: 8, border: 'none', background: dark ? tc : '#ececec', color: dark ? cardBg : '#1f1f1f', fontSize: 11, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 5 }}
                  >
                    <Link style={{ width: 11, height: 11 }} /> ربط
                  </button>
                ) : (
                  <span style={{ fontSize: 10, color: lc, background: '#f0f0f0', padding: '4px 8px', borderRadius: 6, fontWeight: 600, border: `1px solid ${LN}` }}>غير متاح</span>
                )}
              </div>
              <p style={{ fontSize: 11, color: lc, marginTop: 8 }}>{svc.desc}</p>
              {svc.available && (!gClientId || !gApiKey) && (svc.id === 'gdrive' || svc.id === 'gphotos') && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 8, fontSize: 11, color: lc }}>
                  <AlertCircle style={{ width: 11, height: 11 }} /> يتطلب إعداد Google API Key
                </div>
              )}
              {svc.available && !msClientId && svc.id === 'onedrive' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 8, fontSize: 11, color: lc }}>
                  <AlertCircle style={{ width: 11, height: 11 }} /> يتطلب إعداد Microsoft Client ID
                </div>
              )}
            </div>
          ))}

          {/* Speed info */}
          <div style={{ ...cardStyle, background: '#f0f0f0', borderColor: LN }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <Zap style={{ width: 14, height: 14, color: tc }} />
              <p style={{ fontSize: 12, fontWeight: 700, color: tc }}>تسريع تحميل الصور</p>
            </div>
            <p style={{ fontSize: 11, color: lc, lineHeight: 1.7 }}>
              كل صورة تُضغط تلقائياً قبل الحفظ:<br />
              • الحجم يتقلص حتى <b>80%</b><br />
              • الأبعاد تُحسَّب بذكاء (1600px max)<br />
              • التحميل أسرع 5× مقارنة بالصورة الأصلية
            </p>
          </div>
        </div>

        {/* RIGHT — Queue */}
        <div style={cardStyle}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
            <div>
              <p style={{ fontSize: 14, fontWeight: 700, color: tc }}>قائمة الاستيراد</p>
              <p style={{ fontSize: 11, color: lc }}>{queue.length} ملف · {readyCount} جاهز · {comprCount} يُضغط</p>
            </div>
            {queue.some(q => q.status === 'imported') && (
              <button onClick={clearImported} style={{ fontSize: 11, color: lc, background: 'transparent', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 }}>
                <Trash2 style={{ width: 11, height: 11 }} /> مسح المكتملة
              </button>
            )}
          </div>

          {queue.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '48px 0', color: lc }}>
              <Cloud style={{ width: 40, height: 40, margin: '0 auto 12px', opacity: 0.3 }} />
              <p style={{ fontSize: 13 }}>لا توجد ملفات بعد</p>
              <p style={{ fontSize: 11, marginTop: 4 }}>اختر مصدراً من اليمين لبدء الاستيراد</p>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 560, overflowY: 'auto' }}>
              {queue.map(item => (
                <QueueItem key={item.id} item={item} onRemove={removeItem} onCategoryChange={(id, cat) => setQueue(prev => prev.map(q => q.id === id ? { ...q, category: cat } : q))} dark={dark} tc={tc} lc={lc} border={border} cardBg={cardBg} inputBg={inputBg} />
              ))}
            </div>
          )}

          {readyCount > 0 && (
            <button onClick={importSelected} style={{ width: '100%', padding: '12px', borderRadius: 12, border: 'none', background: dark ? tc : '#ececec', color: dark ? '#18181b' : '#1f1f1f', fontWeight: 800, fontSize: 14, cursor: 'pointer', marginTop: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              <Download style={{ width: 16, height: 16 }} />
              حفظ {readyCount} ملف في {destinationLabel()}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Queue Item ────────────────────────────────────────────────────────────────
const CATEGORIES = ['الحوالات', 'عقود المستأجرين', 'صور الأعمال', 'كشوفات الحسابات', 'مراكز التكلفة', 'مستندات أخرى'];
const SOURCE_LABELS: Record<string, string> = { device: 'الجهاز', gdrive: 'Drive', onedrive: 'OneDrive', gphotos: 'Photos' };

function QueueItem({ item, onRemove, onCategoryChange, dark, tc, lc, border, cardBg, inputBg }: {
  item: ImportFile; onRemove: (id: string) => void;
  onCategoryChange: (id: string, cat: string) => void;
  dark: boolean; tc: string; lc: string; border: string; cardBg: string; inputBg: string;
}) {
  const statusColor = { pending: lc, compressing: lc, ready: tc, imported: lc, error: tc }[item.status];
  const statusIcon = {
    pending: <RefreshCw style={{ width: 12, height: 12 }} />,
    compressing: <Loader2 style={{ width: 12, height: 12, animation: 'spin 1s linear infinite' }} />,
    ready: <Check style={{ width: 12, height: 12 }} />,
    imported: <CheckCircle2 style={{ width: 12, height: 12 }} />,
    error: <AlertCircle style={{ width: 12, height: 12 }} />,
  }[item.status];
  const statusLabel = { pending: 'انتظار', compressing: 'ضغط...', ready: 'جاهز', imported: 'تم الحفظ', error: 'خطأ' }[item.status];

  return (
    <div style={{ display: 'flex', gap: 10, padding: '10px 12px', borderRadius: 10, background: dark ? '#1f1f23' : '#f0f0f0', border: `1px solid ${border}`, alignItems: 'center' }}>
      {/* Thumbnail */}
      <div style={{ width: 44, height: 44, borderRadius: 8, background: dark ? '#27272a' : '#d8d8d8', flexShrink: 0, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {item.preview ? (
          <img src={item.preview} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} loading="lazy" />
        ) : (
          <FileText style={{ width: 18, height: 18, color: lc }} />
        )}
      </div>

      {/* Info */}
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ fontSize: 12, fontWeight: 600, color: tc, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginBottom: 4 }}>{item.name}</p>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontSize: 10, color: lc }}>{formatFileSize(item.size)}</span>
          <span style={{ fontSize: 10, color: lc }}>·</span>
          <span style={{ fontSize: 10, color: lc }}>{SOURCE_LABELS[item.source]}</span>
          <select
            value={item.category}
            onChange={e => onCategoryChange(item.id, e.target.value)}
            style={{ fontSize: 10, color: tc, background: inputBg, border: `1px solid ${border}`, borderRadius: 6, padding: '2px 6px', fontFamily: 'inherit', cursor: 'pointer' }}
          >
            {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
      </div>

      {/* Status */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, color: statusColor, flexShrink: 0 }}>
        {statusIcon}
        <span style={{ fontSize: 10, fontWeight: 600 }}>{statusLabel}</span>
      </div>

      {/* Remove */}
      {item.status !== 'imported' && (
        <button onClick={() => onRemove(item.id)} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: lc, padding: 4, display: 'flex', flexShrink: 0 }}>
          <X style={{ width: 13, height: 13 }} />
        </button>
      )}
    </div>
  );
}
