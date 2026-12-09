import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Sparkles,
  ArrowUp,
  Database,
  ShieldCheck,
  History,
  Trash2,
  RefreshCw,
  Download,
  Printer,
  PanelLeftClose,
  PanelLeftOpen,
  AlertTriangle,
  CheckCircle2,
  Info,
  Lightbulb,
  Clock,
  Loader2,
  Plus,
  ChevronDown,
  ChevronUp,
  Square,
  LayoutGrid,
  X,
  Copy,
  Check,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  aiService,
  type AiDashboardProgressStep,
  type AiDashboardReport,
  type AiDashboardResponse,
  type AiStatusResponse,
  type AiTokenUsage,
} from '../features/ai/services/aiService';
import AiChartCard from '../features/ai/components/AiChartCard';
import AiReportTableCard from '../features/ai/components/AiReportTableCard';
import MarkdownMessage from '../features/ai/components/MarkdownMessage';
import { exportAiReportToExcel } from '../features/ai/components/AiReportExcelExport';

interface DashboardTurn {
  id: string;
  prompt: string;
  createdAt: string;
  durationSec?: number;
  mode: 'chat' | 'report';
  chatReply?: string;
  report?: AiDashboardReport;
  toolsUsed: string[];
  steps?: AiDashboardProgressStep[];
  tokenUsage?: AiTokenUsage;
}

interface SavedDashboardSession {
  id: string;
  title: string;
  updatedAt: string;
  projectName?: string;
  turns: DashboardTurn[];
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

const KPI_TONE_STYLES = {
  emerald: {
    bar: 'bg-emerald-500',
    border: 'border-emerald-200/80 dark:border-emerald-500/30',
  },
  blue: {
    bar: 'bg-blue-500',
    border: 'border-blue-200/80 dark:border-blue-500/30',
  },
  amber: {
    bar: 'bg-amber-500',
    border: 'border-amber-200/80 dark:border-amber-500/30',
  },
  violet: {
    bar: 'bg-violet-500',
    border: 'border-violet-200/80 dark:border-violet-500/30',
  },
  slate: {
    bar: 'bg-slate-600 dark:bg-zinc-500',
    border: 'border-slate-200 dark:border-obsidian-700',
  },
} as const;

const ADMIN_TEMPLATES = [
  {
    label: 'Supervisor Activity & Output',
    prompt:
      'Summarize work & activity hours recorded by each supervisor this month, comparing normal hours, OT hours, and top activity codes.',
  },
  {
    label: 'Labor & Overtime Analysis',
    prompt:
      'Analyze labor normal hours vs overtime hours across statuses and day types, and highlight top OT employees.',
  },
  {
    label: 'Equipment Utilization & Fuel',
    prompt:
      'Build an equipment daily log dashboard showing working hours, idle hours, breakdown hours, and fuel consumption by equipment.',
  },
  {
    label: 'Approval & Workforce Overview',
    prompt:
      'Give an executive overview of active employees by trade type, operators vs general labor, and daily sheet approval statuses.',
  },
];

const SUPER_ADMIN_TEMPLATES = [
  {
    label: 'Cross-Project Executive Summary',
    prompt:
      'Compare all active projects by employee headcount, equipment count, daily sheets, and recorded normal vs OT hours.',
  },
  {
    label: 'Supervisor Activity Across Sites',
    prompt:
      'Analyze supervisor activity output, labor hours, OT hours, and equipment logs across projects.',
  },
  {
    label: 'Equipment Fleet & Fuel Report',
    prompt:
      'Generate a fleet performance dashboard comparing working, idle, breakdown hours, and fuel liters across equipment.',
  },
  {
    label: 'Transfers & Partner Mix',
    prompt:
      'Summarize active employee & equipment transfers along with business partner workforce distribution.',
  },
];

function mergeStep(
  prev: AiDashboardProgressStep[],
  incoming: AiDashboardProgressStep
): AiDashboardProgressStep[] {
  const idx = prev.findIndex((s) => s.id === incoming.id);
  if (idx >= 0) {
    const next = [...prev];
    next[idx] = incoming;
    return next;
  }
  return [...prev, incoming];
}

function loadSessionsFromStorage(storageKey: string): SavedDashboardSession[] {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item): SavedDashboardSession | null => {
        if (!item || typeof item !== 'object') return null;
        if (Array.isArray(item.turns)) {
          return item as SavedDashboardSession;
        }
        // Migrate legacy single-report entry cleanly
        if (item.report && item.id && item.prompt) {
          return {
            id: String(item.id),
            title: String(item.report.title || item.prompt.slice(0, 48)),
            updatedAt: String(item.generatedAt || new Date().toISOString()),
            projectName: item.projectName,
            turns: [
              {
                id: `${item.id}_t0`,
                prompt: String(item.prompt),
                createdAt: String(item.generatedAt || new Date().toISOString()),
                durationSec: item.durationSec,
                mode: 'report',
                report: item.report,
                toolsUsed: Array.isArray(item.toolsUsed) ? item.toolsUsed : [],
                steps: Array.isArray(item.steps) ? item.steps : undefined,
              },
            ],
          };
        }
        return null;
      })
      .filter((s): s is SavedDashboardSession => Boolean(s));
  } catch {
    return [];
  }
}

/**
 * Builds a token-safe compact history (max 3 recent turns = 6 messages, <= 800 chars each).
 * Never sends raw chart points or full 50-row tables back to the model.
 */
