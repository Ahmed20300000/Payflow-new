import { useState, useEffect, useRef } from 'react';
import { compressImage, isImage } from '@/lib/imageUtils';
import { putFileData, getFileData, deleteFileData, deleteFilesData } from '@/lib/fileDb';
import { getReceipts, addReceipts, type ReceiptRow } from '@/lib/receiptsStore';
import { sha256OfDataUrl } from '@/lib/receiptDedup';
import { getTenants, saveTenant, getProperties } from '@/lib/storage';
import { extractContract, EMPTY_CONTRACT, type ContractFields } from '@/lib/docExtract';
import { addRoomContract, STUDENT_ROOMS } from '@/lib/roomContracts';
import {
  Folder, FolderOpen, Upload, Trash2, X, File, FileImage, FileText,
  ChevronRight, Home, Plus, Search, Download, Eye, ZoomIn,
  ArrowRight, FolderPlus, Wand2, Pencil,
} from 'lucide-react';
import { toast } from 'sonner';

const TC = '#000';
const LC = '#6a6a6a';
const LN = '#d8d8d8';
const CARD: React.CSSProperties = { background: '#fff', border: `1px solid ${LN}`, borderRadius: 14 };

// ── Types ──────────────────────────────────────────────────────────────────
interface DocFile {
  id: string;
  name: string;
  type: string;
  size: number;
  data?: string;       // base64 — kept only in memory or legacy; persisted in IndexedDB
  folderId: string;
  uploadedAt: string;
}

interface DocFolder {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: string;
  icon?: string;
}

// ── Storage helpers ─────────────────────────────────────────────────────────
function uid() { return Math.random().toString(36).slice(2) + Date.now().toString(36); }

function loadFolders(): DocFolder[] {
  try { return JSON.parse(localStorage.getItem('aqar_doc_folders') || '[]'); } catch { return []; }
}
function saveFolders(f: DocFolder[]) { localStorage.setItem('aqar_doc_folders', JSON.stringify(f)); }

function loadFiles(): DocFile[] {
  try { return JSON.parse(localStorage.getItem('aqar_doc_files') || '[]'); } catch { return []; }
}
function saveFiles(files: DocFile[]) {
  // Strip file data — only metadata goes in localStorage; blobs live in IndexedDB
  const meta = files.map(({ data: _d, ...rest }) => rest);
  localStorage.setItem('aqar_doc_files', JSON.stringify(meta));
}

// ── Work-photo category matcher ─────────────────────────────────────────────
const WORK_CATEGORIES: { keywords: string[]; label: string }[] = [
  { keywords: ['سباكة', 'plumb', 'pipe', 'مياه', 'صرف'], label: 'أعمال السباكة' },
  { keywords: ['كهرباء', 'electric', 'كهربا', 'لمبة', 'كابل'], label: 'أعمال الكهرباء' },
  { keywords: ['دهان', 'paint', 'طلاء', 'لون'], label: 'أعمال الدهانات' },
  { keywords: ['بلاط', 'tile', 'سيراميك', 'رخام', 'floor'], label: 'أعمال البلاط' },
  { keywords: ['تكييف', 'ac', 'air', 'مكيف'], label: 'أعمال التكييف' },
  { keywords: ['واجهة', 'facade', 'حجر', 'stone'], label: 'واجهة المبنى' },
  { keywords: ['مصعد', 'lift', 'elevator'], label: 'صيانة المصعد' },
  { keywords: ['نظافة', 'clean', 'تنظيف'], label: 'أعمال النظافة' },
];

// ── Transfer Receipts auto-sync helpers ─────────────────────────────────────
// Receipt metadata lives in the shared IndexedDB-backed store (lib/receiptsStore).
function genId() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }

async function extractTransferFromDataUrl(dataUrl: string): Promise<Record<string, any>> {
  const mime = dataUrl.split(';')[0].split(':')[1] || 'image/jpeg';
  const b64  = dataUrl.split(',')[1] || '';
  const prompt = `أنت محلل إيصالات تحويل بنكي. استخرج البيانات وأرجع JSON فقط:
{"date":"YYYY-MM-DD","operationType":"حوالة صادرة أو واردة","senderName":"","senderAccount":"","amount":0,"recipientName":"","recipientAccount":"","referenceNumber":""}
أرجع JSON فقط بلا أي نص إضافي.`;
  try {
    const res = await fetch('/api-dev-server/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: [
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: `data:${mime};base64,${b64}` } },
      ]}] }),
    });
    const data = await res.json();
    const match = (data.reply || '{}').match(/\{[\s\S]*\}/);
    if (!match) return {};
    return JSON.parse(match[0]);
  } catch { return {}; }
}

function guessWorkCategory(filename: string): string | null {
  const lower = filename.toLowerCase();
  for (const cat of WORK_CATEGORIES) {
    if (cat.keywords.some(k => lower.includes(k))) return cat.label;
  }
  return null;
}

// ── Root folder seeds ──────────────────────────────────────────────────────
// Sub-seeds: داخل "عقود المستأجرين" نُنشئ مجلدين فرعيين لتنظيم العقود.
const ROOT_SEEDS: Omit<DocFolder, 'createdAt'>[] = [
  { id: 'root-tenants', name: 'عقود المستأجرين', parentId: null, icon: '📋' },
  { id: 'root-transfers', name: 'الحوالات', parentId: null, icon: '💸' },
  { id: 'root-costs', name: 'مراكز التكلفة', parentId: null, icon: '📁' },
  { id: 'root-work', name: 'صور الأعمال', parentId: null, icon: '🏗️' },
  { id: 'root-other', name: 'مستندات أخرى', parentId: null, icon: '📄' },
  // Sub-folders under root-tenants for organized contracts
  { id: 'sub-tenants-apts',  name: 'عقود الشقق',          parentId: 'root-tenants', icon: '🏠' },
  { id: 'sub-tenants-hotel', name: 'عقود الغرف الفندقية', parentId: 'root-tenants', icon: '🛏️' },
];
const ROOT_SEED_IDS = new Set(ROOT_SEEDS.map(s => s.id));

// Tombstones — تذكُّر المجلدات التي حذفها المستخدم صراحةً لمنع إعادة بذرها.
// نخزّن طبقتين: (أ) معرفات (root-*، sub-*، tenant-id محدد)؛
// (ب) توقيعات المستأجر (name|unitNumber) لأن نفس المستأجر قد يكون له عدة
// عقود (IDs مختلفة) فحذف مجلده يجب أن يمنع كل العقود من إعادة إنشائه.
function loadDeletedSeedIds(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem('aqar_doc_folders_deleted') || '[]')); }
  catch { return new Set(); }
}
function saveDeletedSeedIds(s: Set<string>) {
  localStorage.setItem('aqar_doc_folders_deleted', JSON.stringify([...s]));
}
function loadDeletedTenantSigs(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem('aqar_doc_folders_deleted_tenant_sigs') || '[]')); }
  catch { return new Set(); }
}
function saveDeletedTenantSigs(s: Set<string>) {
  localStorage.setItem('aqar_doc_folders_deleted_tenant_sigs', JSON.stringify([...s]));
}

