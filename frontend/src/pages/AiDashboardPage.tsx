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
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  aiService,
  type AiDashboardProgressStep,
  type AiDashboardReport,
  type AiDashboardResponse,
  type AiStatusResponse,
} from '../features/ai/services/aiService';
import AiChartCard from '../features/ai/components/AiChartCard';
import AiReportTableCard from '../features/ai/components/AiReportTableCard';
import { exportAiReportToExcel } from '../features/ai/components/AiReportExcelExport';

interface SavedDashboardEntry {
  id: string;
  prompt: string;
  generatedAt: string;
  durationSec?: number;
  toolsUsed: string[];
  steps?: AiDashboardProgressStep[];
  projectName?: string;
  report: AiDashboardReport;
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

export default function AiDashboardPage() {
  const location = useLocation();
  const { user, tenantName } = useAuth();
  const isSA = location.pathname.startsWith('/super-admin');
  const theme = isSA ? 'super_admin' : 'admin';

  const storageKey = useMemo(
    () => `maga_ai_dashboard_history_${user?.id || 'anon'}_${user?.tenantId || 'global'}_${theme}`,
    [user?.id, user?.tenantId, theme]
  );

  const [history, setHistory] = useState<SavedDashboardEntry[]>(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      return saved ? (JSON.parse(saved) as SavedDashboardEntry[]) : [];
    } catch {
      return [];
    }
  });
  const [activeId, setActiveId] = useState<string | null>(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      const parsed = saved ? (JSON.parse(saved) as SavedDashboardEntry[]) : [];
      return parsed[0]?.id ?? null;
    } catch {
      return null;
    }
  });

  const [prompt, setPrompt] = useState('');
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [liveSteps, setLiveSteps] = useState<AiDashboardProgressStep[]>([]);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [stepsExpanded, setStepsExpanded] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [status, setStatus] = useState<AiStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const templatesMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      const parsed = saved ? (JSON.parse(saved) as SavedDashboardEntry[]) : [];
      setHistory(parsed);
      setActiveId(parsed[0]?.id ?? null);
    } catch {
      setHistory([]);
      setActiveId(null);
    }
  }, [storageKey]);

  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(history.slice(0, 12)));
    } catch {
      // Ignore storage quota issues
    }
  }, [history, storageKey]);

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

  // Live elapsed timer while generating
  useEffect(() => {
    if (!isGenerating) return;
    const startedAt = Date.now();
    setElapsedSec(0);
    const id = window.setInterval(() => {
      setElapsedSec(Number(((Date.now() - startedAt) / 1000).toFixed(1)));
    }, 200);
    return () => window.clearInterval(id);
  }, [isGenerating]);

  // Auto-resize bottom textarea smoothly (Gemini style)
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [prompt]);

  // Close templates popover on outside click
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

  const activeEntry = useMemo(
    () => history.find((item) => item.id === activeId) ?? null,
    [history, activeId]
  );

  const templates = isSA ? SUPER_ADMIN_TEMPLATES : ADMIN_TEMPLATES;
  const scopeLabel =
    status?.projectName || (isSA ? 'All Projects' : tenantName || 'Active Project');
  const firstName = user?.name?.trim().split(/\s+/)[0] || '';

  const handleNewReport = () => {
    if (isGenerating) return;
    setActiveId(null);
    setPendingPrompt(null);
    setErrorMsg(null);
    setLiveSteps([]);
    setStepsExpanded(false);
    setSidebarOpen(false);
    textareaRef.current?.focus();
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleGenerate = async (overridePrompt?: string) => {
    const cleanPrompt = (overridePrompt ?? prompt).trim();
    if (!cleanPrompt || isGenerating) return;
    if (status && !status.configured) return;

    const controller = new AbortController();
    abortRef.current = controller;
    const startedAt = Date.now();

    setErrorMsg(null);
    setTemplatesOpen(false);
    setSidebarOpen(false);
    setPendingPrompt(cleanPrompt);
    setLiveSteps([
      {
        id: 'connect',
        label: 'Starting report analysis',
        detail: scopeLabel,
        status: 'active',
      },
    ]);
    setStepsExpanded(true);
    setIsGenerating(true);
    if (!overridePrompt) setPrompt('');

    scrollAreaRef.current?.scrollTo({ top: 0, behavior: 'smooth' });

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
        controller.signal
      );

      const durationSec = Number(((Date.now() - startedAt) / 1000).toFixed(1));
      const finalSteps = res.steps && res.steps.length > 0 ? res.steps : undefined;

      const newEntry: SavedDashboardEntry = {
        id: `rep_${Date.now()}`,
        prompt: cleanPrompt,
        generatedAt: res.generatedAt || new Date().toISOString(),
        durationSec,
        toolsUsed: res.toolsUsed || [],
        steps: finalSteps,
        projectName: res.projectName,
        report: res.report,
      };
      setHistory((prev) => [newEntry, ...prev].slice(0, 12));
      setActiveId(newEntry.id);
      setPendingPrompt(null);
      setStepsExpanded(false);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setErrorMsg('Report generation stopped.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to generate AI dashboard report.');
      }
    } finally {
      abortRef.current = null;
      setIsGenerating(false);
    }
  };

  const handleDeleteHistoryItem = (id: string) => {
    setHistory((prev) => {
      const next = prev.filter((item) => item.id !== id);
      if (activeId === id) {
        setActiveId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  const handleExportExcel = async () => {
    if (!activeEntry || exporting) return;
    setExporting(true);
    try {
      await exportAiReportToExcel(activeEntry.report, scopeLabel);
    } finally {
      setExporting(false);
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

  const displayPrompt = isGenerating ? pendingPrompt : activeEntry?.prompt || pendingPrompt;
  const displaySteps = isGenerating ? liveSteps : activeEntry?.steps || liveSteps;

  const sendBtnClass = isSA
    ? 'bg-gradient-to-r from-[#1A0A2E] to-[#311457] dark:from-[#C9A84C] dark:to-[#b08d32] hover:opacity-95 text-white dark:text-[#130820]'
    : 'bg-emerald-600 dark:bg-blue-600 hover:bg-emerald-700 dark:hover:bg-blue-500 text-white';

  const greetingGradient = isSA
    ? 'from-violet-600 via-fuchsia-500 to-amber-500 dark:from-[#E8CD7E] dark:via-violet-300 dark:to-amber-200'
    : 'from-emerald-600 via-teal-500 to-blue-600 dark:from-blue-400 dark:via-cyan-300 dark:to-emerald-400';

  const sidebarContent = (
    <div className="flex flex-col h-full min-h-0 bg-slate-50/90 dark:bg-obsidian-900 border-r border-slate-200 dark:border-obsidian-700">
      {/* Top Row: New Report + Close on mobile */}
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

      {/* Scrollable Templates + History */}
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
                onClick={() => handleGenerate(tpl.prompt)}
                className="w-full min-h-[38px] text-left px-3 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-zinc-200 hover:bg-white dark:hover:bg-obsidian-800 border border-transparent hover:border-slate-200 dark:hover:border-obsidian-700 transition-all truncate disabled:opacity-50"
              >
                {tpl.label}
              </button>
            ))}
          </div>
        </div>

        {history.length > 0 && (
          <div>
            <div className="px-2 flex items-center justify-between mb-1.5">
              <p className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider flex items-center gap-1.5">
                <History size={11} />
                <span>Recent</span>
              </p>
              <button
                type="button"
                onClick={() => {
                  setHistory([]);
                  setActiveId(null);
                  setPendingPrompt(null);
                }}
                className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 hover:text-red-600 dark:hover:text-red-400 transition-colors"
              >
                Clear
              </button>
            </div>

            <div className="space-y-1">
              {history.map((item) => {
                const isActive = activeEntry?.id === item.id && !isGenerating;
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
                        setActiveId(item.id);
                        setPendingPrompt(null);
                        setErrorMsg(null);
                        setStepsExpanded(false);
                        setSidebarOpen(false);
                      }}
                      className="flex-1 min-w-0 text-left focus:outline-none"
                    >
                      <p className="text-xs font-medium truncate">{item.report.title}</p>
                      <p className="text-[10px] text-slate-500 dark:text-zinc-500 mt-0.5 flex items-center gap-1">
                        <Clock size={9} />
                        {new Date(item.generatedAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeleteHistoryItem(item.id)}
                      aria-label={`Remove ${item.report.title}`}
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

  return (
    <div className="flex-1 h-full min-h-0 flex bg-slate-50 dark:bg-obsidian-950 overflow-hidden print:block print:h-auto print:overflow-visible print:bg-white">
      {/* Desktop Collapsible Sidebar */}
      {!desktopSidebarCollapsed && (
        <aside
          className="hidden lg:block w-[272px] flex-shrink-0 h-full min-h-0 print:hidden"
          aria-label="Report History & Templates"
        >
          {sidebarContent}
        </aside>
      )}

      {/* Mobile Slide-Over Sidebar */}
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

      {/* Main Gemini Workspace */}
      <div className="flex-1 min-w-0 h-full min-h-0 flex flex-col print:block print:h-auto">
        {/* Minimal Sticky Top Header */}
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
            {activeEntry && !isGenerating ? (
              <>
                <button
                  type="button"
                  onClick={() => handleGenerate(activeEntry.prompt)}
                  className="min-h-[36px] px-2.5 py-1.5 rounded-xl bg-white dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 text-xs font-medium text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-obsidian-800 inline-flex items-center gap-1.5 transition-colors"
                  title="Refresh report"
                >
                  <RefreshCw size={13} />
                  <span className="hidden sm:inline">Refresh</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportExcel}
                  disabled={exporting}
                  className="min-h-[36px] px-2.5 py-1.5 rounded-xl bg-white dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 text-xs font-medium text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-obsidian-800 inline-flex items-center gap-1.5 transition-colors"
                  title="Export Excel"
                >
                  <Download size={13} />
                  <span className="hidden sm:inline">{exporting ? 'Exporting...' : 'Excel'}</span>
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
        <main
          ref={scrollAreaRef}
          className="flex-1 min-h-0 overflow-y-auto print:overflow-visible"
        >
          {/* API Key Warning */}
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

          {!isGenerating && !activeEntry && !errorMsg ? (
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
              <p className="text-sm text-slate-600 dark:text-zinc-400 mt-2">
                What report should we build today?
              </p>
            </div>
          ) : (
            /* ── Gemini Conversation & Report Thread ── */
            <div className="max-w-4xl mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-5">
              {/* User Prompt Bubble (Right-aligned like Gemini) */}
              {displayPrompt && (
                <div className="flex justify-end print:hidden">
                  <div className="max-w-[85%] sm:max-w-2xl rounded-2xl rounded-tr-sm px-4 py-2.5 bg-slate-200/80 dark:bg-obsidian-800 border border-slate-300/60 dark:border-obsidian-700 text-[13px] text-slate-900 dark:text-zinc-100 leading-relaxed">
                    {displayPrompt}
                  </div>
                </div>
              )}

              {/* AI Turn Block */}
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
                  {/* Live / Collapsible Transparency Activity Steps (Gemini Thinking Panel) */}
                  {displaySteps.length > 0 && (
                    <div
                      className="rounded-2xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 overflow-hidden print:hidden"
                      aria-live="polite"
                    >
                      <button
                        type="button"
                        onClick={() => setStepsExpanded((prev) => !prev)}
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
                            <CheckCircle2
                              size={15}
                              className="text-emerald-600 dark:text-emerald-400 flex-shrink-0"
                            />
                          )}
                          <span className="text-xs font-semibold text-slate-800 dark:text-zinc-100 truncate">
                            {isGenerating
                              ? activeStep?.label || 'Working on your report...'
                              : `Completed in ${displaySteps.length} steps`}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-zinc-400 tabular-nums flex-shrink-0">
                            {isGenerating
                              ? `${elapsedSec.toFixed(1)}s`
                              : activeEntry?.durationSec
                              ? `· ${activeEntry.durationSec}s`
                              : ''}
                          </span>
                        </div>
                        <span className="text-slate-400 dark:text-zinc-500 flex-shrink-0">
                          {stepsExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                        </span>
                      </button>

                      {stepsExpanded && (
                        <div className="px-4 pb-3 pt-1 border-t border-slate-100 dark:border-obsidian-800 space-y-2">
                          {displaySteps.map((step, idx) => {
                            const isLast = idx === displaySteps.length - 1;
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

                  {/* Error Banner */}
                  {errorMsg && !isGenerating && (
                    <div
                      role="alert"
                      className="p-4 rounded-2xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-start gap-2.5 text-red-900 dark:text-red-200">
                        <AlertTriangle size={16} className="text-red-600 dark:text-red-400 flex-shrink-0 mt-0.5" />
                        <p className="text-xs leading-relaxed">{errorMsg}</p>
                      </div>
                      {displayPrompt && (
                        <button
                          type="button"
                          onClick={() => handleGenerate(displayPrompt)}
                          className="px-3 py-1.5 rounded-lg bg-white dark:bg-obsidian-850 border border-red-200 dark:border-red-500/30 text-xs font-semibold text-red-800 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-500/20 flex-shrink-0"
                        >
                          Retry
                        </button>
                      )}
                    </div>
                  )}

                  {/* Skeleton while streaming */}
                  {isGenerating && (
                    <div className="space-y-4" aria-busy="true">
                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                        {[1, 2, 3, 4].map((n) => (
                          <div
                            key={n}
                            className="h-24 rounded-2xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 p-4 animate-pulse space-y-2.5"
                          >
                            <div className="h-2.5 w-20 bg-slate-200 dark:bg-obsidian-800 rounded" />
                            <div className="h-6 w-28 bg-slate-200 dark:bg-obsidian-800 rounded" />
                          </div>
                        ))}
                      </div>
                      <div className="h-64 rounded-2xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 p-5 animate-pulse flex flex-col justify-between">
                        <div className="h-3.5 w-44 bg-slate-200 dark:bg-obsidian-800 rounded" />
                        <div className="h-44 w-full bg-slate-100 dark:bg-obsidian-850 rounded-xl" />
                      </div>
                    </div>
                  )}

                  {/* Completed Report */}
                  {activeEntry && !isGenerating && (
                    <div className="space-y-5">
                      {/* Title & Concise Summary */}
                      <section className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200/90 dark:border-obsidian-700 shadow-sm p-4 sm:p-5 space-y-3">
                        <div className="flex items-start justify-between gap-3 flex-wrap">
                          <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-zinc-50 leading-snug">
                            {activeEntry.report.title}
                          </h2>
                          {activeEntry.toolsUsed.length > 0 && (
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {activeEntry.toolsUsed.map((tool) => (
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

                        {activeEntry.report.executiveSummary && (
                          <div className="flex items-start gap-2 text-[13px] text-slate-700 dark:text-zinc-200 leading-relaxed">
                            <Lightbulb
                              size={15}
                              className={`flex-shrink-0 mt-0.5 ${
                                isSA ? 'text-[#C9A84C]' : 'text-emerald-600 dark:text-blue-400'
                              }`}
                            />
                            <p>{activeEntry.report.executiveSummary}</p>
                          </div>
                        )}

                        {activeEntry.report.insights.length > 0 && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1">
                            {activeEntry.report.insights.map((ins, idx) => {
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

                      {/* KPI Strip */}
                      {activeEntry.report.kpis.length > 0 && (
                        <section
                          className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5"
                          aria-label="Key Performance Indicators"
                        >
                          {activeEntry.report.kpis.map((kpi, idx) => {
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

                      {/* Interactive Charts */}
                      {activeEntry.report.charts.length > 0 && (
                        <div
                          className={[
                            'grid gap-4',
                            activeEntry.report.charts.length === 1
                              ? 'grid-cols-1'
                              : 'grid-cols-1 xl:grid-cols-2',
                          ].join(' ')}
                        >
                          {activeEntry.report.charts.map((chart, idx) => (
                            <AiChartCard key={`${activeEntry.id}-chart-${idx}`} chart={chart} theme={theme} />
                          ))}
                        </div>
                      )}

                      {/* Data Tables */}
                      {activeEntry.report.tables.length > 0 && (
                        <div className="space-y-4">
                          {activeEntry.report.tables.map((tbl, idx) => (
                            <AiReportTableCard key={`${activeEntry.id}-tbl-${idx}`} table={tbl} />
                          ))}
                        </div>
                      )}

                      {/* Follow-Up Chips */}
                      {activeEntry.report.followUpPrompts.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 pt-1 print:hidden">
                          <span className="text-xs font-medium text-slate-500 dark:text-zinc-400 mr-1">
                            Follow-up:
                          </span>
                          {activeEntry.report.followUpPrompts.map((fp) => (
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
          )}
        </main>

        {/* ── Bottom-Docked Gemini Prompt Composer ── */}
        <footer className="flex-shrink-0 bg-gradient-to-t from-slate-50 via-slate-50/95 to-transparent dark:from-obsidian-950 dark:via-obsidian-950/95 pt-2 pb-3 sm:pb-4 px-3 sm:px-6 print:hidden">
          <div className="max-w-3xl mx-auto relative" ref={templatesMenuRef}>
            {/* Quick Templates Popover */}
            {templatesOpen && (
              <div className="absolute bottom-full left-0 mb-2 w-72 sm:w-80 rounded-2xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 shadow-xl p-2 z-30 space-y-1">
                <p className="px-2.5 py-1 text-[11px] font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">
                  Templates
                </p>
                {templates.map((tpl) => (
                  <button
                    key={tpl.label}
                    type="button"
                    onClick={() => handleGenerate(tpl.prompt)}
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
                placeholder="Ask Mäga AI for a report..."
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
                    title="Generate report"
                    aria-label="Generate report"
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
