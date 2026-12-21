import { useState, useEffect, useRef, useMemo } from 'react';
import {
  Send,
  ShieldCheck,
  Database,
  Copy,
  Check,
  AlertTriangle,
  Loader2,
  X,
  Maximize2,
  ArrowUpRight,
  Users,
  Clock,
  Truck,
  ClipboardCheck,
  Building2,
  RotateCcw,
  Globe,
  Sparkles,
  Plus,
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
  query_time_entries_and_hours: 'Time & OT',
  query_daily_sheets_and_approvals: 'Daily Sheets',
  query_equipment_logs: 'Equipment Logs',
  query_activity_work_summary: 'Activities',
  query_business_partners_and_rates: 'Partners & Rates',
  query_transfers: 'Transfers',
  query_calendar_days: 'Calendar',
  query_supervisor_activity_summary: 'Supervisors',
  run_readonly_sql: 'SQL Analytics',
};

interface PromptCard {
  title: string;
  prompt: string;
  tag: string;
  Icon: typeof Users;
  iconClass: string;
}

const ADMIN_PROMPTS: PromptCard[] = [
  {
    title: 'Active Workforce',
    prompt: 'Summarize active employees & operators in this project',
    tag: 'Roster',
    Icon: Users,
    iconClass: 'text-blue-600 dark:text-blue-400 bg-blue-500/10 border-blue-500/20',
  },
  {
    title: 'Hours & Overtime',
    prompt: 'Show total normal & OT hours recorded this month',
    tag: 'Payroll',
    Icon: Clock,
    iconClass: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
  },
  {
    title: 'Pending Approvals',
    prompt: 'Which daily sheets are pending approval or unlocked?',
    tag: 'Sheets',
    Icon: ClipboardCheck,
    iconClass: 'text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/20',
  },
  {
    title: 'Equipment & Fuel',
    prompt: 'Me project eke equipment working hours & fuel summary ekak denna',
    tag: 'Plant',
    Icon: Truck,
    iconClass: 'text-indigo-600 dark:text-indigo-400 bg-indigo-500/10 border-indigo-500/20',
  },
];

const SUPER_ADMIN_PROMPTS: PromptCard[] = [
  {
    title: 'Projects Overview',
    prompt: 'Give me an overview of all active projects and headcounts',
    tag: 'Portfolio',
    Icon: Building2,
    iconClass: 'text-blue-600 dark:text-blue-400 bg-blue-500/10 border-blue-500/20',
  },
  {
    title: 'Hours Comparison',
    prompt: 'Compare total normal & OT hours across projects this month',
    tag: 'Analytics',
    Icon: Clock,
    iconClass: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
  },
  {
    title: 'Active Transfers',
    prompt: 'Show all active employee and equipment transfers',
    tag: 'Mobility',
    Icon: Truck,
    iconClass: 'text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/20',
  },
  {
    title: 'Partners & Fleet',
    prompt: 'Hama project ekakama business partners saha equipment ganana kiyanna',
    tag: 'Master Data',
    Icon: Users,
    iconClass: 'text-indigo-600 dark:text-indigo-400 bg-indigo-500/10 border-indigo-500/20',
  },
];

/** Crisp MäGA 4-diamond geometric mark */
function MagaAiMark({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <path d="M16 3L20.8 7.8L16 12.6L11.2 7.8L16 3Z" fill="currentColor" opacity="0.95" />
      <path d="M7.8 11.2L12.6 16L7.8 20.8L3 16L7.8 11.2Z" fill="currentColor" opacity="0.7" />
      <path d="M24.2 11.2L29 16L24.2 20.8L19.4 16L24.2 11.2Z" fill="currentColor" opacity="0.85" />
      <path d="M16 19.4L20.8 24.2L16 29L11.2 24.2L16 19.4Z" fill="currentColor" opacity="0.95" />
    </svg>
  );
}

