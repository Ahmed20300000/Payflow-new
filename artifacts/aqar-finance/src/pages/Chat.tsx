import { useState, useEffect, useRef } from 'react';
import {
  getConversations, getOrCreateConversation, getMessages, sendMessage,
  deleteConversation, markConversationRead, getTenants, getProperties,
  type Conversation, type Message, type Tenant,
} from '@/lib/storage';
import { MessageSquare, Send, Trash2, Plus, X, Phone, ChevronRight } from 'lucide-react';

// تحويل أي صيغة رقم سعودي إلى E.164 بدون "+" (مناسب لـwa.me).
// أمثلة:  0501234567 → 966501234567 ، +966501234567 → 966501234567 ،
//         00966501234567 → 966501234567 ، 501234567 → 966501234567
function normalizeSaPhone(raw: string | undefined): string {
  if (!raw) return '';
  // أرقام عربية-هندية إلى ASCII
  const ascii = raw.replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
                   .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
  const digits = ascii.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00966')) return digits.slice(2);
  if (digits.startsWith('966'))   return digits;
  if (digits.startsWith('05'))    return '966' + digits.slice(1);   // 05x → 9665x
  if (digits.startsWith('5') && digits.length === 9) return '966' + digits;
  return digits; // غير سعودي — نتركه كما هو
}

const TC = '#2a2a2e';
const LC = '#8a8a90';

// Soft pastel palette — same family as VAT report cards.
const PASTELS = [
  { bg: '#ede9fe', fg: '#6d28d9' }, // lavender
  { bg: '#fce7f3', fg: '#be185d' }, // pink
  { bg: '#ffedd5', fg: '#c2410c' }, // peach
  { bg: '#fef3c7', fg: '#a16207' }, // yellow
  { bg: '#ddd6fe', fg: '#5b21b6' }, // violet
  { bg: '#cffafe', fg: '#0e7490' }, // sky
];
function tintForName(name: string | undefined): { bg: string; fg: string } {
  if (!name) return PASTELS[0];
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) | 0;
  return PASTELS[Math.abs(h) % PASTELS.length];
}

