import { useState, useMemo, useEffect, useRef } from 'react';
import { getPayments, getTenants } from '@/lib/storage';
import {
  TrendingUp, DollarSign, Calendar, Users,
  DoorOpen, Upload, FileText, Eye, Trash2, CheckCircle2,
} from 'lucide-react';
import {
  STUDENT_ROOMS, getRoomContracts, addRoomContract, deleteRoomContract,
  formatSize, type RoomContract,
} from '@/lib/roomContracts';
import { getFileData } from '@/lib/fileDb';
import { toast } from 'sonner';

export default function Revenues() {
  const payments = getPayments();
  const tenants  = getTenants();
  const tenantMap = Object.fromEntries(tenants.map(t => [t.id, t]));

  const [yearFilter, setYearFilter] = useState<string>('all');

  const years = useMemo(() => {
    const set = new Set(payments.map(p => p.paidAt?.slice(0, 4)).filter(Boolean));
    return Array.from(set).sort().reverse();
  }, [payments]);

  const filtered = yearFilter === 'all' ? payments : payments.filter(p => p.paidAt?.startsWith(yearFilter));

  const totalRevenue = filtered.reduce((s, p) => s + (p.amount || 0), 0);

  const byTenant: Record<string, number> = {};
  filtered.forEach(p => {
    byTenant[p.tenantId] = (byTenant[p.tenantId] || 0) + p.amount;
  });

  const byMonth: Record<string, number> = {};
  filtered.forEach(p => {
    const m = p.paidAt?.slice(0, 7);
    if (m) byMonth[m] = (byMonth[m] || 0) + p.amount;
  });
  const monthEntries = Object.entries(byMonth).sort((a, b) => b[0].localeCompare(a[0]));

  const tenantRevenue = Object.entries(byTenant)
    .map(([id, total]) => ({ tenant: tenantMap[id], total }))
    .filter(x => x.tenant)
    .sort((a, b) => b.total - a.total);

  const pct = (v: number) => totalRevenue > 0 ? Math.round((v / totalRevenue) * 100) : 0;

  // ── Student-room contracts (apartment 301 split into 5 rooms) ──────────
  const [roomContracts, setRoomContracts] = useState<RoomContract[]>([]);
  const [uploadingRoom, setUploadingRoom] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingRoomRef = useRef<{ roomNumber: string; parentUnit: string } | null>(null);

  function refreshContracts() {
    setRoomContracts(getRoomContracts());
  }
  useEffect(() => { refreshContracts(); }, []);

  function triggerUpload(roomNumber: string, parentUnit: string) {
    pendingRoomRef.current = { roomNumber, parentUnit };
    fileInputRef.current?.click();
  }

  async function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    const target = pendingRoomRef.current;
    // Always reset the input so picking the same file again still fires onChange.
    e.target.value = '';
    pendingRoomRef.current = null;
    if (!file || !target) return;

    setUploadingRoom(target.roomNumber);
    try {
      await addRoomContract(file, {
        roomNumber: target.roomNumber,
        parentUnit: target.parentUnit,
      });
      toast.success(`تم رفع عقد غرفة ${target.roomNumber}`);
      refreshContracts();
    } catch (err: any) {
      toast.error(`فشل رفع الملف: ${err?.message || 'خطأ غير معروف'}`);
    } finally {
      setUploadingRoom(null);
    }
  }

  async function handleView(contract: RoomContract) {
    try {
      const dataUrl = await getFileData(contract.id);
      if (!dataUrl) { toast.error('الملف غير موجود'); return; }
      // Open the data URL in a new tab. Browsers will render PDFs/images
      // inline and prompt to download other types.
      const w = window.open();
      if (!w) { toast.error('تم حظر النافذة المنبثقة'); return; }
      w.document.write(
        `<title>${contract.fileName}</title>` +
        `<body style="margin:0;background:#222;display:flex;align-items:center;justify-content:center;min-height:100vh">` +
        (contract.mime.startsWith('image/')
          ? `<img src="${dataUrl}" style="max-width:100%;max-height:100vh"/>`
          : `<iframe src="${dataUrl}" style="border:0;width:100vw;height:100vh"></iframe>`) +
        `</body>`,
      );
    } catch (err: any) {
      toast.error(`تعذّر فتح الملف: ${err?.message || 'خطأ'}`);
    }
  }

  async function handleDelete(contract: RoomContract) {
    if (!confirm(`حذف عقد غرفة ${contract.roomNumber}؟`)) return;
    await deleteRoomContract(contract.id);
    toast.success('تم حذف العقد');
    refreshContracts();
  }

  return (
    <div dir="rtl" style={{ padding: '28px 24px', fontFamily: "'Cairo','Plus Jakarta Sans',sans-serif" }}>

      {/* Header */}
      <div style={{ marginBottom: 28 }}>
        <h1 style={{ fontSize: 22, fontWeight: 800, color: '#000', margin: 0, fontFamily: "'Cairo',sans-serif" }}>إيرادات أحمد</h1>
        <p style={{ fontSize: 13, color: '#6a6a6a', margin: '4px 0 0', fontFamily: "'Cairo',sans-serif" }}>ملخص الإيرادات العقارية — عمارة السامر</p>
      </div>

      {/* Year filter */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 24, flexWrap: 'wrap' }}>
        {(['all', ...years] as string[]).map(y => (
          <button key={y} onClick={() => setYearFilter(y)} style={{
            padding: '6px 16px', borderRadius: 8, border: `1px solid ${yearFilter === y ? '#bdbdbd' : '#d8d8d8'}`,
            background: yearFilter === y ? '#ececec' : '#fff',
            color: yearFilter === y ? '#1f1f1f' : '#6a6a6a',
            fontSize: 12, cursor: 'pointer', fontFamily: "'Cairo',sans-serif",
            fontWeight: yearFilter === y ? 700 : 400,
          }}>
            {y === 'all' ? 'كل السنوات' : y}
          </button>
        ))}
      </div>

      {/* KPI cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 14, marginBottom: 28 }}>
        {[
          { label: 'إجمالي الإيرادات', value: `${totalRevenue.toLocaleString('en-US')} ر.س`, icon: DollarSign },
          { label: 'عدد الدفعات', value: filtered.length, icon: Calendar },
          { label: 'مستأجرون دافعون', value: Object.keys(byTenant).length, icon: Users },
          { label: 'متوسط الدفعة', value: filtered.length ? `${Math.round(totalRevenue / filtered.length).toLocaleString('en-US')} ر.س` : '—', icon: TrendingUp },
        ].map((card, i) => (
          <div key={i} style={{ background: '#fafafa', border: '1px solid #ebebeb', borderRadius: 12, padding: '16px 18px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <card.icon style={{ width: 16, height: 16, color: '#6a6a6a' }} />
              <span style={{ fontSize: 11, color: '#6a6a6a', fontFamily: "'Cairo',sans-serif" }}>{card.label}</span>
            </div>
            <p style={{ fontSize: 20, fontWeight: 800, color: '#000', margin: 0, fontFamily: "'Nunito','Cairo',sans-serif" }}>{card.value}</p>
          </div>
        ))}
      </div>

      {/* ── Student rooms — apartment 301 split into 5 rooms ─────────────── */}
      <div style={{ border: '1px solid #ebebeb', borderRadius: 14, overflow: 'hidden', marginBottom: 28 }}>
        <div style={{ padding: '14px 18px', borderBottom: '1px solid #ebebeb', background: '#fafafa', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <div>
            <p style={{ margin: 0, fontSize: 13, fontWeight: 700, color: '#000', fontFamily: "'Cairo',sans-serif" }}>غرف الطالبات — شقة 301</p>
            <p style={{ margin: '3px 0 0', fontSize: 11, color: '#6a6a6a', fontFamily: "'Cairo',sans-serif" }}>الشقة مقسّمة إلى 5 غرف. ارفع عقد كل غرفة بشكل منفصل.</p>
          </div>
          <span style={{ fontSize: 11, color: '#6a6a6a', background: '#fff', border: '1px solid #ebebeb', borderRadius: 999, padding: '4px 10px', fontFamily: "'Cairo',sans-serif" }}>
            {roomContracts.filter(c => STUDENT_ROOMS.some(r => r.roomNumber === c.roomNumber)).length} / {STUDENT_ROOMS.length} عقود مرفوعة
          </span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 12, padding: 16 }}>
          {STUDENT_ROOMS.map((room) => {
            const contract = roomContracts.find(c => c.roomNumber === room.roomNumber);
            const uploaded = !!contract;
            const isUploading = uploadingRoom === room.roomNumber;
            return (
              <div key={room.roomNumber} style={{
                background: '#fff',
                border: `1px solid ${uploaded ? '#d6e9d6' : '#ebebeb'}`,
                borderRadius: 12,
                padding: '14px 14px 12px',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}>
                {/* Top row: icon + label + status */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div style={{
                      width: 36, height: 36, borderRadius: 10,
                      background: uploaded ? '#eaf6ea' : '#f3f3f3',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>
                      <DoorOpen style={{ width: 18, height: 18, color: uploaded ? '#3f8a3f' : '#6a6a6a' }} />
                    </div>
                    <div>
                      <p style={{ margin: 0, fontSize: 13, fontWeight: 700, color: '#000', fontFamily: "'Cairo',sans-serif" }}>{room.label}</p>
                      <p style={{ margin: '2px 0 0', fontSize: 10, color: '#9a9a9a', fontFamily: "'Cairo',sans-serif" }}>طالبات · شقة {room.parentUnit}</p>
                    </div>
                  </div>
                  {uploaded && (
                    <CheckCircle2 style={{ width: 16, height: 16, color: '#3f8a3f', flexShrink: 0 }} />
                  )}
                </div>

                {/* Contract info or empty hint */}
                {uploaded ? (
                  <div style={{ background: '#fafafa', border: '1px solid #ebebeb', borderRadius: 8, padding: '8px 10px', display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    <FileText style={{ width: 14, height: 14, color: '#6a6a6a', flexShrink: 0 }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p title={contract!.fileName} style={{ margin: 0, fontSize: 11, color: '#1f1f1f', fontWeight: 600, fontFamily: "'Cairo',sans-serif", overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {contract!.fileName}
                      </p>
                      <p style={{ margin: '1px 0 0', fontSize: 10, color: '#9a9a9a', fontFamily: "'Cairo',sans-serif" }}>
                        {formatSize(contract!.size)} · {contract!.uploadedAt.slice(0, 10)}
                      </p>
                    </div>
                  </div>
                ) : (
                  <p style={{ margin: 0, fontSize: 11, color: '#9a9a9a', fontFamily: "'Cairo',sans-serif", padding: '4px 2px' }}>
                    لم يُرفع عقد بعد
                  </p>
                )}

                {/* Action buttons */}
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    onClick={() => triggerUpload(room.roomNumber, room.parentUnit)}
                    disabled={isUploading}
                    style={{
                      flex: 1,
                      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                      padding: '8px 10px', borderRadius: 8,
                      border: '1px solid #d8d8d8', background: '#fff',
                      color: '#1f1f1f', fontSize: 11, fontWeight: 600,
                      cursor: isUploading ? 'wait' : 'pointer',
                      fontFamily: "'Cairo',sans-serif",
                      opacity: isUploading ? 0.6 : 1,
                    }}
                  >
                    <Upload style={{ width: 12, height: 12 }} />
                    {isUploading ? 'جاري الرفع…' : (uploaded ? 'استبدال' : 'رفع العقد')}
                  </button>
                  {uploaded && (
                    <>
                      <button
                        onClick={() => handleView(contract!)}
                        title="عرض العقد"
                        style={{ padding: '8px 9px', borderRadius: 8, border: '1px solid #d8d8d8', background: '#fff', cursor: 'pointer', display: 'flex' }}
                      >
                        <Eye style={{ width: 12, height: 12, color: '#6a6a6a' }} />
                      </button>
                      <button
                        onClick={() => handleDelete(contract!)}
                        title="حذف العقد"
                        style={{ padding: '8px 9px', borderRadius: 8, border: '1px solid #d8d8d8', background: '#fff', cursor: 'pointer', display: 'flex' }}
                      >
                        <Trash2 style={{ width: 12, height: 12, color: '#9a9a9a' }} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Hidden file input — shared across all rooms; the pending room is
            tracked in pendingRoomRef so we don't need 5 separate inputs. */}
        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf,image/*"
          style={{ display: 'none' }}
          onChange={handleFileSelected}
        />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>

        {/* By tenant */}
        <div style={{ border: '1px solid #ebebeb', borderRadius: 14, overflow: 'hidden' }}>
          <div style={{ padding: '14px 18px', borderBottom: '1px solid #ebebeb', background: '#fafafa' }}>
            <p style={{ margin: 0, fontSize: 13, fontWeight: 700, color: '#000', fontFamily: "'Cairo',sans-serif" }}>إيرادات بحسب المستأجر</p>
          </div>
          {tenantRevenue.length === 0 ? (
            <p style={{ padding: 24, textAlign: 'center', color: '#9a9a9a', fontSize: 13, fontFamily: "'Cairo',sans-serif" }}>لا توجد بيانات</p>
          ) : tenantRevenue.map(({ tenant, total }, i) => (
            <div key={i} style={{ padding: '12px 18px', borderBottom: '1px solid #f4f4f4', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: '#000', fontFamily: "'Cairo',sans-serif" }}>{tenant.name}</p>
                  <p style={{ margin: 0, fontSize: 11, color: '#6a6a6a', fontFamily: "'Cairo',sans-serif" }}>شقة {tenant.unitNumber}</p>
                </div>
                <div style={{ textAlign: 'left' }}>
                  <p style={{ margin: 0, fontSize: 14, fontWeight: 700, color: '#000', fontFamily: "'Nunito',sans-serif" }}>{total.toLocaleString('en-US')}</p>
                  <p style={{ margin: 0, fontSize: 10, color: '#6a6a6a' }}>ر.س · {pct(total)}%</p>
                </div>
              </div>
              <div style={{ height: 4, borderRadius: 4, background: '#f0f0f0', overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${pct(total)}%`, background: '#9a9a9a', borderRadius: 4 }} />
              </div>
            </div>
          ))}
        </div>

        {/* By month */}
        <div style={{ border: '1px solid #ebebeb', borderRadius: 14, overflow: 'hidden' }}>
          <div style={{ padding: '14px 18px', borderBottom: '1px solid #ebebeb', background: '#fafafa' }}>
            <p style={{ margin: 0, fontSize: 13, fontWeight: 700, color: '#000', fontFamily: "'Cairo',sans-serif" }}>إيرادات شهرية</p>
          </div>
          {monthEntries.length === 0 ? (
            <p style={{ padding: 24, textAlign: 'center', color: '#9a9a9a', fontSize: 13, fontFamily: "'Cairo',sans-serif" }}>لا توجد بيانات</p>
          ) : (
            <div style={{ maxHeight: 380, overflowY: 'auto' }}>
              {monthEntries.map(([month, total], i) => (
                <div key={i} style={{ padding: '11px 18px', borderBottom: '1px solid #f4f4f4', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 12, color: '#6a6a6a', fontFamily: "'Cairo',sans-serif" }}>{month}</span>
                  <span style={{ fontSize: 13, fontWeight: 700, color: '#000', fontFamily: "'Nunito',sans-serif" }}>{total.toLocaleString('en-US')} ر.س</span>
                </div>
              ))}
            </div>
          )}
        </div>

      </div>
    </div>
  );
}