function getGreetingPrefix(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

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
  const firstName = user?.fullName?.split(' ')[0] || user?.username || 'there';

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
    el.style.height = `${Math.min(el.scrollHeight, 148)}px`;
  }, [input]);

  const promptCards = isSA ? SUPER_ADMIN_PROMPTS : ADMIN_PROMPTS;
  const isConfigured = !status || status.configured;

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || isSending || !isConfigured) return;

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

  const handleRetryLast = () => {
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    if (lastUser) {
      handleSend(lastUser.text);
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

  const scopeLabel =
    status?.projectName ||
    (isSA ? 'Head Office (All Projects)' : tenantName || 'Active Project');

  return (
    <div
      className={[
        'relative flex flex-col overflow-hidden bg-[#E5EAF0] dark:bg-[#09090B]',
        variant === 'page' ? 'h-full min-h-0' : 'h-full',
      ].join(' ')}
    >
      {/* Subtle ambient top glow for refined copilot feel */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-[560px] h-[180px] rounded-full blur-3xl opacity-35 dark:opacity-20 bg-gradient-to-r from-blue-500/40 via-indigo-400/30 to-emerald-400/30"
      />

      {/* ── Sleek Sticky Top Bar ───────────────────────────────────────────── */}
      <header className="relative z-10 px-4 sm:px-5 py-3 bg-[#F4F6F9]/85 dark:bg-[#121215]/85 backdrop-blur-md border-b border-[#CFD6E0] dark:border-[#27272A] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#1D4ED8] to-[#0F766E] dark:from-[#2563EB] dark:to-[#1D4ED8] text-white flex items-center justify-center shrink-0 shadow-sm ring-1 ring-white/20">
            <MagaAiMark size={20} />
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-semibold tracking-tight text-[#0F172A] dark:text-[#FAFAFA] truncate">
                Mäga AI
              </h2>
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#DCFCE7] text-[#15803D] dark:bg-[rgba(34,197,94,0.12)] dark:text-[#4ADE80] border border-emerald-500/20">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Live
              </span>
              <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-[#E8EDF3] text-[#475569] dark:bg-[#18181B] dark:text-[#A1A1AA] border border-[#CFD6E0] dark:border-[#27272A]">
                <ShieldCheck size={10} />
                Read-Only
              </span>
            </div>

            <p className="text-[11px] text-[#64748B] dark:text-[#71717A] truncate flex items-center gap-1.5 mt-0.5">
              <Database size={10} className="shrink-0" />
              <span className="truncate">{scopeLabel}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleClear}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-xl text-[11px] font-medium text-[#475569] dark:text-[#A1A1AA] bg-[#E8EDF3] dark:bg-[#18181B] hover:bg-[#DDE3EC] dark:hover:bg-[#1F1F24] border border-[#CFD6E0] dark:border-[#27272A] transition-colors cursor-pointer"
              title="Start a new chat"
            >
              <Plus size={13} />
              <span className="hidden sm:inline">New Chat</span>
            </button>
          )}

          {variant === 'drawer' && (
            <button
              type="button"
              onClick={() => {
                onClose?.();
                navigate(isSA ? '/super-admin/ai-assistant' : '/admin/ai-assistant');
              }}
              className="w-8 h-8 rounded-xl flex items-center justify-center text-[#475569] dark:text-[#A1A1AA] hover:text-[#0F172A] dark:hover:text-[#FAFAFA] hover:bg-[#DDE3EC] dark:hover:bg-[#1F1F24] transition-colors cursor-pointer"
              title="Expand to full page"
              aria-label="Open full page AI Assistant"
            >
              <Maximize2 size={14} />
            </button>
          )}

          {variant === 'drawer' && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-xl flex items-center justify-center text-[#475569] dark:text-[#A1A1AA] hover:text-[#0F172A] dark:hover:text-[#FAFAFA] hover:bg-[#DDE3EC] dark:hover:bg-[#1F1F24] transition-colors cursor-pointer"
              aria-label="Close AI Assistant"
            >
              <X size={16} />
            </button>
          )}
        </div>
      </header>

      {/* ── API Key Missing Warning ────────────────────────────────────────── */}
      {!statusLoading && status && !status.configured && (
        <div className="relative z-10 mx-4 sm:mx-6 mt-3 p-3.5 rounded-2xl bg-[#FEF3C7] dark:bg-[rgba(245,158,11,0.12)] border border-amber-400/40 flex items-start gap-3 text-xs text-[#92400E] dark:text-[#FBBF24] shrink-0">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" />
          <div className="leading-relaxed">
            <p className="font-semibold">Gemini API Key Required</p>
            <p className="opacity-90 mt-0.5">
              Add <code className="px-1.5 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono text-[11px]">GEMINI_API_KEY</code> to{' '}
              <code className="px-1.5 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono text-[11px]">backend/.env</code> and restart the server to enable live queries.
            </p>
          </div>
        </div>
      )}

      {/* ── Messages / Welcome Canvas ──────────────────────────────────────── */}
      <div className="relative z-10 flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-5">
        {messages.length === 0 ? (
          <div className="min-h-full flex flex-col items-center justify-center max-w-2xl mx-auto py-4">
            {/* Hero Emblem */}
            <div className="relative mb-5">
              <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-[#1D4ED8] via-[#2563EB] to-[#0D9488] text-white flex items-center justify-center shadow-lg ring-4 ring-white/40 dark:ring-[#1F1F24]">
                <MagaAiMark size={32} />
              </div>
              <span className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-[#F4F6F9] dark:bg-[#121215] border border-[#CFD6E0] dark:border-[#27272A] flex items-center justify-center text-[#1D4ED8] dark:text-[#60A5FA] shadow-xs">
                <Sparkles size={12} />
              </span>
            </div>

            <p className="text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] tracking-wide mb-1">
              {getGreetingPrefix()}, {firstName}
            </p>
            <h3 className="text-xl sm:text-2xl font-semibold tracking-tight text-[#0F172A] dark:text-[#FAFAFA] text-center">
              How can I help with your site data?
            </h3>
            <p className="text-xs sm:text-[13px] text-[#64748B] dark:text-[#A1A1AA] mt-2 max-w-md text-center leading-relaxed">
              Query live attendance, OT, equipment logs, transfers, and payroll summaries directly from PostgreSQL.
            </p>

            {/* Language hint pill */}
            <div className="mt-3 inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium bg-[#F4F6F9] dark:bg-[#121215] border border-[#CFD6E0] dark:border-[#27272A] text-[#475569] dark:text-[#A1A1AA]">
              <Globe size={12} className="text-[#1D4ED8] dark:text-[#60A5FA]" />
              <span>English · සිංහල · Singlish supported</span>
            </div>

            {/* Structured Prompt Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full mt-7">
              {promptCards.map(({ title, prompt, tag, Icon, iconClass }) => (
                <button
                  key={title}
                  type="button"
                  disabled={!isConfigured}
                  onClick={() => handleSend(prompt)}
                  className="group text-left p-4 rounded-2xl bg-[#F4F6F9] dark:bg-[#121215] border border-[#CFD6E0] dark:border-[#27272A] hover:border-[#2563EB] dark:hover:border-[#3B82F6] hover:bg-[#FFFFFF] dark:hover:bg-[#18181B] shadow-2xs hover:shadow-md hover:-translate-y-0.5 transition-all duration-150 flex flex-col gap-2.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:translate-y-0"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className={`w-8 h-8 rounded-xl border flex items-center justify-center ${iconClass}`}>
                      <Icon size={15} />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#E8EDF3] dark:bg-[#1F1F24] text-[#475569] dark:text-[#A1A1AA]">
                        {tag}
                      </span>
                      <ArrowUpRight
                        size={14}
                        className="text-[#94A3B8] dark:text-[#71717A] group-hover:text-[#1D4ED8] dark:group-hover:text-[#60A5FA] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform"
                      />
                    </div>
                  </div>
                  <div>
                    <p className="text-[13px] font-semibold text-[#0F172A] dark:text-[#FAFAFA]">
                      {title}
                    </p>
                    <p className="text-[11px] text-[#64748B] dark:text-[#A1A1AA] mt-0.5 line-clamp-2 leading-snug">
                      {prompt}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="max-w-3xl mx-auto space-y-5 pb-2">
            {messages.map((msg) => {
              const isUser = msg.role === 'user';

              if (isUser) {
                return (
                  <div key={msg.id} className="flex justify-end animate-in fade-in slide-in-from-bottom-1 duration-150">
                    <div className="max-w-[82%] sm:max-w-[74%] flex flex-col items-end gap-1">
                      <div className="rounded-2xl rounded-br-sm px-4 py-2.5 bg-[#1D4ED8] dark:bg-[#2563EB] text-white shadow-sm">
                        <p className="text-[13.5px] whitespace-pre-wrap leading-relaxed font-normal">
                          {msg.text}
                        </p>
                      </div>
                      <span className="text-[10px] text-[#64748B] dark:text-[#71717A] px-1">
                        {msg.timestamp}
                      </span>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={msg.id}
                  className="group flex items-start gap-3 animate-in fade-in slide-in-from-bottom-1 duration-200"
                >
                  <div
                    className={[
                      'w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 shadow-xs',
                      msg.isError
                        ? 'bg-[#FEE2E2] text-[#B91C1C] dark:bg-[rgba(239,68,68,0.12)] dark:text-[#F87171] border border-red-500/20'
                        : 'bg-gradient-to-br from-[#1D4ED8] to-[#0F766E] text-white',
                    ].join(' ')}
                  >
                    {msg.isError ? <AlertTriangle size={15} /> : <MagaAiMark size={16} />}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div
                      className={[
                        'rounded-2xl rounded-tl-sm px-4 py-3.5 border shadow-2xs',
                        msg.isError
                          ? 'bg-[#FEE2E2]/80 dark:bg-[rgba(239,68,68,0.1)] border-red-300 dark:border-red-500/30 text-[#991B1B] dark:text-[#FCA5A5]'
                          : 'bg-[#F4F6F9] dark:bg-[#121215] border-[#CFD6E0] dark:border-[#27272A] text-[#0F172A] dark:text-[#E4E4E7]',
                      ].join(' ')}
                    >
                      {msg.isError ? (
                        <div className="flex flex-col gap-2.5 text-xs leading-relaxed">
                          <p>{msg.text}</p>
                          <button
                            type="button"
                            onClick={handleRetryLast}
                            className="self-start inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white/80 dark:bg-white/10 hover:bg-white dark:hover:bg-white/15 border border-red-300/60 dark:border-red-400/30 text-[11px] font-semibold cursor-pointer transition-colors"
                          >
                            <RotateCcw size={12} />
                            Retry query
                          </button>
                        </div>
                      ) : (
                        <MarkdownMessage content={msg.text} />
                      )}
                    </div>

                    {/* Source chips & quiet utility actions */}
                    <div className="mt-1.5 px-1 flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] text-[#64748B] dark:text-[#71717A]">
                          {msg.timestamp}
                        </span>
                        {!msg.isError && msg.toolsUsed && msg.toolsUsed.length > 0 && (
                          <>
                            <span className="text-[10px] text-[#94A3B8] dark:text-[#52525B]">·</span>
                            {msg.toolsUsed.map((t) => (
                              <span
                                key={t}
                                className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-[#E8EDF3] dark:bg-[#18181B] border border-[#CFD6E0] dark:border-[#27272A] text-[#475569] dark:text-[#A1A1AA]"
                              >
                                <Database size={9} className="opacity-70" />
                                {TOOL_LABELS[t] || t}
                              </span>
                            ))}
                          </>
                        )}
                      </div>

                      {!msg.isError && (
                        <button
                          type="button"
                          onClick={() => handleCopy(msg.id, msg.text)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-medium text-[#64748B] dark:text-[#71717A] hover:text-[#0F172A] dark:hover:text-[#FAFAFA] hover:bg-[#DDE3EC] dark:hover:bg-[#1F1F24] transition-colors cursor-pointer"
                          title="Copy response"
                        >
                          {copiedId === msg.id ? (
                            <>
                              <Check size={11} className="text-emerald-600 dark:text-emerald-400" />
                              <span className="text-emerald-700 dark:text-emerald-400">Copied</span>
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
                </div>
              );
            })}

            {/* Animated Thinking Indicator */}
            {isSending && (
              <div className="flex items-start gap-3 animate-in fade-in duration-150">
                <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#1D4ED8] to-[#0F766E] text-white flex items-center justify-center shrink-0 shadow-xs">
                  <Loader2 size={15} className="animate-spin" />
                </div>
                <div className="rounded-2xl rounded-tl-sm px-4 py-3 bg-[#F4F6F9] dark:bg-[#121215] border border-[#CFD6E0] dark:border-[#27272A] flex items-center gap-3 shadow-2xs">
                  <span className="inline-flex items-center gap-1" aria-hidden="true">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#1D4ED8] dark:bg-[#60A5FA] animate-bounce [animation-delay:-0.25s]" />
                    <span className="w-1.5 h-1.5 rounded-full bg-[#1D4ED8] dark:bg-[#60A5FA] animate-bounce [animation-delay:-0.12s]" />
                    <span className="w-1.5 h-1.5 rounded-full bg-[#1D4ED8] dark:bg-[#60A5FA] animate-bounce" />
                  </span>
                  <span className="text-xs font-medium text-[#475569] dark:text-[#A1A1AA]">
                    Analyzing live ERP data…
                  </span>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>
        )}
      </div>

      {/* ── Floating Pill Composer ─────────────────────────────────────────── */}
      <footer className="relative z-10 px-4 sm:px-6 pb-4 pt-2 shrink-0">
        <div className="max-w-3xl mx-auto">
          <div className="flex items-end gap-2 bg-[#F4F6F9] dark:bg-[#121215] border border-[#CFD6E0] dark:border-[#27272A] rounded-2xl p-2 pl-4 shadow-md focus-within:border-[#2563EB] dark:focus-within:border-[#3B82F6] focus-within:ring-2 focus-within:ring-blue-500/20 transition-all">
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              maxLength={2000}
              disabled={isSending || !isConfigured}
              placeholder={
                !isConfigured
                  ? 'Configure GEMINI_API_KEY in backend/.env to start…'
                  : 'Ask anything about attendance, OT, equipment, transfers…'
              }
              className="flex-1 bg-transparent resize-none py-1.5 text-[13.5px] text-[#0F172A] dark:text-[#FAFAFA] placeholder:text-[#64748B] dark:placeholder:text-[#71717A] focus:outline-none max-h-[148px] leading-relaxed disabled:opacity-60"
            />
            <button
              type="button"
              onClick={() => handleSend()}
              disabled={!input.trim() || isSending || !isConfigured}
              aria-label="Send message"
              className="w-9 h-9 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] dark:bg-[#2563EB] dark:hover:bg-[#3B82F6] text-white flex items-center justify-center shrink-0 shadow-xs transition-all active:scale-95 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
            >
              {isSending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
            </button>
          </div>

          <div className="mt-2 flex items-center justify-between text-[10px] text-[#64748B] dark:text-[#71717A] px-1.5">
            <span>Enter to send · Shift+Enter for new line</span>
            <span className="font-mono">
              {input.length > 1600 ? `${input.length}/2000 · ` : ''}
              {status?.model || 'gemini-2.5-flash'}
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