function timeAgo(iso: string) {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'الآن';
  if (m < 60) return `${m} د`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} س`;
  return `${Math.floor(h / 24)} ي`;
}

function formatTime(iso: string) {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString('ar-SA-u-nu-latn-ca-gregory', { hour: '2-digit', minute: '2-digit' });
}

// Quick message templates for landlord ↔ tenant
const TEMPLATES = [
  'السلام عليكم، نودّ تذكيركم بموعد سداد الإيجار',
  'تم استلام دفعة الإيجار، شكراً لكم',
  'يرجى التواصل معنا لتجديد عقد الإيجار',
  'سيتم إجراء أعمال صيانة في المبنى غداً',
  'هل تحتاج إلى أي مساعدة أو خدمة؟',
];

export default function Chat() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [allTenants, setAllTenants] = useState<Tenant[]>([]);
  const [selectedConv, setSelectedConv] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState('');
  const [showNewConv, setShowNewConv] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [mobileShowChat, setMobileShowChat] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    refreshConvs();
    setAllTenants(getTenants());
  }, []);

  useEffect(() => {
    if (selectedConv) {
      const msgs = getMessages(selectedConv.id);
      setMessages(msgs);
      markConversationRead(selectedConv.id);
      refreshConvs();
    }
  }, [selectedConv]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  function refreshConvs() {
    setConversations(getConversations().sort((a, b) => b.lastAt.localeCompare(a.lastAt)));
  }

  function handleSend() {
    if (!text.trim() || !selectedConv) return;
    const body = text.trim();
    const t = allTenants.find(x => x.id === selectedConv.tenantId);
    const phone = normalizeSaPhone(t?.phone);
    if (!phone) {
      alert('لا يوجد رقم جوال صالح لهذا المستأجر. أضف رقم الجوال من صفحة المستأجرين أولاً ليتسنى إرسال الرسالة عبر واتساب.');
      return;
    }
    // نحفظ الرسالة في سجل المحادثة المحلي ثم نفتح واتساب لتسليمها فعلياً.
    sendMessage(selectedConv.id, body, 'me');
    setText('');
    setShowTemplates(false);
    setMessages(getMessages(selectedConv.id));
    refreshConvs();
    // wa.me يقبل النص داخل ?text= بصيغة URL-encoded
    const url = `https://wa.me/${phone}?text=${encodeURIComponent(body)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); }
  }

  function handleDeleteConv(convId: string) {
    if (!confirm('حذف هذه المحادثة وجميع رسائلها؟')) return;
    deleteConversation(convId);
    if (selectedConv?.id === convId) { setSelectedConv(null); setMessages([]); setMobileShowChat(false); }
    refreshConvs();
  }

  function openConv(conv: Conversation) {
    setSelectedConv(conv);
    setMobileShowChat(true);
  }

  const tenant = (conv: Conversation) => allTenants.find(t => t.id === conv.tenantId);

  // Tenants without conversations
  const existingTenantIds = conversations.map(c => c.tenantId);
  const availableTenants = allTenants.filter(t => !existingTenantIds.includes(t.id));

  function startNewConv(t: Tenant) {
    const conv = getOrCreateConversation(t.id, t.propertyId);
    refreshConvs();
    setSelectedConv(conv);
    setMobileShowChat(true);
    setShowNewConv(false);
  }

  return (
    <div dir="rtl" style={{ color: TC, height: 'calc(100vh - 170px)', minHeight: 500, display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <h1 style={{ fontSize: 22, fontWeight: 800 }}>الرسائل</h1>
        <button onClick={() => setShowNewConv(true)} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 16px', borderRadius: 10, background: '#ececec', color: '#1f1f1f', fontSize: 13, fontWeight: 600, border: 'none', cursor: 'pointer' }}>
          <Plus style={{ width: 14, height: 14 }} /> محادثة جديدة
        </button>
      </div>

      <div style={{ flex: 1, display: 'flex', gap: 0, border: '1px solid #e8e8ec', borderRadius: 18, overflow: 'hidden', background: '#fff', minHeight: 0 }}>

        {/* ── Sidebar: Conversation list ───────────────────────────────── */}
        <div style={{
          width: 280, flexShrink: 0, borderLeft: '1px solid #e8e8ec', display: 'flex', flexDirection: 'column', overflow: 'hidden',
          ...(mobileShowChat ? { display: 'none' } : {}),
        }}>
          <div style={{ padding: '14px 16px', borderBottom: '1px solid #e8e8ec' }}>
            <p style={{ fontSize: 12, fontWeight: 700, color: LC }}>المحادثات ({conversations.length})</p>
          </div>
          <div style={{ flex: 1, overflowY: 'auto' }}>
            {conversations.length === 0 ? (
              <div style={{ padding: 32, textAlign: 'center' }}>
                <MessageSquare style={{ width: 36, height: 36, color: '#e8e8ec', margin: '0 auto 10px' }} />
                <p style={{ fontSize: 13, color: LC }}>لا توجد محادثات بعد</p>
                <p style={{ fontSize: 12, color: '#c0c0c8' }}>ابدأ محادثة مع أحد المستأجرين</p>
              </div>
            ) : conversations.map(conv => {
              const t = tenant(conv);
              const active = selectedConv?.id === conv.id;
              return (
                <div key={conv.id} onClick={() => openConv(conv)}
                  style={{ padding: '14px 16px', cursor: 'pointer', background: active ? '#f5f5f7' : '#fff', borderBottom: '1px solid #f5f5f7', display: 'flex', alignItems: 'center', gap: 12, transition: 'background 0.15s' }}>
                  {/* Avatar */}
                  {(() => { const tn = tintForName(t?.name); return (
                    <div style={{ width: 42, height: 42, borderRadius: 21, background: tn.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, color: tn.fg, fontSize: 15, fontWeight: 700 }}>
                      {t?.name?.[0] || '؟'}
                    </div>
                  ); })()}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 2 }}>
                      <span style={{ fontSize: 13, fontWeight: 700, color: TC }}>{t?.name || 'مستأجر محذوف'}</span>
                      <span style={{ fontSize: 10, color: LC }}>{timeAgo(conv.lastAt)}</span>
                    </div>
                    <p style={{ fontSize: 12, color: LC, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>
                      {conv.lastMessage || 'لا توجد رسائل'}
                    </p>
                  </div>
                  {conv.unread > 0 && (
                    <div style={{ width: 18, height: 18, borderRadius: 9, background: '#ececec', color: '#1f1f1f', fontSize: 10, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      {conv.unread}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* ── Main: Chat window ────────────────────────────────────────── */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, ...(!mobileShowChat && window.innerWidth < 640 ? { display: 'none' } : {}) }}>
          {!selectedConv ? (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
              <MessageSquare style={{ width: 52, height: 52, color: '#e8e8ec' }} />
              <p style={{ fontSize: 15, fontWeight: 600, color: LC }}>اختر محادثة للبدء</p>
            </div>
          ) : (
            <>
              {/* Chat header */}
              {(() => {
                const t = tenant(selectedConv)!;
                const normalizedPhone = normalizeSaPhone(t?.phone);
                return (
                  <div style={{ padding: '14px 20px', borderBottom: '1px solid #e8e8ec', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                    <button onClick={() => setMobileShowChat(false)} style={{ padding: 6, borderRadius: 8, border: 'none', background: '#f5f5f7', cursor: 'pointer', display: 'none' }} className="md:hidden block">
                      <ChevronRight style={{ width: 16, height: 16, color: '#9a9a9a' }} />
                    </button>
                    {(() => { const tn = tintForName(t?.name); return (
                      <div style={{ width: 38, height: 38, borderRadius: 19, background: tn.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', color: tn.fg, fontSize: 14, fontWeight: 700 }}>
                        {t?.name?.[0] || '؟'}
                      </div>
                    ); })()}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{ fontSize: 14, fontWeight: 700, color: TC }}>{t?.name || 'مستأجر محذوف'}</p>
                      <p style={{ fontSize: 11, color: LC }}>
                        شقة {t?.unitNumber}
                        {normalizedPhone
                          ? <> — تُسلَّم عبر واتساب إلى <span dir="ltr" style={{ unicodeBidi: 'isolate' }}>+{normalizedPhone}</span></>
                          : ' — لا يوجد رقم جوال'}
                      </p>
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      {t?.phone && (
                        <a href={`tel:${t.phone}`} style={{ padding: 8, borderRadius: 8, background: '#f0fdf4', border: '1px solid #bbf7d0', display: 'flex', alignItems: 'center' }}>
                          <Phone style={{ width: 14, height: 14, color: '#16a34a' }} />
                        </a>
                      )}
                      <button onClick={() => handleDeleteConv(selectedConv.id)} style={{ padding: 8, borderRadius: 8, background: '#fff1f2', border: '1px solid #fecdd3', cursor: 'pointer' }}>
                        <Trash2 style={{ width: 14, height: 14, color: '#dc2626' }} />
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Messages area */}
              <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 10, background: '#fafafa' }}>
                {messages.length === 0 && (
                  <div style={{ textAlign: 'center', padding: '40px 0' }}>
                    <p style={{ fontSize: 13, color: LC }}>ابدأ المحادثة بكتابة رسالة</p>
                  </div>
                )}
                {messages.map(msg => (
                  <div key={msg.id} style={{ display: 'flex', justifyContent: msg.sender === 'me' ? 'flex-start' : 'flex-end' }}>
                    <div style={{
                      maxWidth: '72%',
                      padding: '10px 14px',
                      borderRadius: msg.sender === 'me' ? '18px 18px 4px 18px' : '18px 18px 18px 4px',
                      background: msg.sender === 'me' ? TC : '#fff',
                      color: msg.sender === 'me' ? '#fff' : TC,
                      fontSize: 13,
                      lineHeight: 1.55,
                      boxShadow: '0 1px 3px rgba(0,0,0,0.07)',
                      border: msg.sender === 'them' ? '1px solid #e8e8ec' : 'none',
                    }}>
                      <p style={{ marginBottom: 4 }}>{msg.text}</p>
                      <p style={{ fontSize: 10, opacity: 0.6, textAlign: 'left' }}>{formatTime(msg.sentAt)}</p>
                    </div>
                  </div>
                ))}
                <div ref={messagesEndRef} />
              </div>

              {/* Templates panel */}
              {showTemplates && (
                <div style={{ borderTop: '1px solid #e8e8ec', padding: '10px 16px', background: '#f5f5f7', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {TEMPLATES.map(tpl => (
                    <button key={tpl} onClick={() => { setText(tpl); setShowTemplates(false); }} style={{ padding: '6px 12px', borderRadius: 20, border: '1px solid #e8e8ec', background: '#fff', fontSize: 12, color: TC, cursor: 'pointer', textAlign: 'right' }}>
                      {tpl.length > 40 ? tpl.slice(0, 40) + '…' : tpl}
                    </button>
                  ))}
                </div>
              )}

              {/* Input bar */}
              <div style={{ padding: '12px 16px', borderTop: '1px solid #e8e8ec', display: 'flex', gap: 10, alignItems: 'flex-end', background: '#fff' }}>
                <button onClick={() => setShowTemplates(v => !v)} title="رسائل جاهزة"
                  style={{ padding: '10px 12px', borderRadius: 12, border: '1px solid #e8e8ec', background: showTemplates ? TC : '#f5f5f7', color: showTemplates ? '#fff' : LC, cursor: 'pointer', flexShrink: 0, fontSize: 16 }}>
                  ✦
                </button>
                <textarea
                  value={text}
                  onChange={e => setText(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="اكتب رسالة... (Enter للإرسال)"
                  rows={1}
                  style={{ flex: 1, padding: '10px 14px', borderRadius: 12, border: '1.5px solid #e8e8ec', fontSize: 14, color: TC, outline: 'none', resize: 'none', fontFamily: 'inherit', background: '#f5f5f7', lineHeight: 1.5 }}
                  onFocus={e => { e.target.style.border = '1.5px solid #2a2a2e'; e.target.style.background = '#fff'; }}
                  onBlur={e => { e.target.style.border = '1.5px solid #e8e8ec'; e.target.style.background = '#f5f5f7'; }}
                />
                <button onClick={handleSend} disabled={!text.trim()}
                  title="إرسال عبر واتساب"
                  style={{ padding: '10px 14px', borderRadius: 12, background: text.trim() ? '#16a34a' : '#e8e8ec', color: text.trim() ? '#fff' : LC, border: 'none', cursor: text.trim() ? 'pointer' : 'default', flexShrink: 0, display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13, transition: 'all 0.15s' }}>
                  <Send style={{ width: 15, height: 15 }} />
                  واتساب
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* New conversation modal */}
      {showNewConv && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ background: '#fff', borderRadius: 20, padding: 28, width: '100%', maxWidth: 420, maxHeight: '80vh', display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
              <h2 style={{ fontSize: 17, fontWeight: 700, color: TC }}>اختر مستأجراً</h2>
              <button onClick={() => setShowNewConv(false)} style={{ padding: 6, borderRadius: 8, border: 'none', background: '#f5f5f7', cursor: 'pointer' }}><X style={{ width: 16, height: 16 }} /></button>
            </div>
            <div style={{ overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {availableTenants.length === 0 ? (
                <p style={{ color: LC, fontSize: 13, textAlign: 'center', padding: '20px 0' }}>جميع المستأجرين لديهم محادثات مفتوحة بالفعل</p>
              ) : availableTenants.map(t => (
                <button key={t.id} onClick={() => startNewConv(t)}
                  style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', borderRadius: 12, border: '1px solid #e8e8ec', background: '#f5f5f7', cursor: 'pointer', textAlign: 'right' }}>
                  {(() => { const tn = tintForName(t.name); return (
                    <div style={{ width: 38, height: 38, borderRadius: 19, background: tn.bg, color: tn.fg, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, fontWeight: 700, flexShrink: 0 }}>
                      {t.name[0]}
                    </div>
                  ); })()}
                  <div>
                    <p style={{ fontSize: 14, fontWeight: 700, color: TC }}>{t.name}</p>
                    <p style={{ fontSize: 12, color: LC }}>شقة {t.unitNumber} — {t.phone}</p>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
