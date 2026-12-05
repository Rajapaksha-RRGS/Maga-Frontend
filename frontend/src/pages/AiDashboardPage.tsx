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
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  aiService,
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
  toolsUsed: string[];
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
    border: 'border-emerald-200/80',
    badge: 'text-emerald-700 bg-emerald-50',
  },
  blue: {
    bar: 'bg-blue-500',
    border: 'border-blue-200/80',
    badge: 'text-blue-700 bg-blue-50',
  },
  amber: {
    bar: 'bg-amber-500',
    border: 'border-amber-200/80',
    badge: 'text-amber-800 bg-amber-50',
  },
  violet: {
    bar: 'bg-violet-500',
    border: 'border-violet-200/80',
    badge: 'text-violet-700 bg-violet-50',
  },
  slate: {
    bar: 'bg-slate-600',
    border: 'border-slate-200',
    badge: 'text-slate-700 bg-slate-100',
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
  const [isGenerating, setIsGenerating] = useState(false);
  const [loadingPhase, setLoadingPhase] = useState<'querying' | 'designing'>('querying');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [status, setStatus] = useState<AiStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [mobileView, setMobileView] = useState<'studio' | 'report'>('studio');
  const [exporting, setExporting] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);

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

  // Progress indicator transition while backend completes Phase 1 -> Phase 2
  useEffect(() => {
    if (!isGenerating) return;
    setLoadingPhase('querying');
    const timer = setTimeout(() => setLoadingPhase('designing'), 2400);
    return () => clearTimeout(timer);
  }, [isGenerating]);

  const activeEntry = useMemo(
    () => history.find((item) => item.id === activeId) ?? history[0] ?? null,
    [history, activeId]
  );

  const templates = isSA ? SUPER_ADMIN_TEMPLATES : ADMIN_TEMPLATES;
  const scopeLabel =
    status?.projectName || (isSA ? 'Head Office (All Projects)' : tenantName || 'Active Project');

  const handleGenerate = async (overridePrompt?: string) => {
    const cleanPrompt = (overridePrompt ?? prompt).trim();
    if (!cleanPrompt || isGenerating) return;
    if (status && !status.configured) return;

    setErrorMsg(null);
    setIsGenerating(true);
    setMobileView('report');

    try {
      const res: AiDashboardResponse = await aiService.generateDashboard(cleanPrompt);
      const newEntry: SavedDashboardEntry = {
        id: `rep_${Date.now()}`,
        prompt: cleanPrompt,
        generatedAt: res.generatedAt || new Date().toISOString(),
        toolsUsed: res.toolsUsed || [],
        projectName: res.projectName,
        report: res.report,
      };
      setHistory((prev) => [newEntry, ...prev].slice(0, 12));
      setActiveId(newEntry.id);
      if (!overridePrompt) setPrompt('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate AI dashboard report.');
    } finally {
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

  const accentButton = isSA
    ? 'bg-gradient-to-r from-[#1A0A2E] to-[#311457] hover:from-[#261142] hover:to-[#3f1c6e] text-white border border-violet-500/30 shadow-sm'
    : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm';

  const accentTag = isSA
    ? 'bg-amber-50 text-amber-900 border-amber-200'
    : 'bg-emerald-50 text-emerald-800 border-emerald-200';

  return (
    <div className="flex-1 h-full min-h-0 flex flex-col bg-slate-50 overflow-hidden print:block print:h-auto print:overflow-visible print:bg-white">
      {/* ── Mobile Switcher Bar (<lg) ───────────────────────────────────────── */}
      <div className="lg:hidden px-4 py-2.5 bg-white border-b border-slate-200 flex items-center justify-between gap-2 print:hidden">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles size={16} className={isSA ? 'text-[#C9A84C]' : 'text-emerald-600'} />
          <span className="text-sm font-semibold text-slate-900 truncate">AI Report Studio</span>
        </div>
        <div className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-slate-200">
          <button
            type="button"
            onClick={() => setMobileView('studio')}
            className={[
              'min-h-[36px] px-3 rounded-md text-xs font-medium transition-colors',
              mobileView === 'studio' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600',
            ].join(' ')}
          >
            Prompt
          </button>
          <button
            type="button"
            onClick={() => setMobileView('report')}
            className={[
              'min-h-[36px] px-3 rounded-md text-xs font-medium transition-colors',
              mobileView === 'report' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600',
            ].join(' ')}
          >
            Dashboard
          </button>
        </div>
      </div>

      {/* ── Split Workspace ─────────────────────────────────────────────────── */}
      <div className="flex-1 min-h-0 flex overflow-hidden print:block print:overflow-visible">
        {/* ── LEFT PANEL: Prompt Studio & History ─────────────────────────── */}
        {!panelCollapsed && (
          <aside
            className={[
              'w-full lg:w-[360px] xl:w-[390px] flex-shrink-0 bg-white border-r border-slate-200 flex flex-col min-h-0 print:hidden',
              mobileView === 'studio' ? 'flex' : 'hidden lg:flex',
            ].join(' ')}
            aria-label="Report Prompt Studio"
          >
            {/* Panel Header */}
            <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal
                    size={15}
                    className={isSA ? 'text-violet-700' : 'text-emerald-700'}
                  />
                  <h1 className="text-sm font-bold text-slate-900 tracking-tight">
                    AI Report Studio
                  </h1>
                </div>
                <p className="text-xs text-slate-600 mt-0.5 truncate flex items-center gap-1">
                  <Database size={11} className="flex-shrink-0 text-slate-500" />
                  <span className="truncate">{scopeLabel}</span>
                </p>
              </div>

              <button
                type="button"
                onClick={() => setPanelCollapsed(true)}
                className="hidden lg:flex w-8 h-8 rounded-lg items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors focus-visible:ring-2 focus-visible:ring-emerald-500"
                title="Collapse prompt panel"
                aria-label="Collapse prompt panel"
              >
                <PanelLeftClose size={16} />
              </button>
            </div>

            {/* Scrollable Controls */}
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
              {/* Setup Alert if missing key */}
              {!statusLoading && status && !status.configured && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                  <AlertTriangle size={15} className="text-amber-600 flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">Gemini API Key Needed</p>
                    <p className="mt-0.5 text-amber-800 leading-relaxed">
                      Add <code className="px-1 py-0.5 rounded bg-amber-100 font-mono">GEMINI_API_KEY</code> to{' '}
                      <code className="px-1 py-0.5 rounded bg-amber-100 font-mono">backend/.env</code> and restart the backend.
                    </p>
                  </div>
                </div>
              )}

              {/* Prompt Composer */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="ai-dashboard-prompt"
                    className="text-xs font-semibold text-slate-800"
                  >
                    Describe the report you want
                  </label>
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full border border-slate-200 bg-slate-50 text-slate-700">
                    <ShieldCheck size={11} className="text-emerald-600" />
                    Read-Only
                  </span>
                </div>

                <div className="rounded-xl border border-slate-300 bg-slate-50/60 focus-within:bg-white focus-within:border-slate-500 focus-within:ring-2 focus-within:ring-emerald-500/20 transition-all p-2.5">
                  <textarea
                    id="ai-dashboard-prompt"
                    ref={textareaRef}
                    rows={4}
                    maxLength={2000}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    onKeyDown={handleKeyDown}
                    disabled={isGenerating || Boolean(status && !status.configured)}
                    placeholder="e.g. Me mase supervisors la anuwa labor hours, OT hours saha activity breakdown chart ekak hadanna..."
                    className="w-full bg-transparent resize-none text-xs sm:text-[13px] text-slate-900 placeholder:text-slate-500 focus:outline-none leading-relaxed disabled:opacity-60"
                  />
                  <div className="mt-2 pt-2 border-t border-slate-200/80 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500">
                      {prompt.length}/2000 · Enter to run
                    </span>
                    <button
                      type="button"
                      onClick={() => handleGenerate()}
                      disabled={!prompt.trim() || isGenerating || Boolean(status && !status.configured)}
                      className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-all disabled:opacity-45 disabled:cursor-not-allowed focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-emerald-500 ${accentButton}`}
                    >
                      {isGenerating ? (
                        <>
                          <Loader2 size={14} className="animate-spin" />
                          <span>Generating...</span>
                        </>
                      ) : (
                        <>
                          <Send size={13} />
                          <span>Generate Report</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {/* Quick Templates (Recognition rather than recall) */}
              <div>
                <h2 className="text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-2">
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
                      className="w-full min-h-[44px] text-left px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300 transition-all group flex items-center justify-between gap-2 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-800 truncate">
                          {tpl.label}
                        </p>
                        <p className="text-[11px] text-slate-600 truncate mt-0.5">{tpl.prompt}</p>
                      </div>
                      <ArrowRight
                        size={14}
                        className="text-slate-400 group-hover:text-slate-700 group-hover:translate-x-0.5 transition-all flex-shrink-0"
                      />
                    </button>
                  ))}
                </div>
              </div>

              {/* Recent Generated Reports History */}
              {history.length > 0 && (
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <h2 className="text-[11px] font-bold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                      <History size={12} />
                      <span>Recent Reports ({history.length})</span>
                    </h2>
                    <button
                      type="button"
                      onClick={() => {
                        setHistory([]);
                        setActiveId(null);
                      }}
                      className="text-[11px] font-medium text-slate-600 hover:text-red-700 transition-colors"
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
                                ? 'bg-violet-50/70 border-violet-300'
                                : 'bg-emerald-50/70 border-emerald-300'
                              : 'bg-white border-slate-200 hover:border-slate-300',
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
                            <p className="text-xs font-semibold text-slate-900 truncate">
                              {item.report.title}
                            </p>
                            <p className="text-[11px] text-slate-600 truncate mt-0.5">
                              {item.prompt}
                            </p>
                            <p className="text-[10px] text-slate-500 mt-1 flex items-center gap-1">
                              <Clock size={10} />
                              {new Date(item.generatedAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </p>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleDeleteHistoryItem(item.id)}
                            aria-label={`Remove ${item.report.title} from history`}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors flex-shrink-0"
                            title="Remove"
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
        )}

        {/* ── MAIN DASHBOARD CANVAS (Right / Center) ──────────────────────── */}
        <main
          className={[
            'flex-1 min-w-0 h-full min-h-0 overflow-y-auto p-4 sm:p-6 print:p-0 print:overflow-visible',
            mobileView === 'report' ? 'block' : 'hidden lg:block',
          ].join(' ')}
        >
          {/* Floating expand panel button when collapsed */}
          {panelCollapsed && (
            <div className="mb-4 print:hidden">
              <button
                type="button"
                onClick={() => setPanelCollapsed(false)}
                className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-white border border-slate-200 shadow-sm text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <PanelLeftOpen size={15} />
                <span>Show Prompt Studio</span>
              </button>
            </div>
          )}

          {/* Error Recovery Banner */}
          {errorMsg && (
            <div
              role="alert"
              className="mb-5 p-4 rounded-2xl bg-red-50 border border-red-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5 text-red-900">
                <AlertTriangle size={18} className="text-red-600 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold">Could not generate report</p>
                  <p className="text-xs text-red-800 mt-0.5">{errorMsg}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileView('studio')}
                className="min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-red-200 text-xs font-semibold text-red-800 hover:bg-red-100 transition-colors self-start sm:self-center"
              >
                Edit Prompt
              </button>
            </div>
          )}

          {/* Loading State: Phased Progress + Skeleton Grid */}
          {isGenerating ? (
            <div className="max-w-6xl mx-auto space-y-5" aria-busy="true" aria-live="polite">
              <div className="bg-white rounded-2xl border border-slate-200 p-5 flex items-center justify-between gap-4 shadow-sm">
                <div className="flex items-center gap-3">
                  <div
                    className={[
                      'w-10 h-10 rounded-xl flex items-center justify-center border',
                      isSA
                        ? 'bg-violet-50 border-violet-200 text-violet-700'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-700',
                    ].join(' ')}
                  >
                    <Loader2 size={20} className="animate-spin" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      {loadingPhase === 'querying'
                        ? 'Step 1 of 2: Querying live PostgreSQL database...'
                        : 'Step 2 of 2: Interpreting data & designing report charts...'}
                    </p>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Running strictly read-only analytics for {scopeLabel}
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="h-28 rounded-2xl bg-white border border-slate-200 p-5 animate-pulse space-y-3"
                  >
                    <div className="h-3 w-24 bg-slate-200 rounded" />
                    <div className="h-7 w-32 bg-slate-200 rounded" />
                    <div className="h-2.5 w-20 bg-slate-100 rounded" />
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                {[1, 2].map((n) => (
                  <div
                    key={n}
                    className="h-80 rounded-2xl bg-white border border-slate-200 p-5 animate-pulse flex flex-col justify-between"
                  >
                    <div className="h-4 w-48 bg-slate-200 rounded" />
                    <div className="h-52 w-full bg-slate-100 rounded-xl" />
                  </div>
                ))}
              </div>
            </div>
          ) : !activeEntry ? (
            /* Empty / Welcome State */
            <div className="max-w-4xl mx-auto py-8 sm:py-12">
              <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 sm:p-10 text-center">
                <div
                  className={[
                    'w-14 h-14 rounded-2xl mx-auto flex items-center justify-center mb-4 border',
                    isSA
                      ? 'bg-violet-50 border-violet-200 text-violet-700'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-700',
                  ].join(' ')}
                >
                  <BarChart3 size={28} />
                </div>
                <h2 className="text-xl font-bold text-slate-900">
                  Prompt-Driven AI Report Dashboard
                </h2>
                <p className="text-sm text-slate-600 mt-2 max-w-xl mx-auto leading-relaxed">
                  Type a prompt in the side studio — Mäga AI queries your live PostgreSQL database, interprets the trends, and renders KPIs, interactive charts, and exportable Excel tables right here.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-7 text-left">
                  {templates.map((tpl) => (
                    <button
                      key={tpl.label}
                      type="button"
                      disabled={Boolean(status && !status.configured)}
                      onClick={() => handleGenerate(tpl.prompt)}
                      className="min-h-[72px] p-4 rounded-2xl border border-slate-200 hover:border-slate-300 hover:shadow-sm bg-slate-50/60 hover:bg-white transition-all flex items-start justify-between gap-3 group disabled:opacity-50 disabled:cursor-not-allowed focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      <div>
                        <p className="text-xs font-bold text-slate-900">{tpl.label}</p>
                        <p className="text-xs text-slate-600 mt-1 line-clamp-2 leading-relaxed">
                          {tpl.prompt}
                        </p>
                      </div>
                      <ArrowRight
                        size={16}
                        className="text-slate-400 group-hover:text-slate-800 flex-shrink-0 mt-0.5"
                      />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            /* Active Generated Dashboard View */
            <div className="max-w-6xl mx-auto space-y-5">
              {/* Report Title & Actions Toolbar */}
              <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${accentTag}`}
                    >
                      <Sparkles size={11} />
                      AI Generated Report
                    </span>
                    <span className="text-xs text-slate-600">{scopeLabel}</span>
                  </div>
                  <h2 className="text-lg sm:text-xl font-bold text-slate-900 mt-1.5 leading-snug">
                    {activeEntry.report.title}
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">{activeEntry.report.subtitle}</p>
                </div>

                {/* Action Buttons */}
                <div className="flex items-center gap-2 flex-wrap flex-shrink-0 print:hidden">
                  <button
                    type="button"
                    onClick={() => handleGenerate(activeEntry.prompt)}
                    disabled={isGenerating}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 inline-flex items-center gap-1.5 transition-colors focus-visible:ring-2 focus-visible:ring-emerald-500"
                    title="Re-query live database with this prompt"
                  >
                    <RefreshCw size={13} />
                    <span>Refresh</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleExportExcel}
                    disabled={exporting}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 inline-flex items-center gap-1.5 transition-colors focus-visible:ring-2 focus-visible:ring-emerald-500"
                    title="Download report as Excel workbook"
                  >
                    <Download size={13} />
                    <span>{exporting ? 'Exporting...' : 'Export Excel'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 inline-flex items-center gap-1.5 transition-colors focus-visible:ring-2 focus-visible:ring-emerald-500"
                    title="Print or Save as PDF"
                  >
                    <Printer size={13} />
                    <span className="hidden sm:inline">Print</span>
                  </button>
                </div>
              </div>

              {/* AI Executive Interpretation & Insights */}
              <section
                className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-4 sm:p-5 space-y-3"
                aria-label="AI Executive Interpretation"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <Lightbulb
                      size={16}
                      className={isSA ? 'text-[#C9A84C]' : 'text-emerald-600'}
                    />
                    <h3 className="text-sm font-semibold text-slate-900">
                      AI Executive Interpretation
                    </h3>
                  </div>

                  {activeEntry.toolsUsed.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[11px] text-slate-500">Sources:</span>
                      {activeEntry.toolsUsed.map((tool) => (
                        <span
                          key={tool}
                          className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200/80"
                        >
                          {TOOL_LABELS[tool] || tool}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <p className="text-[13px] text-slate-800 leading-relaxed">
                  {activeEntry.report.executiveSummary}
                </p>

                {activeEntry.report.insights.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
                    {activeEntry.report.insights.map((ins, idx) => {
                      const style =
                        ins.type === 'positive'
                          ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                          : ins.type === 'warning'
                          ? 'bg-amber-50/70 border-amber-200 text-amber-950'
                          : 'bg-blue-50/70 border-blue-200 text-blue-950';
                      const Icon =
                        ins.type === 'positive'
                          ? CheckCircle2
                          : ins.type === 'warning'
                          ? AlertTriangle
                          : Info;
                      const iconColor =
                        ins.type === 'positive'
                          ? 'text-emerald-600'
                          : ins.type === 'warning'
                          ? 'text-amber-600'
                          : 'text-blue-600';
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
                        className={`relative overflow-hidden bg-white rounded-2xl border ${tone.border} shadow-sm p-4 sm:p-5`}
                      >
                        <div className={`absolute top-0 inset-x-0 h-1 ${tone.bar}`} />
                        <p className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                          {kpi.label}
                        </p>
                        <p className="text-2xl font-bold text-slate-900 tabular-nums mt-2 leading-tight">
                          {kpi.value}
                        </p>
                        {kpi.subtitle && (
                          <p className="text-xs text-slate-600 mt-1.5 leading-snug">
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
                  className="bg-white rounded-2xl border border-slate-200/90 p-4 print:hidden"
                  aria-label="Follow-up report suggestions"
                >
                  <p className="text-xs font-semibold text-slate-700 mb-2.5">
                    Explore further with one click:
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {activeEntry.report.followUpPrompts.map((fp) => (
                      <button
                        key={fp}
                        type="button"
                        onClick={() => handleGenerate(fp)}
                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-medium text-slate-800 inline-flex items-center gap-1.5 transition-colors focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        <Sparkles size={12} className={isSA ? 'text-[#C9A84C]' : 'text-emerald-600'} />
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
