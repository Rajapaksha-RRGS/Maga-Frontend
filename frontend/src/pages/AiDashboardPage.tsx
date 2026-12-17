import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Sparkles,
  Send,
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
  ArrowRight,
  Clock,
  BarChart3,
  Loader2,
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
  Square,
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
import { exportAiReportToExcel } from '../features/ai/components/AiReportExcelExport';

interface SavedDashboardEntry {
  id: string;
  prompt: string;
  generatedAt: string;
  durationSec?: number;
  toolsUsed: string[];
  projectName?: string;
  report: AiDashboardReport;
  steps?: AiDashboardProgressStep[];
  tokenUsage?: AiTokenUsage;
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
      'Summarize work & activity hours recorded by each supervisor this month, comparing regular hours, OT hours, labor cost, and top activity codes.',
  },
  {
    label: 'Labor & Overtime Analysis',
    prompt:
      'Analyze labor regular hours vs overtime hours and estimated labor cost across statuses and day types, and highlight top OT employees.',
  },
  {
    label: 'Equipment Utilization & Fuel',
    prompt:
      'Build an equipment daily log dashboard showing working hours, idle hours, breakdown hours, fuel consumption, and estimated cost by equipment.',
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
      'Compare all active projects by employee headcount, equipment count, daily sheets, and recorded regular vs OT hours and labor cost.',
  },
  {
    label: 'Supervisor Activity Across Sites',
    prompt:
      'Analyze supervisor activity output, regular hours, OT hours, labor cost, and equipment logs across projects.',
  },
  {
    label: 'Equipment Fleet & Fuel Report',
    prompt:
      'Generate a fleet performance dashboard comparing working, idle, breakdown hours, fuel liters, and cost across equipment.',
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

function loadHistoryFromStorage(storageKey: string): SavedDashboardEntry[] {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const entries: SavedDashboardEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      if (item.report && item.id && item.prompt) {
        entries.push(item as SavedDashboardEntry);
      } else if (Array.isArray(item.turns)) {
        // Migrate any legacy turn-based session items into dashboard entries
        for (const t of item.turns) {
          if (t && t.report && t.prompt) {
            entries.push({
              id: String(t.id || `${item.id}_${entries.length}`),
              prompt: String(t.prompt),
              generatedAt: String(t.createdAt || item.updatedAt || new Date().toISOString()),
              durationSec: t.durationSec,
              toolsUsed: Array.isArray(t.toolsUsed) ? t.toolsUsed : [],
              projectName: item.projectName,
              report: t.report,
              steps: Array.isArray(t.steps) ? t.steps : undefined,
              tokenUsage: t.tokenUsage,
            });
          }
        }
      }
    }
    return entries.slice(0, 12);
  } catch {
    return [];
  }
}