function ensureRootFolders(folders: DocFolder[]): DocFolder[] {
  const deleted = loadDeletedSeedIds();
  const out = [...folders];
  for (const seed of ROOT_SEEDS) {
    if (deleted.has(seed.id)) continue;
    if (!out.find(f => f.id === seed.id)) {
      out.push({ ...seed, createdAt: new Date().toISOString() });
    }
  }
  // Migration: any existing tenant-* folder still parented under root-tenants
  // moves into sub-tenants-apts (only if that sub-folder still exists).
  const hasAptSub = out.some(f => f.id === 'sub-tenants-apts');
  if (hasAptSub) {
    for (const f of out) {
      if (f.id.startsWith('tenant-') && f.parentId === 'root-tenants') {
        f.parentId = 'sub-tenants-apts';
      }
    }
  }
  return out;
}

function tenantSig(name: string, unitNumber: string): string {
  return `${(name || '').trim()}|${(unitNumber || '').trim()}`;
}

// Resolve a tenant- folder's stable signature from authoritative tenant data
// (folder id encodes the tenant id, e.g. "tenant-<id>"). Fallback to parsing
// the folder display name when the tenant no longer exists or the id format
// is unexpected — keeps tombstones working for renamed/orphaned folders.
function tenantSigFromFolder(f: DocFolder, tenantsById: Map<string, { name: string; unitNumber: string }>): string {
  if (!f.id.startsWith('tenant-')) return '';
  const tid = f.id.slice('tenant-'.length);
  const t = tenantsById.get(tid);
  if (t) return tenantSig(t.name, t.unitNumber);
  const m = f.name.match(/^(.*?)\s—\sشقة\s(.+)$/);
  return m ? tenantSig(m[1], m[2]) : '';
}

function ensureTenantFolders(folders: DocFolder[]): DocFolder[] {
  const tenants = getTenants();
  const tenantsById = new Map(tenants.map(t => [t.id, { name: t.name, unitNumber: t.unitNumber }]));
  const deletedIds  = loadDeletedSeedIds();
  const deletedSigs = loadDeletedTenantSigs();
  const out = [...folders];
  // Parent: إذا كان sub-tenants-apts موجوداً نضع التيننت تحته، وإلا تحت root-tenants.
  const parentForApt = out.some(f => f.id === 'sub-tenants-apts')
    ? 'sub-tenants-apts' : 'root-tenants';
  // Signatures already covered by an existing folder — derived from
  // authoritative tenant data when possible (survives folder rename).
  const seen = new Set<string>(
    out.filter(f => f.id.startsWith('tenant-'))
       .map(f => tenantSigFromFolder(f, tenantsById))
       .filter(Boolean)
  );
  for (const t of tenants) {
    const folderId = 'tenant-' + t.id;
    const sig = tenantSig(t.name, t.unitNumber);
    if (deletedIds.has(folderId)) continue;
    if (deletedSigs.has(sig))     continue;
    if (seen.has(sig))            continue;
    seen.add(sig);
    if (!out.find(f => f.id === folderId)) {
      out.push({
        id: folderId,
        name: t.name + ' — شقة ' + t.unitNumber,
        parentId: parentForApt,
        createdAt: new Date().toISOString(),
      });
    }
  }
  return out;
}

function formatSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

