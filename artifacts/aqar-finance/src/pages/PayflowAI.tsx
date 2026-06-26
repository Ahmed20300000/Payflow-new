import { useState, useRef, useEffect } from 'react';
import { Send, Sparkles, Bot, Trash2, Copy, Check, Camera } from 'lucide-react';
import { useAiAvatar, setAiAvatarFromFile, resetAiAvatar } from '../lib/aiAvatar';

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  ts: number;
}

const API_URL = '/api-dev-server/api/ai/chat';

const SUGGESTIONS = [
  'ما هو متوسط عائد الإيجار في الرياض؟',
  'كيف أحسب عائد الاستثمار العقاري؟',
  'ما هي أفضل شروط عقد الإيجار للمالك؟',
  'كيف أتعامل مع المستأجر المتأخر في السداد؟',
  'ما هي نظام ايجار ومتطلباته؟',
  'كيف أقدر سعر إيجار وحدة سكنية؟',
];

function formatTime(ts: number) {
  const d = new Date(ts);
  return d.toLocaleTimeString('ar-SA-u-nu-latn', { hour: '2-digit', minute: '2-digit', hour12: true });
}

function MessageBubble({ msg, dark }: { msg: Message; dark: boolean }) {
  const isUser = msg.role === 'user';
  const [copied, setCopied] = useState(false);
  const { src: aiSrc } = useAiAvatar();

  const copy = () => {
    navigator.clipboard.writeText(msg.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const bg   = isUser ? (dark ? '#3f3f46' : '#1a1a1a') : (dark ? '#27272a' : '#ffffff');
  const tc   = isUser ? '#ffffff' : (dark ? '#f4f4f5' : '#1a1a1a');
  const aln  = isUser ? 'flex-end' : 'flex-start';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: aln, gap: 4, maxWidth: '78%', alignSelf: aln }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexDirection: isUser ? 'row-reverse' : 'row' }}>
        <div style={{
          width: 28, height: 28, borderRadius: 14, flexShrink: 0,
          background: isUser ? (dark ? '#52525b' : '#3f3f46') : (dark ? '#3f3f46' : '#f0f0f0'),
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          overflow: 'hidden',
        }}>
          {isUser ? (
            <span style={{ fontSize: 13, fontWeight: 700, color: '#fff', fontFamily: "'Cairo',sans-serif" }}>أ</span>
          ) : (
            <img src={aiSrc} alt="AI" style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top center' }} />
          )}
        </div>
        <span style={{ fontSize: 10, color: dark ? '#71717a' : '#9a9a9a', fontFamily: "'Plus Jakarta Sans',sans-serif" }}>{formatTime(msg.ts)}</span>
      </div>
      <div
        style={{
          background: bg, color: tc,
          padding: '10px 14px', borderRadius: isUser ? '16px 4px 16px 16px' : '4px 16px 16px 16px',
          fontSize: 13.5, lineHeight: 1.75, fontFamily: "'Cairo','Plus Jakarta Sans',sans-serif",
          boxShadow: dark ? 'none' : '0 1px 4px rgba(0,0,0,0.07)',
          whiteSpace: 'pre-wrap', wordBreak: 'break-word', direction: 'rtl',
          position: 'relative',
        }}
      >
        {msg.content}
        {!isUser && (
          <button
            onClick={copy}
            title="نسخ"
            style={{
              position: 'absolute', bottom: 6, left: 8,
              padding: 3, border: 'none', background: 'transparent',
              cursor: 'pointer', opacity: 0.4, transition: 'opacity 0.15s',
            }}
            onMouseEnter={e => (e.currentTarget as HTMLButtonElement).style.opacity = '1'}
            onMouseLeave={e => (e.currentTarget as HTMLButtonElement).style.opacity = '0.4'}
          >
            {copied ? <Check style={{ width: 12, height: 12, color: '#22c55e' }} /> : <Copy style={{ width: 12, height: 12, color: tc }} />}
          </button>
        )}
      </div>
    </div>
  );
}

function TypingDots({ dark }: { dark: boolean }) {
  const dot = { width: 7, height: 7, borderRadius: 4, background: dark ? '#71717a' : '#a0a0a0', display: 'inline-block' };
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '14px 16px', background: dark ? '#27272a' : '#ffffff', borderRadius: '4px 16px 16px 16px', boxShadow: dark ? 'none' : '0 1px 4px rgba(0,0,0,0.07)', alignSelf: 'flex-start' }}>
      <span style={{ ...dot, animation: 'bounce 1.2s infinite 0s' }} />
      <span style={{ ...dot, animation: 'bounce 1.2s infinite 0.2s' }} />
      <span style={{ ...dot, animation: 'bounce 1.2s infinite 0.4s' }} />
    </div>
  );
}