function buildCompactReportContext(
  entry: SavedDashboardEntry | null
): Array<{ role: 'user' | 'model'; text: string }> {
  if (!entry) return [];
  const kpiText = entry.report.kpis
    .slice(0, 4)
    .map((k) => `${k.label}: ${k.value}`)
    .join(', ');
  const tableNames = entry.report.tables.map((tbl) => tbl.title).join(', ');
  const summary = [
    `Report: ${entry.report.title}.`,
    entry.report.executiveSummary,
    kpiText ? `KPIs: ${kpiText}.` : '',
    tableNames ? `Tables: ${tableNames}.` : '',
  ]
    .filter(Boolean)
    .join(' ')
    .slice(0, 800);

  return [
    { role: 'user', text: entry.prompt.slice(0, 600) },
    { role: 'model', text: summary },
  ];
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

  const [history, setHistory] = useState<SavedDashboardEntry[]>(() =>
    loadHistoryFromStorage(storageKey)
  );
  const [activeId, setActiveId] = useState<string | null>(() => {
    const loaded = loadHistoryFromStorage(storageKey);
    return loaded[0]?.id ?? null;
  });

  const [prompt, setPrompt] = useState('');
  const [lastSubmittedPrompt, setLastSubmittedPrompt] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [liveSteps, setLiveSteps] = useState<AiDashboardProgressStep[]>([]);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [liveStepsExpanded, setLiveStepsExpanded] = useState(true);
  const [reportStepsExpanded, setReportStepsExpanded] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [status, setStatus] = useState<AiStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [mobileView, setMobileView] = useState<'studio' | 'report'>('studio');
  const [exporting, setExporting] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const loaded = loadHistoryFromStorage(storageKey);
    setHistory(loaded);
    setActiveId(loaded[0]?.id ?? null);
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

  useEffect(() => {
    if (!isGenerating) return;
    const startedAt = Date.now();
    setElapsedSec(0);
    const id = window.setInterval(() => {
      setElapsedSec(Number(((Date.now() - startedAt) / 1000).toFixed(1)));
    }, 200);
    return () => window.clearInterval(id);
  }, [isGenerating]);

  const activeEntry = useMemo(
    () => history.find((item) => item.id === activeId) ?? history[0] ?? null,
    [history, activeId]
  );

  const templates = isSA ? SUPER_ADMIN_TEMPLATES : ADMIN_TEMPLATES;
  const scopeLabel =
    status?.projectName || (isSA ? 'Head Office (All Projects)' : tenantName || 'Active Project');

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleGenerate = async (overridePrompt?: string, isFollowUp = false) => {
    const cleanPrompt = (overridePrompt ?? prompt).trim();
    if (!cleanPrompt || isGenerating) return;
    if (status && !status.configured) return;

    const controller = new AbortController();
    abortRef.current = controller;
    const startedAt = Date.now();

    const compactHistory = isFollowUp ? buildCompactReportContext(activeEntry) : [];

    setErrorMsg(null);
    setLastSubmittedPrompt(cleanPrompt);
    setLiveSteps([
      {
        id: 'connect',
        label: 'Starting request',
        detail: scopeLabel,
        status: 'active',
      },
    ]);
    setLiveStepsExpanded(true);
    setReportStepsExpanded(false);
    setIsGenerating(true);
    setMobileView('report');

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

      if (!res.report) {
        throw new Error('Report stream did not return a structured dashboard.');
      }

      const durationSec = Number(((Date.now() - startedAt) / 1000).toFixed(1));
      const newEntry: SavedDashboardEntry = {
        id: `rep_${Date.now()}`,
        prompt: cleanPrompt,
        generatedAt: res.generatedAt || new Date().toISOString(),
        durationSec,
        toolsUsed: res.toolsUsed || [],
        projectName: res.projectName,
        report: res.report,
        steps: res.steps,
        tokenUsage: res.tokenUsage,
      };
      setHistory((prev) => [newEntry, ...prev].slice(0, 12));
      setActiveId(newEntry.id);
      if (!overridePrompt) setPrompt('');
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

  const accentButton = isSA
    ? 'bg-gradient-to-r from-[#1A0A2E] to-[#311457] dark:from-[#C9A84C] dark:to-[#b08d32] hover:from-[#261142] hover:to-[#3f1c6e] dark:hover:from-[#d4b458] dark:hover:to-[#bc983a] text-white dark:text-[#130820] border border-violet-500/30 dark:border-transparent shadow-sm'
    : 'bg-emerald-600 dark:bg-blue-600 hover:bg-emerald-700 dark:hover:bg-blue-500 text-white shadow-sm';

  const accentTag = isSA
    ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-900 dark:text-amber-300 border-amber-200 dark:border-amber-500/30'
    : 'bg-emerald-50 dark:bg-blue-500/15 text-emerald-800 dark:text-blue-300 border-emerald-200 dark:border-blue-500/30';

  return (
    <div className="flex-1 h-full min-h-0 flex flex-col bg-slate-50 dark:bg-obsidian-950 overflow-hidden print:block print:h-auto print:overflow-visible print:bg-white">
      {/* Mobile Switcher Bar (<lg) */}
      <div className="lg:hidden flex items-center justify-between gap-2 px-4 py-2.5 bg-white dark:bg-obsidian-900 border-b border-slate-200 dark:border-obsidian-700 flex-shrink-0 print:hidden">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles
            size={16}
            className={isSA ? 'text-[#C9A84C]' : 'text-emerald-600 dark:text-blue-400'}
          />
          <span className="text-sm font-bold text-slate-900 dark:text-zinc-50 truncate">
            Mäga AI Reports
          </span>
        </div>

        <div className="inline-flex rounded-lg bg-slate-100 dark:bg-obsidian-850 p-0.5 border border-slate-200 dark:border-obsidian-700">
          <button
            type="button"
            onClick={() => setMobileView('studio')}
            className={[
              'min-h-[34px] px-3 py-1 rounded-md text-xs font-semibold transition-colors',
              mobileView === 'studio'
                ? 'bg-white dark:bg-obsidian-700 text-slate-900 dark:text-zinc-50 shadow-sm'
                : 'text-slate-600 dark:text-zinc-400',
            ].join(' ')}
          >
            Prompt Studio
          </button>
          <button
            type="button"
            onClick={() => setMobileView('report')}
            className={[
              'min-h-[34px] px-3 py-1 rounded-md text-xs font-semibold transition-colors',
              mobileView === 'report'
                ? 'bg-white dark:bg-obsidian-700 text-slate-900 dark:text-zinc-50 shadow-sm'
                : 'text-slate-600 dark:text-zinc-400',
            ].join(' ')}
          >
            Dashboard
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex overflow-hidden print:block print:overflow-visible">
        {/* Left Studio Panel (Prompt + Templates + History) */}
        <aside
          className={[
            'flex-shrink-0 bg-white dark:bg-obsidian-900 border-r border-slate-200 dark:border-obsidian-700 flex flex-col min-h-0 transition-all print:hidden',
            mobileView === 'studio' ? 'w-full flex' : 'hidden',
            panelCollapsed ? 'lg:hidden' : 'lg:flex lg:w-[360px] xl:w-[390px]',
          ].join(' ')}
          aria-label="AI Report Prompt Studio"
        >
          {/* Studio Header */}
          <div className="px-4 py-3.5 border-b border-slate-200 dark:border-obsidian-700 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={[
                  'w-9 h-9 rounded-xl flex items-center justify-center border flex-shrink-0',
                  isSA
                    ? 'bg-violet-50 dark:bg-violet-500/15 border-violet-200 dark:border-violet-500/30 text-violet-700 dark:text-[#E8CD7E]'
                    : 'bg-emerald-50 dark:bg-blue-500/15 border-emerald-200 dark:border-blue-500/30 text-emerald-700 dark:text-blue-400',
                ].join(' ')}
              >
                <Sparkles size={17} />
              </div>
              <div className="min-w-0">
                <h1 className="text-sm font-bold text-slate-900 dark:text-zinc-50 leading-tight truncate">
                  AI Report Studio
                </h1>
                <p className="text-[11px] text-slate-600 dark:text-zinc-400 flex items-center gap-1 mt-0.5 truncate">
                  <Database size={10} className="flex-shrink-0" />
                  <span className="truncate">{scopeLabel}</span>
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setPanelCollapsed(true)}
              className="hidden lg:flex w-8 h-8 rounded-lg items-center justify-center text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-100 hover:bg-slate-100 dark:hover:bg-obsidian-800 transition-colors"
              title="Collapse Prompt Studio"
              aria-label="Collapse Prompt Studio"
            >
              <PanelLeftClose size={16} />
            </button>
          </div>

          {/* Studio Scrollable Controls */}
          <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
            {/* API Key Status Warning */}
            {!statusLoading && status && !status.configured && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                <AlertTriangle size={15} className="text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">Gemini API Key Needed</p>
                  <p className="mt-0.5 text-amber-800 dark:text-amber-200/80 leading-relaxed">
                    Add{' '}
                    <code className="px-1 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 font-mono">
                      GEMINI_API_KEY
                    </code>{' '}
                    to{' '}
                    <code className="px-1 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 font-mono">
                      backend/.env
                    </code>{' '}
                    and restart the backend.
                  </p>
                </div>
              </div>
            )}

            {/* Prompt Composer */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="ai-dashboard-prompt"
                  className="text-xs font-semibold text-slate-800 dark:text-zinc-200"
                >
                  Describe the report you want
                </label>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 text-slate-700 dark:text-zinc-300">
                  <ShieldCheck size={11} className="text-emerald-600 dark:text-emerald-400" />
                  Read-Only
                </span>
              </div>

              <div className="rounded-xl border border-slate-300 dark:border-obsidian-700 bg-slate-50/60 dark:bg-obsidian-850 focus-within:bg-white dark:focus-within:bg-obsidian-850 focus-within:border-slate-500 dark:focus-within:border-obsidian-600 focus-within:ring-2 focus-within:ring-emerald-500/20 dark:focus-within:ring-blue-500/20 transition-all p-2.5">
                <textarea
                  id="ai-dashboard-prompt"
                  ref={textareaRef}
                  rows={4}
                  maxLength={2000}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={handleKeyDown}
                  disabled={isGenerating || Boolean(status && !status.configured)}
                  placeholder="e.g. 10 weni mase supervisor wise log wechch peya gana saha labor cost report ekak hadanna..."
                  className="w-full bg-transparent resize-none text-xs sm:text-[13px] text-slate-900 dark:text-zinc-100 placeholder:text-slate-500 dark:placeholder:text-zinc-500 focus:outline-none leading-relaxed disabled:opacity-60"
                />
                <div className="mt-2 pt-2 border-t border-slate-200/80 dark:border-obsidian-700 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                    {prompt.length}/2000 · Enter to run
                  </span>
                  {isGenerating ? (
                    <button
                      type="button"
                      onClick={handleStop}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 bg-slate-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 transition-all"
                    >
                      <Square size={12} fill="currentColor" />
                      <span>Stop</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleGenerate()}
                      disabled={!prompt.trim() || Boolean(status && !status.configured)}
                      className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-all disabled:opacity-45 disabled:cursor-not-allowed focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-emerald-500 ${accentButton}`}
                    >
                      <Send size={13} />
                      <span>Generate Report</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Quick Report Templates */}
            <div>
              <h2 className="text-[11px] font-bold text-slate-600 dark:text-zinc-400 uppercase tracking-wider mb-2">
                Quick Report Templates
              </h2>
              <div className="space-y-1.5">
                {templates.map((tpl) => (
                  <button
                    key={tpl.label}
                    type="button"
                    disabled={isGenerating || Boolean(status && !status.configured)}
                    onClick={() => {
                      setPrompt(tpl.prompt);
                      handleGenerate(tpl.prompt);
                    }}
                    className="w-full min-h-[44px] text-left px-3 py-2 rounded-xl border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-850 hover:bg-slate-50 dark:hover:bg-obsidian-800 hover:border-slate-300 dark:hover:border-obsidian-600 transition-all group flex items-center justify-between gap-2 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-800 dark:text-zinc-100 truncate">
                        {tpl.label}
                      </p>
                      <p className="text-[11px] text-slate-600 dark:text-zinc-400 truncate mt-0.5">
                        {tpl.prompt}
                      </p>
                    </div>
                    <ArrowRight
                      size={14}
                      className="text-slate-400 dark:text-zinc-500 group-hover:text-slate-700 dark:group-hover:text-zinc-200 group-hover:translate-x-0.5 transition-all flex-shrink-0"
                    />
                  </button>
                ))}
              </div>
            </div>

            {/* Recent Generated Reports History */}
            {history.length > 0 && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h2 className="text-[11px] font-bold text-slate-600 dark:text-zinc-400 uppercase tracking-wider flex items-center gap-1.5">
                    <History size={12} />
                    <span>Recent Reports ({history.length})</span>
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      setHistory([]);
                      setActiveId(null);
                    }}
                    className="text-[11px] font-medium text-slate-600 dark:text-zinc-400 hover:text-red-700 dark:hover:text-red-400 transition-colors"
                  >
                    Clear all
                  </button>
                </div>

                <div className="space-y-1.5">
                  {history.map((item) => {
                    const isActive = activeEntry?.id === item.id;
                    return (
                      <div
                        key={item.id}
                        className={[
                          'rounded-xl border p-2.5 transition-all flex items-start justify-between gap-2',
                          isActive
                            ? isSA
                              ? 'bg-violet-50/70 dark:bg-violet-500/15 border-violet-300 dark:border-violet-500/40'
                              : 'bg-emerald-50/70 dark:bg-blue-500/12 border-emerald-300 dark:border-blue-500/40'
                            : 'bg-white dark:bg-obsidian-850 border-slate-200 dark:border-obsidian-700 hover:border-slate-300 dark:hover:border-obsidian-600',
                        ].join(' ')}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setActiveId(item.id);
                            setErrorMsg(null);
                            setMobileView('report');
                          }}
                          className="flex-1 min-w-0 text-left focus:outline-none"
                        >
                          <p className="text-xs font-semibold text-slate-900 dark:text-zinc-100 truncate">
                            {item.report.title}
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-zinc-400 truncate mt-0.5">
                            {item.prompt}
                          </p>
                          <p className="text-[10px] text-slate-500 dark:text-zinc-500 mt-1 flex items-center gap-1">
                            <Clock size={10} />
                            {new Date(item.generatedAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                            {item.durationSec !== undefined ? ` · ${item.durationSec}s` : ''}
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDeleteHistoryItem(item.id)}
                          aria-label={`Remove ${item.report.title} from history`}
                          className="p-1 rounded-md text-slate-400 dark:text-zinc-500 hover:text-red-600 dark:hover:text-red-400 transition-colors flex-shrink-0"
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
        </aside>

        {/* Right Main BI Dashboard Canvas */}
        <main
          className={[
            'flex-1 min-w-0 overflow-y-auto p-4 sm:p-6 print:block print:overflow-visible print:p-0',
            mobileView === 'report' ? 'block' : 'hidden lg:block',
          ].join(' ')}
        >
          {/* Reopen Studio Bar when Sidebar Collapsed */}
          {panelCollapsed && (
            <div className="hidden lg:flex items-center justify-between gap-3 mb-4 print:hidden">
              <button
                type="button"
                onClick={() => setPanelCollapsed(false)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 shadow-sm text-xs font-semibold text-slate-800 dark:text-zinc-100 hover:bg-slate-50 dark:hover:bg-obsidian-800 inline-flex items-center gap-2 transition-colors"
              >
                <PanelLeftOpen size={15} />
                <span>Open Prompt Studio</span>
              </button>
            </div>
          )}

          {/* Error Alert Banner */}
          {errorMsg && !isGenerating && (
            <div
              role="alert"
              className="max-w-6xl mx-auto mb-5 p-4 rounded-2xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 print:hidden"
            >
              <div className="flex items-start gap-2.5 text-red-900 dark:text-red-200">
                <AlertTriangle size={18} className="text-red-600 dark:text-red-400 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold">Could not generate AI report</p>
                  <p className="text-xs mt-0.5 leading-relaxed">{errorMsg}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 self-start sm:self-center flex-shrink-0">
                {lastSubmittedPrompt && (
                  <button
                    type="button"
                    onClick={() => handleGenerate(lastSubmittedPrompt)}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg bg-white dark:bg-obsidian-850 border border-red-200 dark:border-red-500/30 text-xs font-semibold text-red-800 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-500/20 transition-colors"
                  >
                    Retry
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setPanelCollapsed(false);
                    setMobileView('studio');
                    textareaRef.current?.focus();
                  }}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-white dark:bg-obsidian-850 border border-red-200 dark:border-red-500/30 text-xs font-semibold text-red-800 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-500/20 transition-colors"
                >
                  Edit Prompt
                </button>
              </div>
            </div>
          )}

          {/* Loading State: Live Streaming Activity Steps + Skeleton Dashboard */}
          {isGenerating ? (
            <div className="max-w-6xl mx-auto space-y-5" aria-busy="true" aria-live="polite">
              <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200 dark:border-obsidian-700 overflow-hidden shadow-sm">
                <div className="px-5 py-4 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={[
                        'w-10 h-10 rounded-xl flex items-center justify-center border flex-shrink-0',
                        isSA
                          ? 'bg-violet-50 dark:bg-violet-500/15 border-violet-200 dark:border-violet-500/30 text-violet-700 dark:text-[#E8CD7E]'
                          : 'bg-emerald-50 dark:bg-blue-500/15 border-emerald-200 dark:border-blue-500/30 text-emerald-700 dark:text-blue-400',
                      ].join(' ')}
                    >
                      <Loader2 size={20} className="animate-spin" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-zinc-50 truncate">
                        {activeStep?.label || 'Generating BI dashboard...'}
                      </p>
                      <p className="text-xs text-slate-600 dark:text-zinc-400 mt-0.5 tabular-nums">
                        {scopeLabel} · {elapsedSec.toFixed(1)}s
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 flex-shrink-0">
                    <button
                      type="button"
                      onClick={handleStop}
                      className="min-h-[34px] px-3 py-1 rounded-lg bg-slate-100 dark:bg-obsidian-800 hover:bg-slate-200 dark:hover:bg-obsidian-700 text-xs font-semibold text-slate-700 dark:text-zinc-200 inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Square size={11} fill="currentColor" />
                      <span>Stop</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setLiveStepsExpanded((prev) => !prev)}
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 dark:text-zinc-500 hover:bg-slate-100 dark:hover:bg-obsidian-800"
                      aria-label="Toggle live steps"
                    >
                      {liveStepsExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                    </button>
                  </div>
                </div>

                {liveStepsExpanded && liveSteps.length > 0 && (
                  <div className="px-5 pb-4 pt-2 border-t border-slate-100 dark:border-obsidian-800 space-y-2">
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
                              <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-obsidian-850 text-slate-600 dark:text-zinc-400 truncate max-w-[300px]">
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

              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="h-28 rounded-2xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 p-5 animate-pulse space-y-3"
                  >
                    <div className="h-3 w-24 bg-slate-200 dark:bg-obsidian-800 rounded" />
                    <div className="h-7 w-32 bg-slate-200 dark:bg-obsidian-800 rounded" />
                    <div className="h-2.5 w-20 bg-slate-100 dark:bg-obsidian-850 rounded" />
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                {[1, 2].map((n) => (
                  <div
                    key={n}
                    className="h-80 rounded-2xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 p-5 animate-pulse flex flex-col justify-between"
                  >
                    <div className="h-4 w-48 bg-slate-200 dark:bg-obsidian-800 rounded" />
                    <div className="h-52 w-full bg-slate-100 dark:bg-obsidian-850 rounded-xl" />
                  </div>
                ))}
              </div>
            </div>
          ) : !activeEntry ? (
            /* Empty / Welcome State */
            <div className="max-w-4xl mx-auto py-8 sm:py-12">
              <div className="bg-white dark:bg-obsidian-900 rounded-3xl border border-slate-200 dark:border-obsidian-700 shadow-sm p-6 sm:p-10 text-center">
                <div
                  className={[
                    'w-14 h-14 rounded-2xl mx-auto flex items-center justify-center mb-4 border',
                    isSA
                      ? 'bg-violet-50 dark:bg-violet-500/15 border-violet-200 dark:border-violet-500/30 text-violet-700 dark:text-[#E8CD7E]'
                      : 'bg-emerald-50 dark:bg-blue-500/15 border-emerald-200 dark:border-blue-500/30 text-emerald-700 dark:text-blue-400',
                  ].join(' ')}
                >
                  <BarChart3 size={28} />
                </div>
                <h2 className="text-xl font-bold text-slate-900 dark:text-zinc-50">
                  Prompt-Driven AI Report Dashboard
                </h2>
                <p className="text-sm text-slate-600 dark:text-zinc-400 mt-2 max-w-xl mx-auto leading-relaxed">
                  Type a prompt in the side studio — Mäga AI queries your live PostgreSQL database, calculates verified QS hours &amp; costs, and renders KPIs, interactive charts, and exportable Excel tables right here.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-7 text-left">
                  {templates.map((tpl) => (
                    <button
                      key={tpl.label}
                      type="button"
                      disabled={Boolean(status && !status.configured)}
                      onClick={() => {
                        setPrompt(tpl.prompt);
                        handleGenerate(tpl.prompt);
                      }}
                      className="min-h-[72px] p-4 rounded-2xl border border-slate-200 dark:border-obsidian-700 hover:border-slate-300 dark:hover:border-obsidian-600 hover:shadow-sm bg-slate-50/60 dark:bg-obsidian-850 hover:bg-white dark:hover:bg-obsidian-800 transition-all flex items-start justify-between gap-3 group disabled:opacity-50 disabled:cursor-not-allowed focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      <div>
                        <p className="text-xs font-bold text-slate-900 dark:text-zinc-100">{tpl.label}</p>
                        <p className="text-xs text-slate-600 dark:text-zinc-400 mt-1 line-clamp-2 leading-relaxed">
                          {tpl.prompt}
                        </p>
                      </div>
                      <ArrowRight
                        size={16}
                        className="text-slate-400 dark:text-zinc-500 group-hover:text-slate-800 dark:group-hover:text-zinc-200 flex-shrink-0 mt-0.5"
                      />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            /* Active Generated Full BI Dashboard View */
            <div className="max-w-6xl mx-auto space-y-5">
              {/* Report Title & Actions Toolbar */}
              <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200/90 dark:border-obsidian-700 shadow-sm p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${accentTag}`}
                    >
                      <Sparkles size={11} />
                      AI Generated Report
                    </span>
                    <span className="text-xs text-slate-600 dark:text-zinc-400">{scopeLabel}</span>
                    {activeEntry.durationSec !== undefined && (
                      <span className="text-[11px] text-slate-500 dark:text-zinc-400 tabular-nums">
                        · {activeEntry.durationSec}s
                      </span>
                    )}
                  </div>
                  <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-zinc-50 mt-1.5 leading-snug">
                    {activeEntry.report.title}
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-zinc-400 mt-0.5">
                    {activeEntry.report.subtitle}
                  </p>

                  {activeEntry.toolsUsed.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap mt-2.5">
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

                {/* Action Buttons */}
                <div className="flex items-center gap-2 flex-wrap flex-shrink-0 print:hidden">
                  <button
                    type="button"
                    onClick={() => handleGenerate(activeEntry.prompt)}
                    disabled={isGenerating}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white dark:bg-obsidian-850 border border-slate-300 dark:border-obsidian-700 text-xs font-semibold text-slate-800 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-obsidian-800 inline-flex items-center gap-1.5 transition-colors focus-visible:ring-2 focus-visible:ring-emerald-500"
                    title="Re-query live database with this prompt"
                  >
                    <RefreshCw size={13} />
                    <span>Refresh</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleExportExcel}
                    disabled={exporting}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white dark:bg-obsidian-850 border border-slate-300 dark:border-obsidian-700 text-xs font-semibold text-slate-800 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-obsidian-800 inline-flex items-center gap-1.5 transition-colors focus-visible:ring-2 focus-visible:ring-emerald-500"
                    title="Download report as Excel workbook"
                  >
                    <Download size={13} />
                    <span>{exporting ? 'Exporting...' : 'Export Excel'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white dark:bg-obsidian-850 border border-slate-300 dark:border-obsidian-700 text-xs font-semibold text-slate-800 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-obsidian-800 inline-flex items-center gap-1.5 transition-colors focus-visible:ring-2 focus-visible:ring-emerald-500"
                    title="Print or Save as PDF"
                  >
                    <Printer size={13} />
                    <span>Print / PDF</span>
                  </button>
                </div>
              </div>

              {/* Collapsible Lookup Steps & Token Usage */}
              {activeEntry.steps && activeEntry.steps.length > 0 && (
                <div className="rounded-2xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 overflow-hidden print:hidden">
                  <button
                    type="button"
                    onClick={() => setReportStepsExpanded((prev) => !prev)}
                    className="w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/80 dark:hover:bg-obsidian-850/80 transition-colors"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <SlidersHorizontal
                        size={13}
                        className="text-emerald-600 dark:text-emerald-400 flex-shrink-0"
                      />
                      <span className="text-xs font-medium text-slate-700 dark:text-zinc-200 truncate">
                        Data audit trail · {activeEntry.steps.length} steps
                      </span>
                      {activeEntry.durationSec !== undefined && (
                        <span className="text-[11px] text-slate-500 dark:text-zinc-400 tabular-nums">
                          · {activeEntry.durationSec}s
                        </span>
                      )}
                    </div>
                    <span className="text-slate-400 dark:text-zinc-500 flex-shrink-0">
                      {reportStepsExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    </span>
                  </button>

                  {reportStepsExpanded && (
                    <div className="px-4 pb-3 pt-1.5 border-t border-slate-100 dark:border-obsidian-800 space-y-2">
                      {activeEntry.steps.map((step, idx) => {
                        const isLast = idx === activeEntry.steps!.length - 1;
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
                                <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-obsidian-850 text-slate-600 dark:text-zinc-400 truncate max-w-[280px]">
                                  {step.detail}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}

                      {activeEntry.tokenUsage && activeEntry.tokenUsage.totalTokens > 0 && (
                        <div className="pt-1.5 mt-1 border-t border-slate-100 dark:border-obsidian-800 flex items-center justify-between text-[11px] text-slate-500 dark:text-zinc-400">
                          <span>Token usage</span>
                          <span className="tabular-nums">
                            {activeEntry.tokenUsage.promptTokens.toLocaleString()} in ·{' '}
                            {activeEntry.tokenUsage.outputTokens.toLocaleString()} out (
                            {activeEntry.tokenUsage.totalTokens.toLocaleString()} total)
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Executive Summary & Key Insights */}
              <section
                className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200/90 dark:border-obsidian-700 shadow-sm p-4 sm:p-5 space-y-3"
                aria-label="Executive Summary"
              >
                {activeEntry.report.executiveSummary && (
                  <div className="flex items-start gap-2.5 text-[13px] text-slate-700 dark:text-zinc-200 leading-relaxed">
                    <Lightbulb
                      size={16}
                      className={`flex-shrink-0 mt-0.5 ${
                        isSA ? 'text-[#C9A84C]' : 'text-emerald-600 dark:text-blue-400'
                      }`}
                    />
                    <p>{activeEntry.report.executiveSummary}</p>
                  </div>
                )}

                {activeEntry.report.insights.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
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
                          className={`p-3 rounded-xl border text-xs leading-relaxed flex items-start gap-2 ${style}`}
                        >
                          <Icon size={15} className={`flex-shrink-0 mt-0.5 ${iconColor}`} />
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
                  className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4"
                  aria-label="Key Performance Indicators"
                >
                  {activeEntry.report.kpis.map((kpi, idx) => {
                    const tone = KPI_TONE_STYLES[kpi.tone] || KPI_TONE_STYLES.slate;
                    return (
                      <div
                        key={idx}
                        className={`relative overflow-hidden bg-white dark:bg-obsidian-900 rounded-2xl border ${tone.border} shadow-sm p-4 sm:p-5`}
                      >
                        <div className={`absolute top-0 inset-x-0 h-1 ${tone.bar}`} />
                        <p className="text-[11px] font-bold text-slate-600 dark:text-zinc-400 uppercase tracking-wider">
                          {kpi.label}
                        </p>
                        <p className="text-2xl font-bold text-slate-900 dark:text-zinc-50 tabular-nums mt-2 leading-tight">
                          {kpi.value}
                        </p>
                        {kpi.subtitle && (
                          <p className="text-xs text-slate-600 dark:text-zinc-400 mt-1.5 leading-snug">
                            {kpi.subtitle}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </section>
              )}

              {/* Interactive Recharts Grid */}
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

              {/* Data Breakdown Tables */}
              {activeEntry.report.tables.length > 0 && (
                <div className="space-y-4">
                  {activeEntry.report.tables.map((tbl, idx) => (
                    <AiReportTableCard key={`${activeEntry.id}-tbl-${idx}`} table={tbl} />
                  ))}
                </div>
              )}

              {/* Follow-Up Drilldown Prompts */}
              {activeEntry.report.followUpPrompts.length > 0 && (
                <section
                  className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200/90 dark:border-obsidian-700 p-4 print:hidden"
                  aria-label="Follow-up report suggestions"
                >
                  <p className="text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-2.5">
                    Explore further with one click:
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {activeEntry.report.followUpPrompts.map((fp) => (
                      <button
                        key={fp}
                        type="button"
                        disabled={isGenerating}
                        onClick={() => {
                          setPrompt(fp);
                          handleGenerate(fp, true);
                        }}
                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-obsidian-850 hover:bg-slate-100 dark:hover:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 text-xs font-medium text-slate-800 dark:text-zinc-200 inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        <Sparkles
                          size={12}
                          className={isSA ? 'text-[#C9A84C]' : 'text-emerald-600 dark:text-blue-400'}
                        />
                        <span>{fp}</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