function buildCompactHistory(
  turns: DashboardTurn[]
): Array<{ role: 'user' | 'model'; text: string }> {
  const recent = turns.slice(-3);
  const messages: Array<{ role: 'user' | 'model'; text: string }> = [];

  for (const t of recent) {
    messages.push({ role: 'user', text: t.prompt.slice(0, 600) });

    if (t.mode === 'chat' && t.chatReply) {
      messages.push({ role: 'model', text: t.chatReply.slice(0, 800) });
    } else if (t.report) {
      const kpiText = t.report.kpis
        .slice(0, 4)
        .map((k) => `${k.label}: ${k.value}`)
        .join(', ');
      const tableNames = t.report.tables.map((tbl) => tbl.title).join(', ');
      const summary = [
        `Report: ${t.report.title}.`,
        t.report.executiveSummary,
        kpiText ? `KPIs: ${kpiText}.` : '',
        tableNames ? `Tables: ${tableNames}.` : '',
      ]
        .filter(Boolean)
        .join(' ')
        .slice(0, 800);
      messages.push({ role: 'model', text: summary });
    }
  }

  return messages;
}

export default function AiDashboardPage() {
  const location = useLocation();
  const { user, tenantName } = useAuth();
  const isSA = location.pathname.startsWith('/super-admin');
  const theme = isSA ? 'super_admin' : 'admin';

  const storageKey = useMemo(
    () => `maga_ai_dashboard_history_${user?.id || 'anon'}_${user?.tenantId || 'global'}_${theme}`,
    [user?.id, user?.tenantId, theme]
  );

  const [sessions, setSessions] = useState<SavedDashboardSession[]>(() =>
    loadSessionsFromStorage(storageKey)
  );
  const [activeSessionId, setActiveSessionId] = useState<string | null>(() => {
    const loaded = loadSessionsFromStorage(storageKey);
    return loaded[0]?.id ?? null;
  });

  const [prompt, setPrompt] = useState('');
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [liveSteps, setLiveSteps] = useState<AiDashboardProgressStep[]>([]);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [liveStepsExpanded, setLiveStepsExpanded] = useState(true);
  const [expandedStepTurns, setExpandedStepTurns] = useState<Record<string, boolean>>({});
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [status, setStatus] = useState<AiStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [exportingTurnId, setExportingTurnId] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const threadEndRef = useRef<HTMLDivElement>(null);
  const templatesMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const loaded = loadSessionsFromStorage(storageKey);
    setSessions(loaded);
    setActiveSessionId(loaded[0]?.id ?? null);
  }, [storageKey]);

  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(sessions.slice(0, 12)));
    } catch {
      // Ignore storage quota issues
    }
  }, [sessions, storageKey]);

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

  useEffect(() => {
    if (!isGenerating) return;
    const startedAt = Date.now();
    setElapsedSec(0);
    const id = window.setInterval(() => {
      setElapsedSec(Number(((Date.now() - startedAt) / 1000).toFixed(1)));
    }, 200);
    return () => window.clearInterval(id);
  }, [isGenerating]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [prompt]);

  useEffect(() => {
    if (!templatesOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (templatesMenuRef.current && !templatesMenuRef.current.contains(e.target as Node)) {
        setTemplatesOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [templatesOpen]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? null,
    [sessions, activeSessionId]
  );

  const latestReportTurn = useMemo(() => {
    if (!activeSession) return null;
    for (let i = activeSession.turns.length - 1; i >= 0; i -= 1) {
      if (activeSession.turns[i].mode === 'report' && activeSession.turns[i].report) {
        return activeSession.turns[i];
      }
    }
    return null;
  }, [activeSession]);

  useEffect(() => {
    if (isGenerating || activeSession?.turns.length) {
      threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [isGenerating, activeSession?.turns.length]);

  const templates = isSA ? SUPER_ADMIN_TEMPLATES : ADMIN_TEMPLATES;
  const scopeLabel =
    status?.projectName || (isSA ? 'All Projects' : tenantName || 'Active Project');
  const firstName = (user?.fullName || user?.username)?.trim().split(/\s+/)[0] || '';

  const handleNewReport = () => {
    if (isGenerating) return;
    setActiveSessionId(null);
    setPendingPrompt(null);
    setErrorMsg(null);
    setLiveSteps([]);
    setSidebarOpen(false);
    textareaRef.current?.focus();
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleGenerate = async (overridePrompt?: string, forceNewSession = false) => {
    const cleanPrompt = (overridePrompt ?? prompt).trim();
    if (!cleanPrompt || isGenerating) return;
    if (status && !status.configured) return;

    const controller = new AbortController();
    abortRef.current = controller;
    const startedAt = Date.now();

    const targetSession = forceNewSession ? null : activeSession;
    const compactHistory = targetSession ? buildCompactHistory(targetSession.turns) : [];

    setErrorMsg(null);
    setTemplatesOpen(false);
    setSidebarOpen(false);
    setPendingPrompt(cleanPrompt);
    setLiveSteps([
      {
        id: 'connect',
        label: 'Starting request',
        detail: scopeLabel,
        status: 'active',
      },
    ]);
    setLiveStepsExpanded(true);
    setIsGenerating(true);
    if (!overridePrompt) setPrompt('');

    try {
      const res: AiDashboardResponse = await aiService.generateDashboardStream(
        cleanPrompt,
        (step) => {
          setLiveSteps((prev) => {
            const cleaned = prev.map((s) =>
              s.id === 'connect' && s.status === 'active'
                ? { ...s, status: 'done' as const }
                : s
            );
            return mergeStep(cleaned, step);
          });
        },
        controller.signal,
        compactHistory
      );

      const durationSec = Number(((Date.now() - startedAt) / 1000).toFixed(1));
      const newTurn: DashboardTurn = {
        id: `turn_${Date.now()}`,
        prompt: cleanPrompt,
        createdAt: res.generatedAt || new Date().toISOString(),
        durationSec,
        mode: res.mode || (res.report ? 'report' : 'chat'),
        chatReply: res.chatReply,
        report: res.report,
        toolsUsed: res.toolsUsed || [],
        steps: res.steps && res.steps.length > 0 ? res.steps : undefined,
        tokenUsage: res.tokenUsage,
      };

      const titleCandidate =
        res.report?.title || cleanPrompt.slice(0, 46) + (cleanPrompt.length > 46 ? '…' : '');

      if (targetSession) {
        setSessions((prev) => {
          const updated = prev.map((s) =>
            s.id === targetSession.id
              ? {
                  ...s,
                  title:
                    s.turns.length === 0 || (res.report?.title && s.turns.every((t) => t.mode === 'chat'))
                      ? titleCandidate
                      : s.title,
                  updatedAt: newTurn.createdAt,
                  turns: [...s.turns, newTurn],
                }
              : s
          );
          const target = updated.find((s) => s.id === targetSession.id);
          return target ? [target, ...updated.filter((s) => s.id !== targetSession.id)] : updated;
        });
      } else {
        const newSession: SavedDashboardSession = {
          id: `sess_${Date.now()}`,
          title: titleCandidate,
          updatedAt: newTurn.createdAt,
          projectName: res.projectName,
          turns: [newTurn],
        };
        setSessions((prev) => [newSession, ...prev].slice(0, 12));
        setActiveSessionId(newSession.id);
      }

      setPendingPrompt(null);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setErrorMsg('Stopped.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to process AI request.');
      }
    } finally {
      abortRef.current = null;
      setIsGenerating(false);
    }
  };

  const handleDeleteSession = (id: string) => {
    setSessions((prev) => {
      const next = prev.filter((item) => item.id !== id);
      if (activeSessionId === id) {
        setActiveSessionId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  const handleExportExcel = async (turn: DashboardTurn) => {
    if (!turn.report || exportingTurnId) return;
    setExportingTurnId(turn.id);
    try {
      await exportAiReportToExcel(turn.report, scopeLabel);
    } finally {
      setExportingTurnId(null);
    }
  };

  const handleCopyText = async (turnId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTurnId(turnId);
      setTimeout(() => setCopiedTurnId((curr) => (curr === turnId ? null : curr)), 1800);
    } catch {
      // Ignore clipboard errors
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleGenerate();
    }
  };

  const activeStep = useMemo(
    () => [...liveSteps].reverse().find((s) => s.status === 'active') ?? liveSteps[liveSteps.length - 1],
    [liveSteps]
  );

  const sendBtnClass = isSA
    ? 'bg-gradient-to-r from-[#1A0A2E] to-[#311457] dark:from-[#C9A84C] dark:to-[#b08d32] hover:opacity-95 text-white dark:text-[#130820]'
    : 'bg-emerald-600 dark:bg-blue-600 hover:bg-emerald-700 dark:hover:bg-blue-500 text-white';

  const greetingGradient = isSA
    ? 'from-violet-600 via-fuchsia-500 to-amber-500 dark:from-[#E8CD7E] dark:via-violet-300 dark:to-amber-200'
    : 'from-emerald-600 via-teal-500 to-blue-600 dark:from-blue-400 dark:via-cyan-300 dark:to-emerald-400';

  const sidebarContent = (
    <div className="flex flex-col h-full min-h-0 bg-slate-50/90 dark:bg-obsidian-900 border-r border-slate-200 dark:border-obsidian-700">
      <div className="p-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={handleNewReport}
          disabled={isGenerating}
          className="flex-1 min-h-[40px] px-3.5 py-2 rounded-full bg-white dark:bg-obsidian-850 hover:bg-slate-100 dark:hover:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 shadow-sm text-xs font-semibold text-slate-800 dark:text-zinc-100 inline-flex items-center gap-2 transition-colors disabled:opacity-50"
        >
          <Plus size={15} className={isSA ? 'text-[#C9A84C]' : 'text-emerald-600 dark:text-blue-400'} />
          <span>New report</span>
        </button>

        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          className="lg:hidden w-9 h-9 rounded-full flex items-center justify-center text-slate-500 dark:text-zinc-400 hover:bg-slate-200/70 dark:hover:bg-obsidian-800"
          aria-label="Close sidebar"
        >
          <X size={16} />
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-3 pb-4 space-y-5">
        <div>
          <p className="px-2 text-[11px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mb-1.5">
            Quick Templates
          </p>
          <div className="space-y-1">
            {templates.map((tpl) => (
              <button
                key={tpl.label}
                type="button"
                disabled={isGenerating || Boolean(status && !status.configured)}
                onClick={() => handleGenerate(tpl.prompt, true)}
                className="w-full min-h-[38px] text-left px-3 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-zinc-200 hover:bg-white dark:hover:bg-obsidian-800 border border-transparent hover:border-slate-200 dark:hover:border-obsidian-700 transition-all truncate disabled:opacity-50"
              >
                {tpl.label}
              </button>
            ))}
          </div>
        </div>

        {sessions.length > 0 && (
          <div>
            <div className="px-2 flex items-center justify-between mb-1.5">
              <p className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider flex items-center gap-1.5">
                <History size={11} />
                <span>Recent</span>
              </p>
              <button
                type="button"
                onClick={() => {
                  setSessions([]);
                  setActiveSessionId(null);
                  setPendingPrompt(null);
                }}
                className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 hover:text-red-600 dark:hover:text-red-400 transition-colors"
              >
                Clear
              </button>
            </div>

            <div className="space-y-1">
              {sessions.map((item) => {
                const isActive = activeSession?.id === item.id;
                return (
                  <div
                    key={item.id}
                    className={[
                      'group rounded-xl px-2.5 py-2 flex items-center justify-between gap-2 transition-colors',
                      isActive
                        ? isSA
                          ? 'bg-violet-500/12 dark:bg-violet-500/15 text-slate-900 dark:text-zinc-50'
                          : 'bg-blue-50 dark:bg-blue-500/15 text-slate-900 dark:text-zinc-50'
                        : 'hover:bg-white dark:hover:bg-obsidian-800 text-slate-700 dark:text-zinc-300',
                    ].join(' ')}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (isGenerating) return;
                        setActiveSessionId(item.id);
                        setPendingPrompt(null);
                        setErrorMsg(null);
                        setSidebarOpen(false);
                      }}
                      className="flex-1 min-w-0 text-left focus:outline-none"
                    >
                      <p className="text-xs font-medium truncate">{item.title}</p>
                      <p className="text-[10px] text-slate-500 dark:text-zinc-500 mt-0.5 flex items-center gap-1">
                        <Clock size={9} />
                        {new Date(item.updatedAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                        {item.turns.length > 1 ? ` · ${item.turns.length} turns` : ''}
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeleteSession(item.id)}
                      aria-label={`Remove ${item.title}`}
                      className="opacity-70 lg:opacity-0 lg:group-hover:opacity-100 p-1 rounded-lg text-slate-400 dark:text-zinc-500 hover:text-red-600 dark:hover:text-red-400 transition-all flex-shrink-0"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );

  const hasContent = Boolean(activeSession?.turns.length || isGenerating || errorMsg);

  return (
    <div className="flex-1 h-full min-h-0 flex bg-slate-50 dark:bg-obsidian-950 overflow-hidden print:block print:h-auto print:overflow-visible print:bg-white">
      {!desktopSidebarCollapsed && (
        <aside
          className="hidden lg:block w-[272px] flex-shrink-0 h-full min-h-0 print:hidden"
          aria-label="Report History & Templates"
        >
          {sidebarContent}
        </aside>
      )}

      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex print:hidden">
          <div
            className="fixed inset-0 bg-slate-950/45 backdrop-blur-[1px]"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[280px] max-w-[85vw] h-full shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      <div className="flex-1 min-w-0 h-full min-h-0 flex flex-col print:block print:h-auto">
        {/* Sticky Top Bar */}
        <header className="h-14 px-3 sm:px-5 border-b border-slate-200/80 dark:border-obsidian-700/80 bg-white/85 dark:bg-obsidian-900/85 backdrop-blur-md flex items-center justify-between gap-3 flex-shrink-0 print:hidden">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden w-9 h-9 rounded-xl flex items-center justify-center text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-obsidian-800 transition-colors"
              aria-label="Open report sidebar"
            >
              <PanelLeftOpen size={18} />
            </button>

            <button
              type="button"
              onClick={() => setDesktopSidebarCollapsed((prev) => !prev)}
              className="hidden lg:flex w-9 h-9 rounded-xl items-center justify-center text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-obsidian-800 transition-colors"
              title={desktopSidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}
              aria-label={desktopSidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}
            >
              {desktopSidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            </button>

            <div className="flex items-center gap-2 min-w-0">
              <Sparkles
                size={17}
                className={isSA ? 'text-[#C9A84C] flex-shrink-0' : 'text-emerald-600 dark:text-blue-400 flex-shrink-0'}
              />
              <h1 className="text-sm font-semibold text-slate-900 dark:text-zinc-50 truncate">
                Mäga AI Reports
              </h1>
              <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 text-slate-600 dark:text-zinc-300 truncate max-w-[210px]">
                <Database size={10} className="flex-shrink-0" />
                <span className="truncate">{scopeLabel}</span>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-shrink-0">
            {latestReportTurn && !isGenerating ? (
              <>
                <button
                  type="button"
                  onClick={() => handleExportExcel(latestReportTurn)}
                  disabled={exportingTurnId === latestReportTurn.id}
                  className="min-h-[36px] px-2.5 py-1.5 rounded-xl bg-white dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 text-xs font-medium text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-obsidian-800 inline-flex items-center gap-1.5 transition-colors"
                  title="Export latest report to Excel"
                >
                  <Download size={13} />
                  <span className="hidden sm:inline">
                    {exportingTurnId === latestReportTurn.id ? 'Exporting...' : 'Excel'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="min-h-[36px] px-2.5 py-1.5 rounded-xl bg-white dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 text-xs font-medium text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-obsidian-800 inline-flex items-center gap-1.5 transition-colors"
                  title="Print / Save PDF"
                >
                  <Printer size={13} />
                </button>
              </>
            ) : (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-1 rounded-full border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 text-slate-600 dark:text-zinc-300">
                <ShieldCheck size={11} className="text-emerald-600 dark:text-emerald-400" />
                Read-Only
              </span>
            )}
          </div>
        </header>

        {/* Scrollable Content Stream */}
        <main className="flex-1 min-h-0 overflow-y-auto print:overflow-visible">
          {!statusLoading && status && !status.configured && (
            <div className="max-w-3xl mx-auto px-4 pt-4">
              <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
                <AlertTriangle size={15} className="text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
                <p>
                  Add <code className="px-1 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 font-mono">GEMINI_API_KEY</code> to{' '}
                  <code className="px-1 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 font-mono">backend/.env</code> to enable AI reports.
                </p>
              </div>
            </div>
          )}

          {!hasContent ? (
            /* ── Gemini-style Minimal Welcome State ── */
            <div className="h-full min-h-[260px] flex flex-col items-center justify-center px-4 text-center">
              <div
                className={[
                  'w-12 h-12 rounded-2xl flex items-center justify-center mb-4 border shadow-sm',
                  isSA
                    ? 'bg-violet-50 dark:bg-violet-500/15 border-violet-200 dark:border-violet-500/30 text-violet-700 dark:text-[#E8CD7E]'
                    : 'bg-emerald-50 dark:bg-blue-500/15 border-emerald-200 dark:border-blue-500/30 text-emerald-700 dark:text-blue-400',
                ].join(' ')}
              >
                <Sparkles size={22} />
              </div>
              <h2
                className={`text-2xl sm:text-3xl font-bold tracking-tight bg-gradient-to-r ${greetingGradient} bg-clip-text text-transparent`}
              >
                {firstName ? `Hello, ${firstName}` : 'Welcome to AI Reports'}
              </h2>
              <span className={`text-s sm:text-m font-bold tracking-tight bg-gradient-to-r ${greetingGradient} bg-clip-text text-transparent`}>
                  Ask Mäga AI about your ERP data
              </span>
              <p className="text-s text-slate-600 dark:text-zinc-400 mt-2">
                Ask for a report, table, or insight below.
              </p>
            </div>
          ) : (
            /* ── Multi-Turn Gemini Thread ── */
            <div className="max-w-4xl mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-7">
              {activeSession?.turns.map((turn, turnIndex) => {
                const isLatestTurn = turnIndex === activeSession.turns.length - 1;
                const isStepsOpen = Boolean(expandedStepTurns[turn.id]);

                return (
                  <div key={turn.id} className="space-y-4">
                    {/* User Prompt Bubble */}
                    <div className="flex justify-end print:hidden">
                      <div className="max-w-[85%] sm:max-w-2xl rounded-2xl rounded-tr-sm px-4 py-2.5 bg-slate-200/80 dark:bg-obsidian-800 border border-slate-300/60 dark:border-obsidian-700 text-[13px] text-slate-900 dark:text-zinc-100 leading-relaxed">
                        {turn.prompt}
                      </div>
                    </div>

                    {/* AI Response Turn */}
                    <div className="flex items-start gap-3">
                      <div
                        className={[
                          'w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 border print:hidden',
                          isSA
                            ? 'bg-violet-50 dark:bg-violet-500/15 border-violet-200 dark:border-violet-500/30 text-violet-700 dark:text-[#E8CD7E]'
                            : 'bg-emerald-50 dark:bg-blue-500/15 border-emerald-200 dark:border-blue-500/30 text-emerald-700 dark:text-blue-400',
                        ].join(' ')}
                      >
                        <Sparkles size={15} />
                      </div>

                      <div className="flex-1 min-w-0 space-y-4">
                        {/* Collapsible Transparency Activity Steps */}
                        {turn.steps && turn.steps.length > 0 && (
                          <div className="rounded-2xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 overflow-hidden print:hidden">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedStepTurns((prev) => ({
                                  ...prev,
                                  [turn.id]: !prev[turn.id],
                                }))
                              }
                              className="w-full px-4 py-2 flex items-center justify-between gap-3 text-left hover:bg-slate-50/80 dark:hover:bg-obsidian-850/80 transition-colors"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <CheckCircle2
                                  size={14}
                                  className="text-emerald-600 dark:text-emerald-400 flex-shrink-0"
                                />
                                <span className="text-xs font-medium text-slate-700 dark:text-zinc-200 truncate">
                                  Completed in {turn.steps.length} steps
                                </span>
                                {turn.durationSec !== undefined && (
                                  <span className="text-[11px] text-slate-500 dark:text-zinc-400 tabular-nums">
                                    · {turn.durationSec}s
                                  </span>
                                )}
                              </div>
                              <span className="text-slate-400 dark:text-zinc-500 flex-shrink-0">
                                {isStepsOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                              </span>
                            </button>

                            {isStepsOpen && (
                              <div className="px-4 pb-3 pt-1.5 border-t border-slate-100 dark:border-obsidian-800 space-y-2">
                                {turn.steps.map((step, idx) => {
                                  const isLast = idx === turn.steps!.length - 1;
                                  return (
                                    <div key={step.id} className="flex items-start gap-2.5 relative">
                                      {!isLast && (
                                        <span
                                          className="absolute left-[7px] top-4 bottom-[-10px] w-px bg-slate-200 dark:bg-obsidian-700"
                                          aria-hidden="true"
                                        />
                                      )}
                                      <span className="mt-0.5 flex-shrink-0 bg-white dark:bg-obsidian-900 relative z-10">
                                        {step.status === 'error' ? (
                                          <AlertTriangle size={14} className="text-red-500" />
                                        ) : (
                                          <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400" />
                                        )}
                                      </span>
                                      <div className="min-w-0 flex-1 flex items-center justify-between gap-2 flex-wrap">
                                        <span className="text-xs text-slate-600 dark:text-zinc-300">
                                          {step.label}
                                        </span>
                                        {step.detail && (
                                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-obsidian-850 text-slate-600 dark:text-zinc-400 truncate max-w-[260px]">
                                            {step.detail}
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}

                                {turn.tokenUsage && turn.tokenUsage.totalTokens > 0 && (
                                  <div className="pt-1.5 mt-1 border-t border-slate-100 dark:border-obsidian-800 flex items-center justify-between text-[11px] text-slate-500 dark:text-zinc-400">
                                    <span>Token usage</span>
                                    <span className="tabular-nums">
                                      {turn.tokenUsage.promptTokens.toLocaleString()} in ·{' '}
                                      {turn.tokenUsage.outputTokens.toLocaleString()} out (
                                      {turn.tokenUsage.totalTokens.toLocaleString()} total)
                                    </span>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {/* CHAT / NARRATIVE RESPONSE MODE */}
                        {turn.mode === 'chat' && turn.chatReply && (
                          <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200/90 dark:border-obsidian-700 shadow-sm p-4 sm:p-5 space-y-3">
                            <MarkdownMessage content={turn.chatReply} />

                            <div className="pt-2 border-t border-slate-100 dark:border-obsidian-800 flex items-center justify-between gap-2 flex-wrap print:hidden">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {turn.toolsUsed.map((tool) => (
                                  <span
                                    key={tool}
                                    className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300 border border-slate-200/80 dark:border-obsidian-700"
                                  >
                                    {TOOL_LABELS[tool] || tool}
                                  </span>
                                ))}
                              </div>

                              <button
                                type="button"
                                onClick={() => handleCopyText(turn.id, turn.chatReply || '')}
                                className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-100 transition-colors"
                              >
                                {copiedTurnId === turn.id ? (
                                  <>
                                    <Check size={12} className="text-emerald-600 dark:text-emerald-400" />
                                    <span className="text-emerald-600 dark:text-emerald-400">Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy size={12} />
                                    <span>Copy</span>
                                  </>
                                )}
                              </button>
                            </div>
                          </div>
                        )}

                        {/* STRUCTURED REPORT / TABLE / DASHBOARD MODE */}
                        {turn.mode === 'report' && turn.report && (
                          <div className="space-y-4">
                            <section className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200/90 dark:border-obsidian-700 shadow-sm p-4 sm:p-5 space-y-3">
                              <div className="flex items-start justify-between gap-3 flex-wrap">
                                <div className="min-w-0">
                                  <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-zinc-50 leading-snug">
                                    {turn.report.title}
                                  </h2>
                                  {turn.toolsUsed.length > 0 && (
                                    <div className="flex items-center gap-1.5 flex-wrap mt-2">
                                      {turn.toolsUsed.map((tool) => (
                                        <span
                                          key={tool}
                                          className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300 border border-slate-200/80 dark:border-obsidian-700"
                                        >
                                          {TOOL_LABELS[tool] || tool}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </div>

                                <div className="flex items-center gap-1.5 flex-shrink-0 print:hidden">
                                  <button
                                    type="button"
                                    onClick={() => handleGenerate(turn.prompt)}
                                    disabled={isGenerating}
                                    className="min-h-[32px] px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 text-[11px] font-medium text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-obsidian-800 inline-flex items-center gap-1 transition-colors disabled:opacity-50"
                                    title="Re-run this report"
                                  >
                                    <RefreshCw size={12} />
                                    <span>Refresh</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleExportExcel(turn)}
                                    disabled={exportingTurnId === turn.id}
                                    className="min-h-[32px] px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 text-[11px] font-medium text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-obsidian-800 inline-flex items-center gap-1 transition-colors"
                                    title="Export Excel"
                                  >
                                    <Download size={12} />
                                    <span>{exportingTurnId === turn.id ? '...' : 'Excel'}</span>
                                  </button>
                                </div>
                              </div>

                              {turn.report.executiveSummary && (
                                <div className="flex items-start gap-2 text-[13px] text-slate-700 dark:text-zinc-200 leading-relaxed">
                                  <Lightbulb
                                    size={15}
                                    className={`flex-shrink-0 mt-0.5 ${
                                      isSA ? 'text-[#C9A84C]' : 'text-emerald-600 dark:text-blue-400'
                                    }`}
                                  />
                                  <p>{turn.report.executiveSummary}</p>
                                </div>
                              )}

                              {turn.report.insights.length > 0 && (
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1">
                                  {turn.report.insights.map((ins, idx) => {
                                    const style =
                                      ins.type === 'positive'
                                        ? 'bg-emerald-50/70 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-900 dark:text-emerald-200'
                                        : ins.type === 'warning'
                                        ? 'bg-amber-50/70 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30 text-amber-950 dark:text-amber-200'
                                        : 'bg-blue-50/70 dark:bg-blue-500/10 border-blue-200 dark:border-blue-500/30 text-blue-950 dark:text-blue-200';
                                    const Icon =
                                      ins.type === 'positive'
                                        ? CheckCircle2
                                        : ins.type === 'warning'
                                        ? AlertTriangle
                                        : Info;
                                    const iconColor =
                                      ins.type === 'positive'
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : ins.type === 'warning'
                                        ? 'text-amber-600 dark:text-amber-400'
                                        : 'text-blue-600 dark:text-blue-400';
                                    return (
                                      <div
                                        key={idx}
                                        className={`p-2.5 rounded-xl border text-xs leading-relaxed flex items-start gap-2 ${style}`}
                                      >
                                        <Icon size={14} className={`flex-shrink-0 mt-0.5 ${iconColor}`} />
                                        <span>{ins.text}</span>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </section>

                            {turn.report.kpis.length > 0 && (
                              <section
                                className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5"
                                aria-label="Key Performance Indicators"
                              >
                                {turn.report.kpis.map((kpi, idx) => {
                                  const tone = KPI_TONE_STYLES[kpi.tone] || KPI_TONE_STYLES.slate;
                                  return (
                                    <div
                                      key={idx}
                                      className={`relative overflow-hidden bg-white dark:bg-obsidian-900 rounded-2xl border ${tone.border} shadow-sm p-4`}
                                    >
                                      <div className={`absolute top-0 inset-x-0 h-1 ${tone.bar}`} />
                                      <p className="text-[11px] font-bold text-slate-600 dark:text-zinc-400 uppercase tracking-wider">
                                        {kpi.label}
                                      </p>
                                      <p className="text-2xl font-bold text-slate-900 dark:text-zinc-50 tabular-nums mt-1.5 leading-tight">
                                        {kpi.value}
                                      </p>
                                      {kpi.subtitle && (
                                        <p className="text-xs text-slate-600 dark:text-zinc-400 mt-1 leading-snug">
                                          {kpi.subtitle}
                                        </p>
                                      )}
                                    </div>
                                  );
                                })}
                              </section>
                            )}

                            {turn.report.charts.length > 0 && (
                              <div
                                className={[
                                  'grid gap-4',
                                  turn.report.charts.length === 1
                                    ? 'grid-cols-1'
                                    : 'grid-cols-1 xl:grid-cols-2',
                                ].join(' ')}
                              >
                                {turn.report.charts.map((chart, idx) => (
                                  <AiChartCard key={`${turn.id}-chart-${idx}`} chart={chart} theme={theme} />
                                ))}
                              </div>
                            )}

                            {turn.report.tables.length > 0 && (
                              <div className="space-y-4">
                                {turn.report.tables.map((tbl, idx) => (
                                  <AiReportTableCard key={`${turn.id}-tbl-${idx}`} table={tbl} />
                                ))}
                              </div>
                            )}

                            {isLatestTurn && !isGenerating && turn.report.followUpPrompts.length > 0 && (
                              <div className="flex flex-wrap items-center gap-2 pt-1 print:hidden">
                                <span className="text-xs font-medium text-slate-500 dark:text-zinc-400 mr-1">
                                  Follow-up:
                                </span>
                                {turn.report.followUpPrompts.map((fp) => (
                                  <button
                                    key={fp}
                                    type="button"
                                    onClick={() => handleGenerate(fp)}
                                    className="min-h-[36px] px-3 py-1.5 rounded-full bg-white dark:bg-obsidian-900 hover:bg-slate-100 dark:hover:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 text-xs font-medium text-slate-700 dark:text-zinc-200 inline-flex items-center gap-1.5 transition-colors"
                                  >
                                    <Sparkles
                                      size={11}
                                      className={isSA ? 'text-[#C9A84C]' : 'text-emerald-600 dark:text-blue-400'}
                                    />
                                    <span>{fp}</span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Pending / Streaming Current Turn */}
              {(isGenerating || errorMsg) && pendingPrompt && (
                <div className="space-y-4">
                  <div className="flex justify-end print:hidden">
                    <div className="max-w-[85%] sm:max-w-2xl rounded-2xl rounded-tr-sm px-4 py-2.5 bg-slate-200/80 dark:bg-obsidian-800 border border-slate-300/60 dark:border-obsidian-700 text-[13px] text-slate-900 dark:text-zinc-100 leading-relaxed">
                      {pendingPrompt}
                    </div>
                  </div>

                  <div className="flex items-start gap-3">
                    <div
                      className={[
                        'w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 border print:hidden',
                        isSA
                          ? 'bg-violet-50 dark:bg-violet-500/15 border-violet-200 dark:border-violet-500/30 text-violet-700 dark:text-[#E8CD7E]'
                          : 'bg-emerald-50 dark:bg-blue-500/15 border-emerald-200 dark:border-blue-500/30 text-emerald-700 dark:text-blue-400',
                      ].join(' ')}
                    >
                      <Sparkles size={15} className={isGenerating ? 'animate-pulse' : ''} />
                    </div>

                    <div className="flex-1 min-w-0 space-y-4">
                      {liveSteps.length > 0 && (
                        <div
                          className="rounded-2xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 overflow-hidden print:hidden"
                          aria-live="polite"
                        >
                          <button
                            type="button"
                            onClick={() => setLiveStepsExpanded((prev) => !prev)}
                            className="w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/80 dark:hover:bg-obsidian-850/80 transition-colors"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {isGenerating ? (
                                <Loader2
                                  size={15}
                                  className={`animate-spin flex-shrink-0 ${
                                    isSA ? 'text-[#C9A84C]' : 'text-emerald-600 dark:text-blue-400'
                                  }`}
                                />
                              ) : (
                                <AlertTriangle size={15} className="text-amber-500 flex-shrink-0" />
                              )}
                              <span className="text-xs font-semibold text-slate-800 dark:text-zinc-100 truncate">
                                {isGenerating
                                  ? activeStep?.label || 'Working...'
                                  : 'Activity log'}
                              </span>
                              {isGenerating && (
                                <span className="text-[11px] text-slate-500 dark:text-zinc-400 tabular-nums flex-shrink-0">
                                  {elapsedSec.toFixed(1)}s
                                </span>
                              )}
                            </div>
                            <span className="text-slate-400 dark:text-zinc-500 flex-shrink-0">
                              {liveStepsExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                            </span>
                          </button>

                          {liveStepsExpanded && (
                            <div className="px-4 pb-3 pt-1 border-t border-slate-100 dark:border-obsidian-800 space-y-2">
                              {liveSteps.map((step, idx) => {
                                const isLast = idx === liveSteps.length - 1;
                                return (
                                  <div key={step.id} className="flex items-start gap-2.5 relative">
                                    {!isLast && (
                                      <span
                                        className="absolute left-[7px] top-4 bottom-[-10px] w-px bg-slate-200 dark:bg-obsidian-700"
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span className="mt-0.5 flex-shrink-0 bg-white dark:bg-obsidian-900 relative z-10">
                                      {step.status === 'active' ? (
                                        <Loader2
                                          size={14}
                                          className={`animate-spin ${
                                            isSA ? 'text-[#C9A84C]' : 'text-emerald-600 dark:text-blue-400'
                                          }`}
                                        />
                                      ) : step.status === 'error' ? (
                                        <AlertTriangle size={14} className="text-red-500" />
                                      ) : (
                                        <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400" />
                                      )}
                                    </span>
                                    <div className="min-w-0 flex-1 flex items-center justify-between gap-2 flex-wrap">
                                      <span
                                        className={[
                                          'text-xs',
                                          step.status === 'active'
                                            ? 'font-semibold text-slate-900 dark:text-zinc-50'
                                            : step.status === 'error'
                                            ? 'text-red-700 dark:text-red-300'
                                            : 'text-slate-600 dark:text-zinc-300',
                                        ].join(' ')}
                                      >
                                        {step.label}
                                      </span>
                                      {step.detail && (
                                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-obsidian-850 text-slate-600 dark:text-zinc-400 truncate max-w-[260px]">
                                          {step.detail}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}

                      {errorMsg && !isGenerating && (
                        <div
                          role="alert"
                          className="p-4 rounded-2xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 flex items-center justify-between gap-3"
                        >
                          <div className="flex items-start gap-2.5 text-red-900 dark:text-red-200">
                            <AlertTriangle size={16} className="text-red-600 dark:text-red-400 flex-shrink-0 mt-0.5" />
                            <p className="text-xs leading-relaxed">{errorMsg}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleGenerate(pendingPrompt)}
                            className="px-3 py-1.5 rounded-lg bg-white dark:bg-obsidian-850 border border-red-200 dark:border-red-500/30 text-xs font-semibold text-red-800 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-500/20 flex-shrink-0"
                          >
                            Retry
                          </button>
                        </div>
                      )}

                      {isGenerating && (
                        <div className="space-y-3" aria-busy="true">
                          <div className="h-24 rounded-2xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 p-4 animate-pulse space-y-2.5">
                            <div className="h-2.5 w-32 bg-slate-200 dark:bg-obsidian-800 rounded" />
                            <div className="h-3 w-3/4 bg-slate-100 dark:bg-obsidian-850 rounded" />
                            <div className="h-3 w-1/2 bg-slate-100 dark:bg-obsidian-850 rounded" />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              <div ref={threadEndRef} />
            </div>
          )}
        </main>

        {/* Bottom-Docked Gemini Prompt Bar */}
        <footer className="flex-shrink-0 bg-gradient-to-t from-slate-50 via-slate-50/95 to-transparent dark:from-obsidian-950 dark:via-obsidian-950/95 pt-2 pb-3 sm:pb-4 px-3 sm:px-6 print:hidden">
          <div className="max-w-3xl mx-auto relative" ref={templatesMenuRef}>
            {templatesOpen && (
              <div className="absolute bottom-full left-0 mb-2 w-72 sm:w-80 rounded-2xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 shadow-xl p-2 z-30 space-y-1">
                <p className="px-2.5 py-1 text-[11px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">
                  Templates
                </p>
                {templates.map((tpl) => (
                  <button
                    key={tpl.label}
                    type="button"
                    onClick={() => handleGenerate(tpl.prompt, true)}
                    className="w-full text-left px-3 py-2 rounded-xl text-xs font-medium text-slate-800 dark:text-zinc-100 hover:bg-slate-100 dark:hover:bg-obsidian-800 transition-colors truncate"
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>
            )}

            <div className="rounded-[26px] bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 shadow-md shadow-slate-900/5 dark:shadow-black/40 px-4 py-2.5 focus-within:border-slate-400 dark:focus-within:border-obsidian-600 focus-within:ring-2 focus-within:ring-emerald-500/15 dark:focus-within:ring-blue-500/20 transition-all">
              <textarea
                ref={textareaRef}
                rows={1}
                maxLength={2000}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={handleKeyDown}
                disabled={isGenerating || Boolean(status && !status.configured)}
                placeholder={
                  activeSession?.turns.length
                    ? 'Ask a follow-up or request another report...'
                    : 'Ask Mäga AI for a report or question...'
                }
                aria-label="Report prompt"
                className="w-full bg-transparent resize-none text-sm text-slate-900 dark:text-zinc-100 placeholder:text-slate-500 dark:placeholder:text-zinc-500 focus:outline-none max-h-36 leading-relaxed disabled:opacity-60"
              />

              <div className="mt-1.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setTemplatesOpen((prev) => !prev)}
                    disabled={isGenerating || Boolean(status && !status.configured)}
                    className="min-h-[32px] px-2.5 py-1 rounded-full text-xs font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-obsidian-800 inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
                  >
                    <LayoutGrid size={13} />
                    <span>Templates</span>
                  </button>
                  {activeSession && activeSession.turns.length > 0 && (
                    <button
                      type="button"
                      onClick={handleNewReport}
                      disabled={isGenerating}
                      className="min-h-[32px] px-2.5 py-1 rounded-full text-xs font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-obsidian-800 inline-flex items-center gap-1 transition-colors disabled:opacity-50"
                    >
                      <Plus size={13} />
                      <span>New</span>
                    </button>
                  )}
                </div>

                {isGenerating ? (
                  <button
                    type="button"
                    onClick={handleStop}
                    className="w-9 h-9 rounded-full bg-slate-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 flex items-center justify-center transition-all flex-shrink-0"
                    title="Stop generating"
                    aria-label="Stop generating"
                  >
                    <Square size={13} fill="currentColor" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleGenerate()}
                    disabled={!prompt.trim() || Boolean(status && !status.configured)}
                    className={`w-9 h-9 rounded-full flex items-center justify-center transition-all disabled:opacity-35 disabled:cursor-not-allowed flex-shrink-0 ${sendBtnClass}`}
                    title="Send"
                    aria-label="Send"
                  >
                    <ArrowUp size={17} />
                  </button>
                )}
              </div>
            </div>

            <p className="text-[10px] text-center text-slate-500 dark:text-zinc-500 mt-1.5">
              Mäga AI · Read-only live analytics
            </p>
          </div>
        </footer>
      </div>
    </div>
  );
}