export default function PayflowAI({ dark }: { dark?: boolean }) {
  const isDark = dark ?? false;
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const { src: aiSrc, isCustom: aiIsCustom } = useAiAvatar();
  const [avatarSaving, setAvatarSaving] = useState(false);

  const bg        = isDark ? '#09090b' : '#f5f5f7';
  const headerBg  = isDark ? '#18181b' : '#ffffff';
  const border    = isDark ? '#27272a' : '#e8e8ec';
  const tc        = isDark ? '#f4f4f5' : '#1a1a1a';
  const lc        = isDark ? '#71717a' : '#9a9a9a';
  const inputBg   = isDark ? '#27272a' : '#ffffff';
  const chatBg    = isDark ? '#121214' : '#f0f0f2';

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  const sendMessage = async (text?: string) => {
    const content = (text ?? input).trim();
    if (!content || loading) return;
    setInput('');
    const userMsg: Message = { id: crypto.randomUUID(), role: 'user', content, ts: Date.now() };
    setMessages(prev => [...prev, userMsg]);
    setLoading(true);

    try {
      const allMessages = [...messages, userMsg].map(m => ({ role: m.role, content: m.content }));
      const res = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: allMessages }),
      });
      const data = await res.json();
      const aiMsg: Message = {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: data.reply || 'عذراً، حدث خطأ في الاتصال.',
        ts: Date.now(),
      };
      setMessages(prev => [...prev, aiMsg]);
    } catch {
      setMessages(prev => [...prev, {
        id: crypto.randomUUID(), role: 'assistant',
        content: 'تعذّر الاتصال بالخدمة. يرجى المحاولة مرة أخرى.',
        ts: Date.now(),
      }]);
    } finally {
      setLoading(false);
    }
  };

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const clearChat = () => { setMessages([]); setInput(''); };

  const pickAvatar = () => fileRef.current?.click();
  const onAvatarFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (!f.type.startsWith('image/')) { alert('الرجاء اختيار ملف صورة صحيح.'); return; }
    try {
      setAvatarSaving(true);
      await setAiAvatarFromFile(f);
    } catch {
      alert('تعذّر حفظ الصورة. جرّب صورة أخرى.');
    } finally {
      setAvatarSaving(false);
    }
  };

  const avatarLinkBtn: React.CSSProperties = {
    border: 'none', background: 'transparent', cursor: 'pointer', padding: 0,
    fontSize: 11, color: lc, fontFamily: "'Cairo',sans-serif",
    display: 'flex', alignItems: 'center', gap: 5,
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 80px)', background: bg, fontFamily: "'Cairo','Plus Jakarta Sans',sans-serif" }} dir="rtl">

      <input ref={fileRef} type="file" accept="image/*" onChange={onAvatarFile} style={{ display: 'none' }} />

      {/* ── Header ── */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 24px', background: headerBg, borderBottom: `1px solid ${border}`, flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            onClick={pickAvatar}
            title="تغيير صورة المساعد"
            style={{ position: 'relative', width: 44, height: 44, border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', flexShrink: 0, opacity: avatarSaving ? 0.6 : 1 }}
          >
            <div style={{ width: 44, height: 44, borderRadius: 22, overflow: 'hidden', border: `2px solid ${border}` }}>
              <img src={aiSrc} alt="PayFlow AI" style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top center' }} />
            </div>
            <span style={{ position: 'absolute', bottom: -2, insetInlineEnd: -2, width: 18, height: 18, borderRadius: 9, background: isDark ? '#52525b' : '#1a1a1a', border: `2px solid ${headerBg}`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Camera style={{ width: 9, height: 9, color: '#fff' }} />
            </span>
          </button>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <Sparkles style={{ width: 14, height: 14, color: tc }} />
              <span style={{ fontSize: 16, fontWeight: 800, color: tc, fontFamily: "'Cairo',sans-serif" }}>PayFlow AI</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 7, height: 7, borderRadius: 4, background: '#22c55e', display: 'inline-block' }} />
              <span style={{ fontSize: 11, color: lc, fontFamily: "'Plus Jakarta Sans',sans-serif" }}>متصل · Online</span>
            </div>
          </div>
        </div>
        {messages.length > 0 && (
          <button onClick={clearChat} title="مسح المحادثة" style={{ padding: '6px 12px', borderRadius: 8, border: `1px solid ${border}`, background: 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 5, color: lc }}>
            <Trash2 style={{ width: 13, height: 13 }} />
            <span style={{ fontSize: 11, fontFamily: "'Cairo',sans-serif" }}>مسح</span>
          </button>
        )}
      </div>

      {/* ── Chat area ── */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 16, background: chatBg }}>

        {/* Empty state */}
        {messages.length === 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flex: 1, gap: 22, padding: '32px 16px' }}>

            {/* Avatar + Title */}
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
              {/* Circular avatar — tap to change */}
              <button
                onClick={pickAvatar}
                title="تغيير صورة المساعد"
                style={{
                  position: 'relative', width: 96, height: 96,
                  border: 'none', background: 'transparent', padding: 0, cursor: 'pointer',
                  flexShrink: 0, opacity: avatarSaving ? 0.6 : 1,
                }}
              >
                <div style={{
                  width: 96, height: 96, borderRadius: '50%',
                  overflow: 'hidden',
                  border: `2.5px solid ${border}`,
                  boxShadow: isDark ? '0 4px 20px rgba(0,0,0,0.4)' : '0 4px 20px rgba(0,0,0,0.1)',
                }}>
                  <img
                    src={aiSrc}
                    alt="PayFlow AI"
                    style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top center' }}
                  />
                </div>
                <span style={{
                  position: 'absolute', bottom: 2, insetInlineEnd: 2,
                  width: 30, height: 30, borderRadius: 15,
                  background: isDark ? '#52525b' : '#1a1a1a',
                  border: `3px solid ${chatBg}`,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>
                  <Camera style={{ width: 14, height: 14, color: '#fff' }} />
                </span>
              </button>
              <div style={{ textAlign: 'center' }}>
                <p style={{ fontSize: 20, fontWeight: 800, color: tc, fontFamily: "'Cairo',sans-serif", margin: 0, lineHeight: 1.3 }}>
                  PayFlow AI
                </p>
                <p style={{ fontSize: 13, color: lc, fontFamily: "'Cairo',sans-serif", lineHeight: 1.8, margin: '6px 0 0' }}>
                  مساعدك الذكي لإدارة العقارات والتمويل<br />اسألني عن أي شيء يتعلق بعقاراتك
                </p>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <button onClick={pickAvatar} style={avatarLinkBtn} disabled={avatarSaving}>
                  <Camera style={{ width: 12, height: 12 }} />
                  {avatarSaving ? 'جارٍ الحفظ…' : 'تغيير صورة المساعد'}
                </button>
                {aiIsCustom && !avatarSaving && (
                  <button onClick={() => resetAiAvatar()} style={avatarLinkBtn}>إرجاع الافتراضية</button>
                )}
              </div>
            </div>

            {/* Suggestions grid — single vertical column (بالطول) */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 8, width: '100%', maxWidth: 560 }}>
              {SUGGESTIONS.map((s, i) => (
                <button
                  key={i}
                  onClick={() => sendMessage(s)}
                  style={{
                    padding: '10px 14px', borderRadius: 12, border: `1px solid ${border}`,
                    background: headerBg, cursor: 'pointer', textAlign: 'right',
                    fontSize: 12, color: tc, lineHeight: 1.5,
                    fontFamily: "'Cairo',sans-serif",
                    transition: 'border-color 0.15s, box-shadow 0.15s',
                  }}
                  onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = isDark ? '#a1a1aa' : '#000'; (e.currentTarget as HTMLButtonElement).style.boxShadow = '0 2px 8px rgba(0,0,0,0.08)'; }}
                  onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = border; (e.currentTarget as HTMLButtonElement).style.boxShadow = 'none'; }}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Messages */}
        {messages.map(msg => (
          <MessageBubble key={msg.id} msg={msg} dark={isDark} />
        ))}

        {loading && <TypingDots dark={isDark} />}
        <div ref={bottomRef} />
      </div>

      {/* ── Input ── */}
      <div style={{ padding: '12px 20px', background: headerBg, borderTop: `1px solid ${border}`, flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 10, background: inputBg, border: `1.5px solid ${border}`, borderRadius: 16, padding: '10px 14px', boxShadow: isDark ? 'none' : '0 1px 4px rgba(0,0,0,0.06)', transition: 'border-color 0.15s' }}
          onFocusCapture={e => (e.currentTarget as HTMLDivElement).style.borderColor = '#5a5a5a'}
          onBlurCapture={e => (e.currentTarget as HTMLDivElement).style.borderColor = border}
        >
          <textarea
            ref={inputRef}
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={onKey}
            placeholder="اكتب سؤالك هنا... / Ask me anything"
            rows={1}
            disabled={loading}
            style={{
              flex: 1, background: 'transparent', border: 'none', outline: 'none',
              resize: 'none', fontSize: 13.5, color: tc, lineHeight: 1.6,
              fontFamily: "'Cairo','Plus Jakarta Sans',sans-serif",
              maxHeight: 120, overflowY: 'auto', direction: 'rtl',
            }}
          />
          <button
            onClick={() => sendMessage()}
            disabled={!input.trim() || loading}
            style={{
              width: 36, height: 36, borderRadius: 12, border: 'none',
              background: input.trim() && !loading ? '#1a1a1a' : (isDark ? '#3f3f46' : '#d8d8d8'),
              cursor: input.trim() && !loading ? 'pointer' : 'not-allowed',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              flexShrink: 0, transition: 'background 0.15s',
            }}
          >
            <Send style={{ width: 15, height: 15, color: '#ffffff', transform: 'scaleX(-1)' }} />
          </button>
        </div>
        <p style={{ textAlign: 'center', fontSize: 10, color: lc, marginTop: 6, fontFamily: "'Plus Jakarta Sans',sans-serif" }}>
          PayFlow AI · مدعوم بالذكاء الاصطناعي · للاستشارات العقارية فقط
        </p>
      </div>

      <style>{`
        @keyframes bounce {
          0%, 80%, 100% { transform: translateY(0); }
          40% { transform: translateY(-6px); }
        }
      `}</style>
    </div>
  );
}