// ── Component ──────────────────────────────────────────────────────────────
export default function Documents() {
  const [folders, setFolders] = useState<DocFolder[]>([]);
  const [files, setFiles] = useState<DocFile[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [preview, setPreview] = useState<DocFile | null>(null);
  const [previewData, setPreviewData] = useState<string | null>(null);
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [aiRunning, setAiRunning] = useState(false);
  const [pendingUpload, setPendingUpload] = useState(false);
  // Auto-contract-extraction queue — يُملأ عند رفع ملفات لمجلدي عقود الشقق/الغرف.
  // كل عنصر يحمل بيانات مستخرجة قابلة للتعديل قبل الحفظ في الإيرادات.
  type ReviewItem = {
    fileName: string;
    fileId: string;            // نفس معرف DocFile لإرجاع المستخدم للملف عند الإلغاء
    folderKind: 'apt' | 'hotel';
    extracted: ContractFields;
    file?: File;               // مطلوب فقط لـ addRoomContract (يخزّن نسخة منفصلة)
  };
  const [reviewQueue, setReviewQueue] = useState<ReviewItem[]>([]);
  const [reviewBusy,  setReviewBusy]  = useState(false);
  // قفل حفظ يمنع double-click فينشئ مستأجرين/عقود مكرّرة.
  const [savingReview, setSavingReview] = useState(false);
  const uploadRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let f = ensureRootFolders(loadFolders());
    f = ensureTenantFolders(f);
    saveFolders(f);
    setFolders(f);
    // Migrate legacy files: if any stored file still has data in localStorage, move it to IndexedDB
    const existing = loadFiles();
    const legacy = existing.filter(fi => fi.data);
    if (legacy.length > 0) {
      Promise.all(legacy.map(fi => putFileData(fi.id, fi.data!))).then(() => {
        saveFiles(existing); // strips data field and re-saves
        setFiles(existing.map(({ data: _d, ...rest }) => rest));
      });
    } else {
      setFiles(existing);
    }
  }, []);

  function refresh() {
    let f = ensureRootFolders(loadFolders());
    f = ensureTenantFolders(f);
    setFolders(f);
    setFiles(loadFiles());
  }

  // Trigger upload dialog after navigating to a folder
  useEffect(() => {
    if (pendingUpload && currentId !== null) {
      setTimeout(() => uploadRef.current?.click(), 80);
      setPendingUpload(false);
    }
  }, [pendingUpload, currentId]);

  function navigateAndUpload(folderId: string) {
    setCurrentId(folderId);
    setPendingUpload(true);
  }

  // Breadcrumb path
  function getPath(folderId: string | null): DocFolder[] {
    if (!folderId) return [];
    const path: DocFolder[] = [];
    let cur: DocFolder | undefined = folders.find(f => f.id === folderId);
    while (cur) {
      path.unshift(cur);
      cur = cur.parentId ? folders.find(f => f.id === cur!.parentId) : undefined;
    }
    return path;
  }

  const currentFolder = currentId ? folders.find(f => f.id === currentId) : null;
  const subFolders = folders.filter(f => f.parentId === currentId);
  const currentFiles = search
    ? files.filter(f => f.name.toLowerCase().includes(search.toLowerCase()))
    : files.filter(f => f.folderId === currentId);
  const breadcrumb = getPath(currentId);

  // أي مجلد يُعتبر "مجلد عقود" → نشغّل استخراج تلقائي بعد الرفع.
  // sub-tenants-apts  → عقود شقق سكنية → ينشئ Tenant.
  // sub-tenants-hotel → عقود غرف فندقية → ينشئ RoomContract.
  function contractFolderKind(folderId: string | null): 'apt' | 'hotel' | null {
    if (folderId === 'sub-tenants-apts')  return 'apt';
    if (folderId === 'sub-tenants-hotel') return 'hotel';
    return null;
  }

  // Upload files — data stored in IndexedDB, metadata in localStorage
  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files || []);
    if (!picked.length || currentId === null) { toast.error('اختر مجلداً أولاً'); return; }
    const allFiles = loadFiles();
    const newMeta: DocFile[] = [];
    // نحتفظ بالـ File الأصلي مع الـ id حتى نُمرّره لاحقاً لـ extractContract
    // (أبقى من إعادة قراءته من IndexedDB لأنه يحفظ نوع/اسم الملف الأصلي).
    const uploadedPairs: { id: string; file: File }[] = [];
    for (const file of picked) {
      if (allFiles.find(f => f.folderId === currentId && f.name === file.name)) {
        toast.error(`الملف "${file.name}" موجود مسبقاً في هذا المجلد`);
        continue;
      }
      let data: string;
      let finalType = file.type;
      let finalSize = file.size;
      if (isImage(file.type)) {
        const compressed = await compressImage(file, { maxWidth: 1600, maxHeight: 1600, quality: 0.78 });
        data = compressed.base64;
        finalType = compressed.type;
        finalSize = compressed.size;
      } else {
        data = await toBase64(file);
      }
      const id = uid();
      await putFileData(id, data);                       // store in IndexedDB
      newMeta.push({ id, name: file.name, type: finalType, size: finalSize, folderId: currentId!, uploadedAt: new Date().toISOString() });
      uploadedPairs.push({ id, file });
    }
    if (newMeta.length) {
      const updated = [...allFiles, ...newMeta];
      saveFiles(updated);                               // saves metadata only
      setFiles(updated);
      toast.success(`تم رفع ${newMeta.length} ملف`);
    }
    e.target.value = '';

    // ── Auto-extract for contract folders ────────────────────────────────
    // داخل مجلدي عقود الشقق/الغرف نشغّل AI استخراج لكل ملف ونُجمّع النتائج
    // في طابور مراجعة. المستخدم يراجع/يعدّل ثم يحفظ → سجل في الإيرادات.
    const kind = contractFolderKind(currentId);
    if (kind && uploadedPairs.length) {
      const tid = toast.loading(`جاري قراءة ${uploadedPairs.length} عقد بالذكاء الاصطناعي…`);
      setReviewBusy(true);
      try {
        // نُجري الاستخراج بالتوازي، ثم نُلحق النتائج بالطابور بدلاً من
        // استبداله. هذا يحافظ على العناصر المعلقة من رفعات سابقة لم تُراجَع
        // بعد، ويمنع overwrite race عند رفع دفعتين متلاحقتين.
        const settled = await Promise.allSettled(
          uploadedPairs.map(async ({ id, file }) => {
            let extracted: ContractFields = { ...EMPTY_CONTRACT };
            try { extracted = await extractContract(file); }
            catch (err) { console.error('[Documents] extractContract failed', file.name, err); }
            return { fileName: file.name, fileId: id, folderKind: kind, extracted, file } as ReviewItem;
          })
        );
        const items: ReviewItem[] = settled
          .filter((s): s is PromiseFulfilledResult<ReviewItem> => s.status === 'fulfilled')
          .map(s => s.value);
        toast.dismiss(tid);
        setReviewQueue(q => [...q, ...items]);
        toast.message(`جاهز للمراجعة: ${items.length} عقد`);
      } finally {
        setReviewBusy(false);
      }
    }
  }

  // Save a reviewed contract → creates Tenant / RoomContract.
  // يقفل setSavingReview لمنع double-click ينشئ سجلات مكرّرة، ويُزيل
  // العنصر بمعرّفه (fileId) بدل index — حتى لو تغيّر ترتيب الطابور.
  async function handleSaveReviewed(fileId: string, fields: ContractFields) {
    if (savingReview) return;
    const item = reviewQueue.find(r => r.fileId === fileId);
    if (!item) return;
    setSavingReview(true);
    try {
      if (item.folderKind === 'apt') {
        const props = getProperties();
        const propertyId = props[0]?.id || 'prop-1';
        saveTenant({
          propertyId,
          name: fields.name || item.fileName.replace(/\.[^.]+$/, ''),
          phone: fields.phone || '',
          nationalId: fields.nationalId || '',
          unitNumber: fields.unitNumber || '',
          floorNumber: '',
          contractNumber: fields.contractNumber || '',
          monthlyRent: fields.annualRent || 0,   // المخزَّن = سنوي (انظر تعليق Payments)
          contractStart: fields.contractStart || '',
          contractEnd: fields.contractEnd || '',
          paymentSystem: fields.paymentSystem || '',
          paymentDates: fields.paymentDates || '',
          status: 'active',
          notes: `مُستخرَج من ملف: ${item.fileName}`,
        });
        toast.success('تمت إضافة العقد إلى صفحة الإيرادات');
      } else {
        // hotel — يحتاج roomNumber + parentUnit.
        const room = fields.unitNumber.trim() || prompt('رقم الغرفة الفندقية (مثلاً 301):') || '';
        if (!room) { toast.error('رقم الغرفة مطلوب'); return; }
        const parent = STUDENT_ROOMS.find(r => r.roomNumber === room)?.parentUnit || room;
        if (!item.file) { toast.error('تعذّر قراءة الملف لإعادة الحفظ'); return; }
        await addRoomContract(item.file, {
          roomNumber: room,
          parentUnit: parent,
          tenantName: fields.name || undefined,
          monthlyRent: fields.annualRent || undefined,
          note: `عقد ${fields.contractStart || ''} → ${fields.contractEnd || ''}`.trim(),
        });
        toast.success('تمت إضافة العقد إلى الغرف الفندقية');
      }
      // أزل العنصر من الطابور بمعرّفه (مأمون ضد إعادة الترتيب).
      setReviewQueue(q => q.filter(r => r.fileId !== fileId));
    } catch (err) {
      console.error('[Documents] save reviewed failed', err);
      toast.error('فشل الحفظ');
    } finally {
      setSavingReview(false);
    }
  }

  function handleSkipReviewed(fileId: string) {
    if (savingReview) return;
    setReviewQueue(q => q.filter(r => r.fileId !== fileId));
  }

  function toBase64(file: File): Promise<string> {
    return new Promise((res, rej) => {
      const reader = new FileReader();
      reader.onload = () => res(reader.result as string);
      reader.onerror = rej;
      reader.readAsDataURL(file);
    });
  }

  function handleDelete(id: string) {
    if (!confirm('حذف هذا الملف؟')) return;
    deleteFileData(id);                                  // remove from IndexedDB
    const updated = loadFiles().filter(f => f.id !== id);
    saveFiles(updated);
    setFiles(updated);
    toast.success('تم حذف الملف');
  }

  function handleDeleteFolder(id: string) {
    const folder = folders.find(f => f.id === id);
    const isAutoSeed = ROOT_SEED_IDS.has(id) || id.startsWith('tenant-');
    const msg = isAutoSeed
      ? 'تحذير: هذا مجلد رئيسي. سيتم حذفه نهائياً مع كل محتوياته، ولن يُعاد إنشاؤه تلقائياً. هل أنت متأكد؟'
      : `حذف "${folder?.name || 'هذا المجلد'}" وجميع محتوياته؟`;
    if (!confirm(msg)) return;
    // Snapshot BEFORE mutating storage — needed to compute tombstones for
    // descendants whose records get removed by saveFolders below.
    const allBefore = loadFolders();
    const tenantsById = new Map(getTenants().map(t => [t.id, { name: t.name, unitNumber: t.unitNumber }]));
    const toDelete = getAllDescendants(id);
    const allFolders = allBefore.filter(f => !toDelete.includes(f.id) && f.id !== id);
    const allFiles = loadFiles();
    const removedFileIds = allFiles.filter(f => toDelete.includes(f.folderId) || f.folderId === id).map(f => f.id);
    deleteFilesData(removedFileIds);                     // remove from IndexedDB
    const remaining = allFiles.filter(f => !toDelete.includes(f.folderId) && f.folderId !== id);
    // Tombstone: prevent re-seeding for auto-managed folders (root + tenant-*).
    const tomb = loadDeletedSeedIds();
    const sigTomb = loadDeletedTenantSigs();
    const tombstoneFolder = (f: DocFolder) => {
      if (ROOT_SEED_IDS.has(f.id) || f.id.startsWith('tenant-')) tomb.add(f.id);
      // For tenant-* folders, also tombstone by stable signature so other
      // contract IDs (same name+unit) don't resurrect the folder on refresh.
      // Signature is derived from authoritative tenant data (survives rename).
      if (f.id.startsWith('tenant-')) {
        const sig = tenantSigFromFolder(f, tenantsById);
        if (sig) sigTomb.add(sig);
      }
    };
    if (folder) tombstoneFolder(folder);
    for (const dId of toDelete) {
      const df = allBefore.find(f => f.id === dId);
      if (df) tombstoneFolder(df);
    }
    // Persist after tombstones are computed.
    saveFolders(allFolders);
    saveFiles(remaining);
    saveDeletedSeedIds(tomb);
    saveDeletedTenantSigs(sigTomb);
    refresh();
    toast.success('تم الحذف');
  }

  function handleRenameFolder(id: string) {
    const folder = folders.find(f => f.id === id);
    if (!folder) return;
    const next = window.prompt('اسم المجلد الجديد:', folder.name);
    if (next === null) return;
    const trimmed = next.trim();
    if (!trimmed) { toast.error('لا يمكن أن يكون الاسم فارغاً'); return; }
    if (trimmed === folder.name) return;
    const updated = loadFolders().map(f => f.id === id ? { ...f, name: trimmed } : f);
    saveFolders(updated);
    refresh();
    toast.success('تم تعديل الاسم');
  }

  function getAllDescendants(parentId: string): string[] {
    const children = folders.filter(f => f.parentId === parentId).map(f => f.id);
    return [...children, ...children.flatMap(cid => getAllDescendants(cid))];
  }

  function handleCreateFolder(e: React.FormEvent) {
    e.preventDefault();
    if (!newFolderName.trim()) { toast.error('أدخل اسم المجلد'); return; }
    const allFolders = loadFolders();
    const newF: DocFolder = { id: uid(), name: newFolderName.trim(), parentId: currentId, createdAt: new Date().toISOString() };
    saveFolders([...allFolders, newF]);
    refresh();
    setShowNewFolder(false);
    setNewFolderName('');
    toast.success('تم إنشاء المجلد');
  }

  async function downloadFile(f: DocFile) {
    const data = await getFileData(f.id);
    if (!data) { toast.error('تعذّر تحميل الملف'); return; }
    const a = document.createElement('a');
    a.href = data;
    a.download = f.name;
    a.click();
  }

  async function openPreview(f: DocFile) {
    setPreview(f);
    setPreviewData(null);
    const data = await getFileData(f.id);
    setPreviewData(data);
  }

  function closePreview() {
    setPreview(null);
    setPreviewData(null);
  }

  // AI auto-sort: sort work photos + transfers by filename pattern
  async function handleRemoveDuplicates() {
    const allFiles = loadFiles();
    // Group by (folderId, normalized name, size). Keep the oldest upload, drop the rest.
    const seen = new Map<string, DocFile>();
    const toDelete: DocFile[] = [];
    const sorted = [...allFiles].sort(
      (a, b) => new Date(a.uploadedAt).getTime() - new Date(b.uploadedAt).getTime()
    );
    for (const f of sorted) {
      const key = `${f.folderId}|${f.name.trim().toLowerCase()}|${f.size}`;
      if (seen.has(key)) toDelete.push(f);
      else seen.set(key, f);
    }
    if (toDelete.length === 0) {
      toast.info('لا توجد ملفات مكررة');
      return;
    }
    const ok = window.confirm(`سيتم حذف ${toDelete.length} ملف مكرر — هل تريد المتابعة؟`);
    if (!ok) return;
    const keptIds = new Set(Array.from(seen.values()).map((f) => f.id));
    const kept = allFiles.filter((f) => keptIds.has(f.id));
    saveFiles(kept);
    await deleteFilesData(toDelete.map((f) => f.id));
    setFiles(kept);
    toast.success(`تم حذف ${toDelete.length} ملف مكرر`);
  }

  async function handleAiSort() {
    setAiRunning(true);
    const allFiles = loadFiles();
    const allFolders = loadFolders();
    let newFolders = [...allFolders];
    let moved = 0;

    // 1. Sort work photos (صور الأعمال descendants)
    const workDescendants = [
      'root-work',
      ...newFolders.filter(f => f.parentId === 'root-work').map(f => f.id)
    ];
    const workPhotos = allFiles.filter(f => workDescendants.includes(f.folderId));
    for (const file of workPhotos) {
      const cat = guessWorkCategory(file.name);
      if (!cat) continue;
      // Find or create category sub-folder
      let catFolder = newFolders.find(f => f.parentId === 'root-work' && f.name === cat);
      if (!catFolder) {
        catFolder = { id: uid(), name: cat, parentId: 'root-work', createdAt: new Date().toISOString() };
        newFolders = [...newFolders, catFolder];
      }
      if (file.folderId !== catFolder.id) {
        file.folderId = catFolder.id;
        moved++;
      }
    }

    // 2. Sort transfers by person name (filename format: "اسم_الشخص*" or "حوالة*")
    const transferDescendants = [
      'root-transfers',
      ...newFolders.filter(f => f.parentId === 'root-transfers').map(f => f.id)
    ];
    const transferFiles = allFiles.filter(f => transferDescendants.includes(f.folderId));
    for (const file of transferFiles) {
      // Extract name: try to detect "لـ XXX" or first Arabic word group
      const nameMatch = file.name.match(/[\u0600-\u06FF][\u0600-\u06FF\s]{2,}/);
      if (!nameMatch) continue;
      const personName = nameMatch[0].trim().split(/\s+/).slice(0, 3).join(' ');
      if (!personName) continue;
      let personFolder = newFolders.find(f => f.parentId === 'root-transfers' && f.name === personName);
      if (!personFolder) {
        personFolder = { id: uid(), name: personName, parentId: 'root-transfers', createdAt: new Date().toISOString() };
        newFolders = [...newFolders, personFolder];
      }
      if (file.folderId !== personFolder.id) {
        file.folderId = personFolder.id;
        moved++;
      }
    }

    // Remove duplicates (same name + size in same folder)
    const seen = new Set<string>();
    const dedupedFiles = allFiles.filter(f => {
      const key = `${f.folderId}|${f.name}|${f.size}`;
      if (seen.has(key)) { moved++; return false; }
      seen.add(key);
      return true;
    });

    saveFolders(newFolders);
    saveFiles(dedupedFiles);
    refresh();
    setAiRunning(false);
    toast.success(moved > 0 ? `تم الفرز وحذف ${moved} مكرر/ملف منقول` : 'لم يتم العثور على ملفات للفرز');

    // ── Auto-sync: add transfer files to إيصالات التحويل page ──────────────
    const allTransferIds = new Set([
      'root-transfers',
      ...newFolders.filter(f => f.parentId === 'root-transfers').map(f => f.id),
    ]);
    const syncFiles = dedupedFiles.filter(f => allTransferIds.has(f.folderId));
    if (syncFiles.length === 0) return;

    const existingReceipts = await getReceipts();
    const existingNames   = new Set(existingReceipts.map(r => r.documentName));
    const toProcess       = syncFiles.filter(f => !existingNames.has(f.name));
    if (toProcess.length === 0) {
      toast.info('جميع الحوالات موجودة بالفعل في إيصالات التحويل');
      return;
    }

    const tid = toast.loading(`جارٍ تحليل ${toProcess.length} حوالة بالذكاء الاصطناعي وإضافتها…`);
    const newRows: ReceiptRow[] = [];
    for (const docFile of toProcess) {
      try {
        const dataUrl = await getFileData(docFile.id);
        if (!dataUrl) continue;
        const fh = await sha256OfDataUrl(dataUrl);
        const p = await extractTransferFromDataUrl(dataUrl);
        const newId = genId();
        // Blob lives in IndexedDB keyed by the receipt id (no inline documentUrl).
        await putFileData(newId, dataUrl);
        window.dispatchEvent(new CustomEvent('aqar:receipt-blob-updated', { detail: { id: newId } }));
        // ZERO-FABRICATION: never invent date/operation/reference. Missing fields
        // stay empty; the dedup guard relies on the file hash + real OCR metadata.
        newRows.push({
          id: newId,
          date: p.date || '',
          operationType: p.operationType || '',
          senderName: p.senderName || '',
          senderAccount: p.senderAccount || '',
          amount: Number(p.amount) || 0,
          recipientName: p.recipientName || '',
          recipientAccount: p.recipientAccount || '',
          costCenter: '',
          referenceNumber: p.referenceNumber || '',
          phone: '',
          documentName: docFile.name,
          createdAt: new Date().toISOString(),
          ...(fh ? { fileHash: fh, originalFileHash: fh } : {}),
        });
      } catch { /* skip failed files */ }
    }
    const res = newRows.length ? await addReceipts(newRows, { uploadedBy: 'مزامنة مركز المستندات' }) : null;
    toast.dismiss(tid);
    if (res) {
      toast.success(`✓ تمت إضافة ${res.added + res.review} حوالة لصفحة إيصالات التحويل`);
      if (res.duplicates > 0) toast.warning(`تم تجاهل ${res.duplicates} حوالة مكررة (مرفوعة مسبقاً)`);
    }
  }

  const isRoot = !currentId;

  return (
    <div dir="rtl" style={{ color: TC }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16, flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 800 }}>مركز المستندات</h1>
          <p style={{ fontSize: 13, color: LC, marginTop: 2 }}>{files.length} ملف • {folders.filter(f => !f.parentId).length} مجلدات رئيسية</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button onClick={handleAiSort} disabled={aiRunning}
            style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 10, background: '#f0f0f0', color: TC, fontSize: 13, fontWeight: 600, border: `1px solid ${LN}`, cursor: 'pointer' }}>
            <Wand2 style={{ width: 14, height: 14 }} />
            {aiRunning ? 'جارٍ الفرز…' : 'فرز ذكي'}
          </button>
          <button onClick={handleRemoveDuplicates}
            title="حذف الملفات المكررة (نفس الاسم والحجم في نفس المجلد)"
            style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 10, background: '#fff', color: TC, fontSize: 13, fontWeight: 600, border: `1px solid ${LN}`, cursor: 'pointer' }}>
            <Trash2 style={{ width: 14, height: 14 }} /> حذف المكرر
          </button>
          {currentId !== null && (
            <button onClick={() => setShowNewFolder(true)}
              style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 10, background: '#fff', color: TC, fontSize: 13, fontWeight: 600, border: `1px solid ${LN}`, cursor: 'pointer' }}>
              <FolderPlus style={{ width: 14, height: 14 }} /> مجلد جديد
            </button>
          )}
          <button onClick={() => currentId !== null ? uploadRef.current?.click() : undefined}
            style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 16px', borderRadius: 10, background: '#ececec', color: '#1f1f1f', fontSize: 13, fontWeight: 600, border: 'none', cursor: 'pointer', opacity: currentId !== null ? 1 : 0.5 }}>
            <Upload style={{ width: 14, height: 14 }} /> رفع ملفات
          </button>
          <input ref={uploadRef} type="file" multiple accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx" onChange={handleUpload} style={{ display: 'none' }} />
        </div>
      </div>

      {/* Search */}
      <div style={{ position: 'relative', marginBottom: 14 }}>
        <Search style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', width: 14, height: 14, color: LC, pointerEvents: 'none' }} />
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="بحث في جميع الملفات..."
          style={{ width: '100%', padding: '9px 36px 9px 12px', borderRadius: 10, border: `1.5px solid ${LN}`, fontSize: 13, color: TC, outline: 'none', background: '#fff', boxSizing: 'border-box' }} />
      </div>

      {/* Breadcrumb */}
      {!search && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginBottom: 16, flexWrap: 'wrap' }}>
          <button onClick={() => setCurrentId(null)} style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '4px 8px', borderRadius: 6, border: 'none', background: 'transparent', cursor: 'pointer', color: currentId ? LC : TC, fontSize: 13 }}>
            <Home style={{ width: 13, height: 13 }} /> الرئيسية
          </button>
          {breadcrumb.map((bc, i) => (
            <span key={bc.id} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <ChevronRight style={{ width: 12, height: 12, color: LN, transform: 'rotate(180deg)' }} />
              <button onClick={() => setCurrentId(bc.id)} style={{ padding: '4px 8px', borderRadius: 6, border: 'none', background: i === breadcrumb.length - 1 ? '#f0f0f0' : 'transparent', cursor: 'pointer', color: i === breadcrumb.length - 1 ? TC : LC, fontSize: 13, fontWeight: i === breadcrumb.length - 1 ? 700 : 400 }}>
                {bc.icon} {bc.name}
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Search results */}
      {search ? (
        <div>
          <p style={{ fontSize: 12, color: LC, marginBottom: 10 }}>نتائج البحث: {currentFiles.length} ملف</p>
          {currentFiles.length === 0 && <div style={{ ...CARD, padding: 40, textAlign: 'center' }}><p style={{ color: LC }}>لا توجد نتائج</p></div>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {currentFiles.map(f => <FileRow key={f.id} file={f} onPreview={() => setPreview(f)} onDelete={() => handleDelete(f.id)} onDownload={() => downloadFile(f)} folderName={folders.find(fd => fd.id === f.folderId)?.name} />)}
          </div>
        </div>
      ) : (
        <>
          {/* Drop zone when inside a folder */}
          {currentId !== null && (
            <div onClick={() => uploadRef.current?.click()}
              style={{ border: `2px dashed ${LN}`, borderRadius: 14, padding: '18px 20px', marginBottom: 16, textAlign: 'center', cursor: 'pointer', transition: 'all 0.15s' }}
              onMouseEnter={e => { const el = e.currentTarget as HTMLDivElement; el.style.borderColor = TC; el.style.background = '#f8f8f8'; }}
              onMouseLeave={e => { const el = e.currentTarget as HTMLDivElement; el.style.borderColor = LN; el.style.background = 'transparent'; }}>
              <Upload style={{ width: 20, height: 20, color: LC, margin: '0 auto 6px' }} />
              <p style={{ fontSize: 13, color: LC, margin: 0 }}>اضغط لرفع الملفات — صور، PDF، مستندات</p>
            </div>
          )}

          {/* Sub-folders */}
          {subFolders.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 10, marginBottom: 16 }}>
              {subFolders.map(folder => {
                const fCount = files.filter(f => f.folderId === folder.id).length;
                const subCount = folders.filter(f => f.parentId === folder.id).length;
                return (
                  <div key={folder.id}
                    style={{ ...CARD, padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', transition: 'border-color 0.15s', position: 'relative' }}
                    onClick={() => setCurrentId(folder.id)}
                    onMouseEnter={e => { (e.currentTarget as HTMLDivElement).style.borderColor = TC; }}
                    onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.borderColor = LN; }}>
                    <div style={{ width: 40, height: 40, borderRadius: 10, background: '#f0f0f0', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20, flexShrink: 0, border: `1px solid ${LN}` }}>
                      {folder.icon || '📁'}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{ fontSize: 13, fontWeight: 700, color: TC, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', margin: '0 0 2px' }}>{folder.name}</p>
                      <p style={{ fontSize: 11, color: LC, margin: 0 }}>{fCount} ملف{subCount > 0 ? ` • ${subCount} مجلد` : ''}</p>
                    </div>
                    <div style={{ display: 'flex', gap: 4 }}>
                      {/* Quick upload */}
                      <button onClick={ev => { ev.stopPropagation(); navigateAndUpload(folder.id); }}
                        title="رفع ملفات"
                        style={{ padding: '5px 8px', borderRadius: 7, background: '#fff', border: `1px solid ${LN}`, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: LC }}>
                        <Upload style={{ width: 11, height: 11 }} /> رفع
                      </button>
                      {/* Rename */}
                      <button onClick={ev => { ev.stopPropagation(); handleRenameFolder(folder.id); }}
                        title="تعديل الاسم"
                        style={{ padding: '5px 7px', borderRadius: 7, background: '#fff', border: `1px solid ${LN}`, cursor: 'pointer', display: 'flex', alignItems: 'center' }}>
                        <Pencil style={{ width: 11, height: 11, color: TC }} />
                      </button>
                      {/* Delete — متاح على كل المجلدات بما فيها الرئيسية مع تأكيد قوي */}
                      <button onClick={ev => { ev.stopPropagation(); handleDeleteFolder(folder.id); }}
                        title="حذف المجلد"
                        style={{ padding: '5px 7px', borderRadius: 7, background: '#fff', border: `1px solid ${LN}`, cursor: 'pointer', display: 'flex', alignItems: 'center' }}>
                        <Trash2 style={{ width: 11, height: 11, color: TC }} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Files in current folder */}
          {currentFiles.length > 0 && (
            <div>
              <p style={{ fontSize: 12, color: LC, fontWeight: 600, marginBottom: 8 }}>الملفات ({currentFiles.length})</p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {currentFiles.map(f => <FileRow key={f.id} file={f} onPreview={() => openPreview(f)} onDelete={() => handleDelete(f.id)} onDownload={() => downloadFile(f)} />)}
              </div>
            </div>
          )}

          {/* Empty state */}
          {subFolders.length === 0 && currentFiles.length === 0 && (
            <div style={{ ...CARD, padding: 50, textAlign: 'center' }}>
              {currentId === null ? (
                <>
                  <Folder style={{ width: 44, height: 44, color: '#e8e8ec', margin: '0 auto 12px' }} />
                  <p style={{ fontSize: 15, fontWeight: 600, color: TC, marginBottom: 6 }}>مركز المستندات</p>
                  <p style={{ fontSize: 13, color: LC }}>اختر مجلداً لبدء رفع الملفات</p>
                </>
              ) : (
                <>
                  <Upload style={{ width: 40, height: 40, color: '#e8e8ec', margin: '0 auto 10px' }} />
                  <p style={{ fontSize: 14, color: LC, marginBottom: 8 }}>المجلد فارغ</p>
                  <button onClick={() => uploadRef.current?.click()} className="aq-pri" style={{ padding: '8px 20px', borderRadius: 10, background: '#ececec', color: '#1f1f1f', fontSize: 13, fontWeight: 600, border: 'none', cursor: 'pointer' }}>
                    رفع الملفات
                  </button>
                </>
              )}
            </div>
          )}
        </>
      )}

      {/* Back button for sub-folders */}
      {currentId !== null && !search && (
        <button onClick={() => setCurrentId(currentFolder?.parentId || null)}
          style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 20, padding: '7px 14px', borderRadius: 10, border: `1px solid ${LN}`, background: '#fff', cursor: 'pointer', fontSize: 13, color: LC }}>
          <ArrowRight style={{ width: 13, height: 13 }} /> رجوع
        </button>
      )}

      {/* New folder modal */}
      {showNewFolder && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ background: '#fff', borderRadius: 20, padding: 28, width: '100%', maxWidth: 380 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
              <h2 style={{ fontSize: 17, fontWeight: 700, color: TC, margin: 0 }}>مجلد جديد</h2>
              <button onClick={() => setShowNewFolder(false)} style={{ padding: 6, borderRadius: 8, border: 'none', background: '#f0f0f0', cursor: 'pointer' }}><X style={{ width: 15, height: 15 }} /></button>
            </div>
            <form onSubmit={handleCreateFolder} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <input value={newFolderName} onChange={e => setNewFolderName(e.target.value)} placeholder="اسم المجلد" autoFocus
                style={{ width: '100%', padding: '10px 14px', borderRadius: 10, border: `1.5px solid ${LN}`, fontSize: 14, color: TC, outline: 'none', background: '#fff', boxSizing: 'border-box' }} />
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="submit" className="aq-pri" style={{ flex: 1, padding: '11px', borderRadius: 12, background: '#ececec', color: '#1f1f1f', fontSize: 14, fontWeight: 700, border: 'none', cursor: 'pointer' }}>إنشاء</button>
                <button type="button" onClick={() => setShowNewFolder(false)} style={{ flex: 1, padding: '11px', borderRadius: 12, background: '#f0f0f0', color: TC, fontSize: 14, fontWeight: 600, border: `1px solid ${LN}`, cursor: 'pointer' }}>إلغاء</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Contract review modal — يظهر بعد رفع العقود لمجلدي العقود */}
      {reviewQueue.length > 0 && (
        <ContractReviewModal
          item={reviewQueue[0]}
          remaining={reviewQueue.length}
          busy={reviewBusy}
          saving={savingReview}
          onSave={(fields) => handleSaveReviewed(reviewQueue[0].fileId, fields)}
          onSkip={() => handleSkipReviewed(reviewQueue[0].fileId)}
        />
      )}

      {/* File preview modal */}
      {preview && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.85)', zIndex: 60, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }} onClick={closePreview}>
          <div style={{ background: '#fff', borderRadius: 20, padding: 20, maxWidth: 800, width: '100%', maxHeight: '90vh', overflow: 'auto' }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <p style={{ fontSize: 14, fontWeight: 700, color: TC }}>{preview.name}</p>
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={() => downloadFile(preview)} style={{ padding: '6px 12px', borderRadius: 8, background: '#f0f0f0', border: `1px solid ${LN}`, cursor: 'pointer', fontSize: 12, display: 'flex', alignItems: 'center', gap: 4, color: TC }}>
                  <Download style={{ width: 12, height: 12 }} /> تحميل
                </button>
                <button onClick={closePreview} style={{ padding: 6, borderRadius: 8, border: 'none', background: '#f0f0f0', cursor: 'pointer' }}><X style={{ width: 16, height: 16 }} /></button>
              </div>
            </div>
            {!previewData ? (
              <div style={{ padding: 60, textAlign: 'center', color: LC }}>
                <p style={{ fontSize: 14 }}>جاري التحميل…</p>
              </div>
            ) : preview.type.startsWith('image/') ? (
              <img src={previewData} alt={preview.name} style={{ width: '100%', borderRadius: 10, objectFit: 'contain', maxHeight: '70vh' }} />
            ) : preview.type === 'application/pdf' ? (
              <iframe src={previewData} style={{ width: '100%', height: '70vh', border: 'none', borderRadius: 10 }} />
            ) : (
              <div style={{ padding: 40, textAlign: 'center', color: LC }}>
                <File style={{ width: 40, height: 40, margin: '0 auto 10px' }} />
                <p>لا يمكن معاينة هذا الملف</p>
                <button onClick={() => downloadFile(preview)} className="aq-pri" style={{ marginTop: 10, padding: '8px 20px', borderRadius: 10, background: '#ececec', color: '#1f1f1f', fontSize: 13, border: 'none', cursor: 'pointer' }}>تحميل الملف</button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function FileThumb({ file }: { file: DocFile }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!file.type.startsWith('image/')) return;
    getFileData(file.id).then(d => d && setSrc(d));
  }, [file.id, file.type]);
  if (file.type.startsWith('image/') && src) {
    return <img src={src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 7 }} />;
  }
  return <>{fileIcon(file.type)}</>;
}

const FILE_LN = '#d8d8d8';
const FILE_LC = '#6a6a6a';
const FILE_TC = '#000';

function FileRow({ file, onPreview, onDelete, onDownload, folderName }: {
  file: DocFile; onPreview: () => void; onDelete: () => void; onDownload: () => void; folderName?: string;
}) {
  return (
    <div style={{ background: '#fff', border: `1px solid ${FILE_LN}`, borderRadius: 12, padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 12 }}>
      <div style={{ width: 36, height: 36, borderRadius: 8, background: '#f0f0f0', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, border: `1px solid ${FILE_LN}` }}>
        <FileThumb file={file} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ fontSize: 13, fontWeight: 600, color: FILE_TC, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', margin: '0 0 2px' }}>{file.name}</p>
        <p style={{ fontSize: 11, color: FILE_LC, margin: 0 }}>
          {formatSize(file.size)} • {new Date(file.uploadedAt).toLocaleDateString('ar-SA-u-nu-latn-ca-gregory', { year: 'numeric', month: 'short', day: 'numeric' })}
          {folderName && ` • ${folderName}`}
        </p>
      </div>
      <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
        <button onClick={onPreview} title="معاينة" style={{ padding: 7, borderRadius: 8, background: '#fff', border: `1px solid ${FILE_LN}`, cursor: 'pointer', display: 'flex', alignItems: 'center' }}>
          <Eye style={{ width: 13, height: 13, color: FILE_LC }} />
        </button>
        <button onClick={onDownload} title="تحميل" style={{ padding: 7, borderRadius: 8, background: '#fff', border: `1px solid ${FILE_LN}`, cursor: 'pointer', display: 'flex', alignItems: 'center' }}>
          <Download style={{ width: 13, height: 13, color: FILE_LC }} />
        </button>
        <button onClick={onDelete} title="حذف" style={{ padding: 7, borderRadius: 8, background: '#fff', border: `1px solid ${FILE_LN}`, cursor: 'pointer', display: 'flex', alignItems: 'center' }}>
          <Trash2 style={{ width: 13, height: 13, color: FILE_TC }} />
        </button>
      </div>
    </div>
  );
}

function fileIcon(type: string) {
  if (type.startsWith('image/')) return <FileImage style={{ width: 16, height: 16, color: '#6a6a6a' }} />;
  if (type === 'application/pdf') return <FileText style={{ width: 16, height: 16, color: '#9a9a9a' }} />;
  return <File style={{ width: 16, height: 16, color: '#6a6a6a' }} />;
}

// ── Contract Review Modal ─────────────────────────────────────────────────
// يعرض بيانات عقد مستخرجة بالذكاء الاصطناعي، يسمح بتعديلها قبل الحفظ.
// عند الضغط على "حفظ" يُنشَأ سجل Tenant (للشقق) أو RoomContract (للغرف)
// ويختفي العنصر من الطابور. زر "تخطي" يُبقي الملف في المجلد دون إنشاء سجل.
function ContractReviewModal({ item, remaining, busy, saving, onSave, onSkip }: {
  item: {
    fileName: string;
    fileId: string;
    folderKind: 'apt' | 'hotel';
    extracted: ContractFields;
  };
  remaining: number;
  busy: boolean;
  saving: boolean;
  onSave: (fields: ContractFields) => void;
  onSkip: () => void;
}) {
  const locked = busy || saving;
  const [fields, setFields] = useState<ContractFields>(item.extracted);
  // أعِد تهيئة الحقول كلما تغيّر العنصر الحالي (انتقال للملف التالي في الطابور).
  useEffect(() => { setFields(item.extracted); }, [item.fileId]);

  const set = <K extends keyof ContractFields>(k: K, v: ContractFields[K]) =>
    setFields(prev => ({ ...prev, [k]: v }));

  const label = item.folderKind === 'apt' ? 'عقد شقة' : 'عقد غرفة فندقية';
  const inputStyle: React.CSSProperties = {
    width: '100%', padding: '9px 12px', borderRadius: 9,
    border: `1.5px solid ${LN}`, fontSize: 13.5, color: TC, background: '#fff',
    outline: 'none', boxSizing: 'border-box', fontFamily: 'inherit',
  };
  const labelStyle: React.CSSProperties = {
    display: 'block', fontSize: 11.5, color: LC, marginBottom: 4, fontWeight: 600,
  };

  return (
    <div dir="rtl" style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 70,
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
    }}>
      <div style={{
        background: '#fff', borderRadius: 18, padding: 22, width: '100%', maxWidth: 540,
        maxHeight: '92vh', overflow: 'auto',
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 14, gap: 10 }}>
          <div style={{ minWidth: 0 }}>
            <h2 style={{ fontSize: 16, fontWeight: 800, color: TC, margin: '0 0 4px' }}>
              مراجعة {label}
            </h2>
            <p style={{ fontSize: 11.5, color: LC, margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {item.fileName}{remaining > 1 ? ` • متبقّي ${remaining}` : ''}
            </p>
          </div>
          <button onClick={onSkip} disabled={locked}
            style={{ padding: 7, borderRadius: 8, border: 'none', background: '#f0f0f0', cursor: locked ? 'wait' : 'pointer', flexShrink: 0 }}>
            <X style={{ width: 14, height: 14 }} />
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <div style={{ gridColumn: 'span 2' }}>
            <label style={labelStyle}>اسم المستأجر</label>
            <input style={inputStyle} value={fields.name}
              onChange={e => set('name', e.target.value)} />
          </div>
          <div>
            <label style={labelStyle}>{item.folderKind === 'hotel' ? 'رقم الغرفة' : 'رقم الوحدة'}</label>
            <input style={inputStyle} value={fields.unitNumber}
              onChange={e => set('unitNumber', e.target.value)} />
          </div>
          <div>
            <label style={labelStyle}>رقم العقد</label>
            <input style={inputStyle} value={fields.contractNumber}
              onChange={e => set('contractNumber', e.target.value)} />
          </div>
          <div>
            <label style={labelStyle}>تاريخ البداية</label>
            <input type="date" style={inputStyle} value={fields.contractStart}
              onChange={e => set('contractStart', e.target.value)} />
          </div>
          <div>
            <label style={labelStyle}>تاريخ الانتهاء</label>
            <input type="date" style={inputStyle} value={fields.contractEnd}
              onChange={e => set('contractEnd', e.target.value)} />
          </div>
          <div>
            <label style={labelStyle}>القيمة السنوية (ر.س)</label>
            <input type="number" style={inputStyle} value={fields.annualRent || ''}
              onChange={e => set('annualRent', Number(e.target.value) || 0)} />
          </div>
          <div>
            <label style={labelStyle}>نظام الدفع</label>
            <select style={inputStyle} value={fields.paymentSystem}
              onChange={e => set('paymentSystem', e.target.value as ContractFields['paymentSystem'])}>
              <option value="">—</option>
              <option value="شهري">شهري</option>
              <option value="ربع سنوي">ربع سنوي</option>
              <option value="نصف سنوي">نصف سنوي</option>
              <option value="سنوي">سنوي</option>
            </select>
          </div>
          <div>
            <label style={labelStyle}>الجوال</label>
            <input style={inputStyle} value={fields.phone}
              onChange={e => set('phone', e.target.value)} />
          </div>
          <div>
            <label style={labelStyle}>رقم الهوية</label>
            <input style={inputStyle} value={fields.nationalId}
              onChange={e => set('nationalId', e.target.value)} />
          </div>
          <div style={{ gridColumn: 'span 2' }}>
            <label style={labelStyle}>تواريخ الدفعات (نص حر)</label>
            <input style={inputStyle} value={fields.paymentDates}
              onChange={e => set('paymentDates', e.target.value)} />
          </div>
        </div>

        <div style={{
          marginTop: 14, padding: '8px 11px', borderRadius: 9,
          background: '#fafafa', border: `1px solid ${LN}`,
          fontSize: 11.5, color: LC, lineHeight: 1.6,
        }}>
          راجِع الحقول المستخرجة وعدّل ما يلزم. عند الحفظ سيظهر هذا العقد تلقائياً في صفحة الإيرادات.
        </div>

        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          <button onClick={() => onSave(fields)} disabled={locked}
            style={{
              flex: 1, padding: '11px', borderRadius: 11, border: 'none',
              background: '#1f1f1f', color: '#fff', fontWeight: 700, fontSize: 13.5,
              cursor: locked ? 'wait' : 'pointer',
            }}>
            حفظ في الإيرادات
          </button>
          <button onClick={onSkip} disabled={locked}
            style={{
              flex: 1, padding: '11px', borderRadius: 11, border: `1px solid ${LN}`,
              background: '#fff', color: TC, fontWeight: 600, fontSize: 13.5,
              cursor: locked ? 'wait' : 'pointer',
            }}>
            تخطي (احتفظ بالملف فقط)
          </button>
        </div>
      </div>
    </div>
  );
}
