import { useState, useEffect, useRef, useMemo } from 'react';
import {
  Sparkles,
  Send,
  ShieldCheck,
  Database,
  Trash2,
  Copy,
  Check,
  AlertTriangle,
  Loader2,
  X,
  Bot,
  User as UserIcon,
  Maximize2,
  LineChart,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import { aiService, type AiChatMessage, type AiStatusResponse } from '../services/aiService';
import MarkdownMessage from './MarkdownMessage';

interface Props {
  variant?: 'drawer' | 'page';
  theme?: 'admin' | 'super_admin';
  onClose?: () => void;
}

const TOOL_LABELS: Record<string, string> = {
  get_project_overview: 'Project Overview',
  query_employees: 'Employees',
  query_equipment: 'Equipment',
  query_time_entries_and_hours: 'Time & OT Entries',
  query_daily_sheets_and_approvals: 'Daily Sheets',
  query_equipment_logs: 'Equipment Logs',
  query_activity_work_summary: 'Activity Breakdown',
  query_business_partners_and_rates: 'Partners & Rates',
  query_transfers: 'Transfers',
  query_calendar_days: 'Calendar',
  query_supervisor_activity_summary: 'Supervisor Activities',
  run_readonly_sql: 'SQL Analytics',
};

const ADMIN_SUGGESTIONS = [
  'Summarize active employees & operators in this project',
  'Show total normal & OT hours recorded this month',
  'Which daily sheets are pending approval or unlocked?',
  'Me project eke equipment working hours & fuel summary ekak denna',
];

const SUPER_ADMIN_SUGGESTIONS = [
  'Give me an overview of all active projects and headcounts',
  'Compare total normal & OT hours across projects this month',
  'Show all active employee and equipment transfers',
  'Hama project ekakama business partners saha equipment ganana kiyanna',
];

export default function AiChatWorkspace({
  variant = 'page',
  theme = 'admin',
  onClose,
}: Props) {
  const { user, tenantName } = useAuth();
  const navigate = useNavigate();

  const storageKey = useMemo(
    () => `maga_ai_chat_${user?.id || 'anon'}_${user?.tenantId || 'global'}_${theme}`,
    [user?.id, user?.tenantId, theme]
  );

  const [messages, setMessages] = useState<AiChatMessage[]>(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      return saved ? (JSON.parse(saved) as AiChatMessage[]) : [];
    } catch {
      return [];
    }
  });
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [status, setStatus] = useState<AiStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const isSA = theme === 'super_admin';

  // Reload messages when user/tenant key changes
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      setMessages(saved ? (JSON.parse(saved) as AiChatMessage[]) : []);
    } catch {
      setMessages([]);
    }
  }, [storageKey]);

  // Persist messages in sessionStorage
  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(messages.slice(-30)));
    } catch {
      // Ignore storage quota errors
    }
  }, [messages, storageKey]);

  // Load AI backend readiness status
  useEffect(() => {
    let mounted = true;
    setStatusLoading(true);
    aiService
      .getStatus()
      .then((res) => {
        if (mounted) setStatus(res);
      })
      .catch(() => {
        if (mounted) setStatus(null);
      })
      .finally(() => {
        if (mounted) setStatusLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [user?.tenantId, theme]);

  // Auto-scroll on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isSending]);

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [input]);

  const suggestions = isSA ? SUPER_ADMIN_SUGGESTIONS : ADMIN_SUGGESTIONS;

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || isSending) return;
    if (status && !status.configured) return;

    const userMsg: AiChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    const historyPayload = messages
      .filter((m) => !m.isError)
      .slice(-14)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userMsg]);
    if (!overrideText) setInput('');
    setIsSending(true);

    try {
      const res = await aiService.sendMessage(text, historyPayload);
      const aiMsg: AiChatMessage = {
        id: `a_${Date.now()}`,
        role: 'model',
        text: res.reply,
        toolsUsed: res.toolsUsed,
        model: res.model,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      setMessages((prev) => [...prev, aiMsg]);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Unable to reach AI service.';
      setMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'model',
          text: errMsg,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          isError: true,
        },
      ]);
    } finally {
      setIsSending(false);
    }
  };

  const handleClear = () => {
    setMessages([]);
    try {
      sessionStorage.removeItem(storageKey);
    } catch {
      // Ignore
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const headerGradient = isSA
    ? 'bg-gradient-to-r from-[#1A0A2E] via-[#261142] to-[#130820] dark:from-obsidian-900 dark:via-obsidian-850 dark:to-obsidian-950 border-b border-violet-500/20 dark:border-obsidian-700'
    : 'bg-gradient-to-r from-[#091D36] via-[#0D284A] to-[#07172B] dark:from-obsidian-900 dark:via-obsidian-850 dark:to-obsidian-950 border-b border-blue-500/20 dark:border-obsidian-700';

  const accentBadge = isSA
    ? 'bg-[#C9A84C]/15 text-[#E8CD7E] border-[#C9A84C]/30'
    : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30';

  const sendBtnClass = isSA
    ? 'bg-gradient-to-r from-[#C9A84C] to-[#b08d32] hover:from-[#d4b458] hover:to-[#bc983a] text-[#130820] shadow-sm'
    : 'bg-emerald-600 dark:bg-blue-600 hover:bg-emerald-700 dark:hover:bg-blue-500 text-white shadow-sm';

  const userBubbleClass = isSA
    ? 'bg-gradient-to-br from-[#23103C] to-[#170A29] dark:from-obsidian-800 dark:to-obsidian-850 text-white border border-violet-500/20 dark:border-violet-500/30'
    : 'bg-gradient-to-br from-[#091D36] to-[#0D2A4E] dark:from-blue-600 dark:to-blue-700 text-white border border-blue-500/20 dark:border-blue-500/40';

  const scopeLabel =
    status?.projectName ||
    (isSA ? 'Head Office (All Projects)' : tenantName || 'Active Project');

  return (
    <div
      className={[
        'flex flex-col bg-slate-50 dark:bg-obsidian-950 overflow-hidden',
        variant === 'page' ? 'h-full min-h-0' : 'h-full',
      ].join(' ')}
    >
      {/* ── Top Bar ─────────────────────────────────────────────────────────── */}
      <div className={`px-4 py-3 text-white flex items-center justify-between gap-3 flex-shrink-0 ${headerGradient}`}>
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={[
              'w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 border',
              isSA
                ? 'bg-[#C9A84C]/20 border-[#C9A84C]/40 text-[#E8CD7E]'
                : 'bg-emerald-500/20 border-emerald-400/35 text-emerald-300',
            ].join(' ')}
          >
            <Sparkles size={16} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold tracking-tight truncate">
                Mäga AI Assistant
              </h2>
              <span
                className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${accentBadge}`}
              >
                <ShieldCheck size={10} />
                Read-Only DB
              </span>
            </div>
            <p className="text-[11px] text-slate-300/80 truncate flex items-center gap-1.5 mt-0.5">
              <Database size={10} className="flex-shrink-0 opacity-80" />
              <span className="truncate">{scopeLabel}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-shrink-0">
          <button
            type="button"
            onClick={() => {
              onClose?.();
              navigate(isSA ? '/super-admin/ai-reports' : '/admin/ai-reports');
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-slate-200 hover:text-white hover:bg-white/10 transition-colors"
            title="Open Visual AI Report Studio"
          >
            <LineChart size={13} />
            <span className="hidden sm:inline">Report Studio</span>
          </button>
          {variant === 'drawer' && (
            <button
              type="button"
              onClick={() => {
                onClose?.();
                navigate(isSA ? '/super-admin/ai-assistant' : '/admin/ai-assistant');
              }}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
              title="Open full page"
              aria-label="Open full page AI Assistant"
            >
              <Maximize2 size={15} />
            </button>
          )}
          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleClear}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
              title="Clear conversation"
            >
              <Trash2 size={13} />
              <span className="hidden sm:inline">Clear</span>
            </button>
          )}
          {variant === 'drawer' && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
              aria-label="Close AI Assistant"
            >
              <X size={17} />
            </button>
          )}
        </div>
      </div>

      {/* ── API Key Not Configured Banner ───────────────────────────────────── */}
      {!statusLoading && status && !status.configured && (
        <div className="mx-4 mt-3 p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200 flex-shrink-0">
          <AlertTriangle size={16} className="text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Gemini API Key Required</p>
            <p className="text-amber-800/90 dark:text-amber-200/80 mt-0.5 leading-relaxed">
              Add <code className="px-1 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 font-mono text-[11px]">GEMINI_API_KEY=your_key</code> to{' '}
              <code className="px-1 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 font-mono text-[11px]">backend/.env</code> and restart the backend server to enable live AI database queries.
            </p>
          </div>
        </div>
      )}

      {/* ── Messages Area ───────────────────────────────────────────────────── */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-4">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center max-w-xl mx-auto text-center py-6">
            <div
              className={[
                'w-12 h-12 rounded-2xl flex items-center justify-center mb-3 border shadow-sm',
                isSA
                  ? 'bg-violet-50 dark:bg-violet-500/15 border-violet-200 dark:border-violet-500/30 text-violet-700 dark:text-violet-300'
                  : 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300',
              ].join(' ')}
            >
              <Bot size={24} />
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50">
              Ask Mäga AI about your ERP data
            </h3>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1 max-w-md leading-relaxed">
              Ask in English, Sinhala, or Singlish. Powered by Google Gemini with live read-only access to PostgreSQL ({scopeLabel}).
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full mt-5">
              {suggestions.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={Boolean(status && !status.configured)}
                  onClick={() => handleSend(prompt)}
                  className="text-left p-3 rounded-xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 hover:border-slate-300 dark:hover:border-obsidian-600 hover:shadow-sm transition-all text-xs text-slate-700 dark:text-zinc-200 leading-snug disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <span className="font-medium block">{prompt}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="max-w-3xl mx-auto space-y-4">
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div
                  key={msg.id}
                  className={`flex items-start gap-2.5 ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  {!isUser && (
                    <div
                      className={[
                        'w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 mt-0.5 border',
                        msg.isError
                          ? 'bg-red-50 dark:bg-red-500/15 border-red-200 dark:border-red-500/30 text-red-600 dark:text-red-400'
                          : isSA
                          ? 'bg-violet-100 dark:bg-violet-500/15 border-violet-200 dark:border-violet-500/30 text-violet-700 dark:text-violet-300'
                          : 'bg-emerald-100 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300',
                      ].join(' ')}
                    >
                      {msg.isError ? <AlertTriangle size={14} /> : <Bot size={14} />}
                    </div>
                  )}

                  <div
                    className={[
                      'max-w-[85%] rounded-2xl px-3.5 py-2.5 shadow-sm',
                      isUser
                        ? `${userBubbleClass} rounded-tr-sm`
                        : msg.isError
                        ? 'bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-red-800 dark:text-red-200 rounded-tl-sm'
                        : 'bg-white dark:bg-obsidian-900 border border-slate-200/90 dark:border-obsidian-700 text-slate-800 dark:text-zinc-200 rounded-tl-sm',
                    ].join(' ')}
                  >
                    {isUser ? (
                      <p className="text-[13px] whitespace-pre-wrap leading-relaxed">{msg.text}</p>
                    ) : msg.isError ? (
                      <p className="text-xs leading-relaxed">{msg.text}</p>
                    ) : (
                      <MarkdownMessage content={msg.text} />
                    )}

                    {/* Sources & timestamp footer */}
                    <div
                      className={[
                        'mt-2 pt-1.5 flex items-center justify-between gap-2 flex-wrap border-t',
                        isUser
                          ? 'border-white/10 text-slate-300 dark:text-zinc-200'
                          : 'border-slate-100 dark:border-obsidian-700 text-slate-400 dark:text-zinc-500',
                      ].join(' ')}
                    >
                      <div className="flex items-center gap-1 flex-wrap">
                        <span className="text-[10px]">{msg.timestamp}</span>
                        {!isUser && msg.toolsUsed && msg.toolsUsed.length > 0 && (
                          <>
                            <span className="text-[10px]">•</span>
                            {msg.toolsUsed.map((t) => (
                              <span
                                key={t}
                                className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300 font-medium"
                              >
                                {TOOL_LABELS[t] || t}
                              </span>
                            ))}
                          </>
                        )}
                      </div>

                      {!isUser && !msg.isError && (
                        <button
                          type="button"
                          onClick={() => handleCopy(msg.id, msg.text)}
                          className="inline-flex items-center gap-1 text-[10px] text-slate-400 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200 transition-colors"
                          title="Copy answer"
                        >
                          {copiedId === msg.id ? (
                            <>
                              <Check size={11} className="text-emerald-600 dark:text-emerald-400" />
                              <span className="text-emerald-600 dark:text-emerald-400">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy size={11} />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  {isUser && (
                    <div className="w-7 h-7 rounded-lg bg-slate-200 dark:bg-obsidian-800 border border-transparent dark:border-obsidian-700 text-slate-700 dark:text-zinc-200 flex items-center justify-center flex-shrink-0 mt-0.5">
                      <UserIcon size={14} />
                    </div>
                  )}
                </div>
              );
            })}

            {isSending && (
              <div className="flex items-start gap-2.5">
                <div
                  className={[
                    'w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 border',
                    isSA
                      ? 'bg-violet-100 dark:bg-violet-500/15 border-violet-200 dark:border-violet-500/30 text-violet-700 dark:text-violet-300'
                      : 'bg-emerald-100 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300',
                  ].join(' ')}
                >
                  <Loader2 size={14} className="animate-spin" />
                </div>
                <div className="bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 rounded-2xl rounded-tl-sm px-3.5 py-2.5 shadow-sm">
                  <p className="text-xs text-slate-500 dark:text-zinc-400 flex items-center gap-2">
                    <span>Querying database & analyzing...</span>
                  </p>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>
        )}
      </div>

      {/* ── Composer ────────────────────────────────────────────────────────── */}
      <div className="p-3 bg-white dark:bg-obsidian-900 border-t border-slate-200 dark:border-obsidian-700 flex-shrink-0">
        <div className="max-w-3xl mx-auto">
          <div className="flex items-end gap-2 bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 rounded-xl px-3 py-2 focus-within:border-slate-400 dark:focus-within:border-obsidian-600 focus-within:bg-white dark:focus-within:bg-obsidian-850 transition-colors">
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              maxLength={2000}
              disabled={isSending || Boolean(status && !status.configured)}
              placeholder={
                status && !status.configured
                  ? 'Configure GEMINI_API_KEY in backend/.env to start...'
                  : 'Ask about labor hours, OT, equipment logs, employees, approvals...'
              }
              className="flex-1 bg-transparent resize-none text-[13px] text-slate-800 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none max-h-[140px] leading-relaxed disabled:opacity-60"
            />
            <button
              type="button"
              onClick={() => handleSend()}
              disabled={!input.trim() || isSending || Boolean(status && !status.configured)}
              aria-label="Send message"
              className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 transition-all disabled:opacity-40 disabled:cursor-not-allowed ${sendBtnClass}`}
            >
              {isSending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
            </button>
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-400 dark:text-zinc-500 px-1">
            <span>Enter to send · Shift+Enter for new line</span>
            <span>Read-only · {status?.model || 'gemini-2.5-flash'}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
