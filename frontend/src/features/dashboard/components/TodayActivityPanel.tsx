/**
 * TodayActivityPanel.tsx
 *
 * Analytics Panel: "Hours by Activity Code"
 * Harmonized with the dashboard's light pastel aesthetic.
 * Strictly scoped to the current tenant/project's actual activity codes and logged time entries.
 *
 * Unified Single Container Filter:
 * - [ Day ▾ ] [ Month ▾ ] [ Year ▾ ]
 * - Specific Day selected -> Filters for that specific day
 * - Day left as "Day" + Month & Year selected -> Filters for that entire month
 * - Month left as "Month" + Year selected -> Filters for that entire year
 * - One-click "Today" shortcut button
 * - Horizontal Bar Chart view with internal vertical scrolling and fixed panel height (h-[480px])
 * - Instant in-memory caching for snappy navigation
 */
import { useState, useMemo, useEffect, useRef } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  Cell,
  LabelList,
} from 'recharts';
import {
  Clock,
  Zap,
  Users,
  Activity,
  ArrowUpRight,
  Plus,
  Loader2,
  Calendar,
  BarChart3,
  List,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import type { BackendTimeEntry, ActivityCode } from '../../time-entries/services/timeEntryService';
import * as timeEntrySvc from '../../time-entries/services/timeEntryService';
import { useTheme } from '../../../context/ThemeContext';

interface SupervisorStatus {
  id: string;
  name: string;
  status: 'submitted' | 'in-progress' | 'not-started';
}

interface Props {
  totalSupervisors?: number;
  submittedCount?: number;
  inProgressCount?: number;
  supervisorStatuses?: SupervisorStatus[];
  todayEntries?: BackendTimeEntry[];
  activityCodes?: ActivityCode[];
}

const MONTHS = [
  { value: '01', label: 'Jan' },
  { value: '02', label: 'Feb' },
  { value: '03', label: 'Mar' },
  { value: '04', label: 'Apr' },
  { value: '05', label: 'May' },
  { value: '06', label: 'Jun' },
  { value: '07', label: 'Jul' },
  { value: '08', label: 'Aug' },
  { value: '09', label: 'Sep' },
  { value: '10', label: 'Oct' },
  { value: '11', label: 'Nov' },
  { value: '12', label: 'Dec' },
];

function getDaysInMonth(year: number, monthStr: string): number {
  if (!monthStr) return 31;
  const m = Number(monthStr);
  return new Date(year, m, 0).getDate();
}

function formatHours(val: number): string {
  if (val >= 1000) {
    return val.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  }
  return val.toFixed(1);
}

function formatCompactHours(val: unknown): string {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return '';
  if (num >= 1000) return `${(num / 1000).toFixed(1)}k`;
  return num % 1 === 0 ? `${num}h` : `${num.toFixed(1)}h`;
}

// ── Harmonious Soft Pastel Palettes for Construction Activities ──
const COLOR_PALETTES = [
  {
    fill: '#10B981',
    gradient: 'from-emerald-400 to-teal-400',
    bgLight: 'bg-emerald-50/70 dark:bg-emerald-500/10',
    border: 'border-emerald-200/80 dark:border-emerald-500/30',
    textColor: 'text-emerald-800 dark:text-emerald-300',
    badgeBg: 'bg-emerald-100/80 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300',
    otBadge: 'bg-emerald-100/60 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300',
  },
  {
    fill: '#3B82F6',
    gradient: 'from-sky-400 to-blue-400',
    bgLight: 'bg-blue-50/70 dark:bg-blue-500/10',
    border: 'border-blue-200/80 dark:border-blue-500/30',
    textColor: 'text-blue-800 dark:text-blue-300',
    badgeBg: 'bg-blue-100/80 dark:bg-blue-500/20 text-blue-800 dark:text-blue-300',
    otBadge: 'bg-blue-100/60 dark:bg-blue-500/20 text-blue-800 dark:text-blue-300',
  },
  {
    fill: '#8B5CF6',
    gradient: 'from-purple-400 to-indigo-300',
    bgLight: 'bg-purple-50/70 dark:bg-purple-500/10',
    border: 'border-purple-200/80 dark:border-purple-500/30',
    textColor: 'text-purple-800 dark:text-purple-300',
    badgeBg: 'bg-purple-100/80 dark:bg-purple-500/20 text-purple-800 dark:text-purple-300',
    otBadge: 'bg-purple-100/60 dark:bg-purple-500/20 text-purple-800 dark:text-purple-300',
  },
  {
    fill: '#F59E0B',
    gradient: 'from-amber-400 to-orange-300',
    bgLight: 'bg-amber-50/70 dark:bg-amber-500/10',
    border: 'border-amber-200/80 dark:border-amber-500/30',
    textColor: 'text-amber-800 dark:text-amber-300',
    badgeBg: 'bg-amber-100/80 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300',
    otBadge: 'bg-amber-100/60 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300',
  },
  {
    fill: '#F43F5E',
    gradient: 'from-rose-400 to-pink-300',
    bgLight: 'bg-rose-50/70 dark:bg-rose-500/10',
    border: 'border-rose-200/80 dark:border-rose-500/30',
    textColor: 'text-rose-800 dark:text-rose-300',
    badgeBg: 'bg-rose-100/80 dark:bg-rose-500/20 text-rose-800 dark:text-rose-300',
    otBadge: 'bg-rose-100/60 dark:bg-rose-500/20 text-rose-800 dark:text-rose-300',
  },
  {
    fill: '#06B6D4',
    gradient: 'from-cyan-400 to-teal-300',
    bgLight: 'bg-cyan-50/70 dark:bg-cyan-500/10',
    border: 'border-cyan-200/80 dark:border-cyan-500/30',
    textColor: 'text-cyan-800 dark:text-cyan-300',
    badgeBg: 'bg-cyan-100/80 dark:bg-cyan-500/20 text-cyan-800 dark:text-cyan-300',
    otBadge: 'bg-cyan-100/60 dark:bg-cyan-500/20 text-cyan-800 dark:text-cyan-300',
  },
];

interface ActivityChartDatum {
  code: string;
  name: string;
  hours: number;
  pct: number;
  workers: number;
  fill: string;
}

interface ActivityTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: ActivityChartDatum }>;
}

function ActivityBarTooltip({ active, payload }: ActivityTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-xl border border-slate-200 dark:border-[#27272A] bg-white/95 dark:bg-[#121215]/95 backdrop-blur-md px-3 py-2.5 shadow-lg text-xs max-w-[240px]">
      <div className="flex items-center gap-2 mb-1">
        <span
          className="w-2.5 h-2.5 rounded-xs shrink-0"
          style={{ backgroundColor: d.fill }}
        />
        <span className="font-mono font-bold text-slate-900 dark:text-[#FAFAFA]">
          {d.code}
        </span>
      </div>
      <p className="text-[11px] text-slate-600 dark:text-[#A1A1AA] mb-2 leading-snug">
        {d.name}
      </p>
      <div className="flex items-center justify-between gap-4 border-t border-slate-100 dark:border-[#27272A] pt-1.5 font-mono">
        <span className="font-bold text-slate-900 dark:text-[#FAFAFA]">
          {formatHours(d.hours)}h ({d.pct}%)
        </span>
        <span className="text-[11px] text-slate-500 dark:text-[#71717A]">
          {d.workers} worker{d.workers !== 1 ? 's' : ''}
        </span>
      </div>
    </div>
  );
}

export default function TodayActivityPanel({
  todayEntries = [],
  activityCodes = [],
}: Props) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [viewMode, setViewMode] = useState<'chart' | 'list'>('chart');
  // Current calendar snapshot
  const now = useMemo(() => new Date(), []);
  const currentY = useMemo(() => now.getFullYear(), [now]);
  const currentM = useMemo(() => String(now.getMonth() + 1).padStart(2, '0'), [now]);
  const currentD = useMemo(() => String(now.getDate()).padStart(2, '0'), [now]);
  const todayStr = useMemo(() => `${currentY}-${currentM}-${currentD}`, [currentY, currentM, currentD]);

  // Unified Filter States (defaults to Today)
  const [selectedYear, setSelectedYear] = useState<number>(currentY);
  const [selectedMonth, setSelectedMonth] = useState<string>(currentM);
  const [selectedDay, setSelectedDay] = useState<string>(currentD);

  // Data & Loading States
  const [entries, setEntries] = useState<BackendTimeEntry[]>(todayEntries || []);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const cacheRef = useRef<Record<string, BackendTimeEntry[]>>({});

  // Dynamic Year Options (Current year + 1 down to -4 years)
  const yearOptions = useMemo(() => {
    const list: number[] = [];
    for (let y = currentY + 1; y >= currentY - 4; y--) {
      list.push(y);
    }
    return list;
  }, [currentY]);

  // Available days in selected month (1..28/29/30/31)
  const daysInSelectedMonth = useMemo(() => {
    const max = getDaysInMonth(selectedYear, selectedMonth);
    const arr: string[] = [];
    for (let i = 1; i <= max; i++) {
      arr.push(String(i).padStart(2, '0'));
    }
    return arr;
  }, [selectedYear, selectedMonth]);

  // Clamp day if month change causes day to exceed max days
  useEffect(() => {
    if (selectedDay && selectedMonth) {
      const max = getDaysInMonth(selectedYear, selectedMonth);
      if (Number(selectedDay) > max) {
        setSelectedDay(String(max).padStart(2, '0'));
      }
    }
  }, [selectedYear, selectedMonth, selectedDay]);

  // Compute Active Query Range & Display Labels
  const { startDate, endDate, queryMode, displayLabel, badgeLabel, isToday } = useMemo(() => {
    // 1. Year Mode: Month is not selected ("Month")
    if (!selectedMonth) {
      return {
        startDate: `${selectedYear}-01-01`,
        endDate: `${selectedYear}-12-31`,
        queryMode: 'year' as const,
        displayLabel: `Year ${selectedYear}`,
        badgeLabel: `● Year ${selectedYear} (Full Year)`,
        isToday: false,
      };
    }

    const monthObj = MONTHS.find((m) => m.value === selectedMonth);
    const monthName = monthObj ? monthObj.label : selectedMonth;

    // 2. Month Mode: Day is not selected ("Day"), but Month is selected
    if (!selectedDay) {
      const maxDays = getDaysInMonth(selectedYear, selectedMonth);
      return {
        startDate: `${selectedYear}-${selectedMonth}-01`,
        endDate: `${selectedYear}-${selectedMonth}-${String(maxDays).padStart(2, '0')}`,
        queryMode: 'month' as const,
        displayLabel: `${monthName} ${selectedYear}`,
        badgeLabel: `● ${monthName} ${selectedYear} (Full Month)`,
        isToday: false,
      };
    }

    // 3. Day Mode: Specific Day, Month, and Year are all selected
    const dateStr = `${selectedYear}-${selectedMonth}-${selectedDay}`;
    const isMatchToday = dateStr === todayStr;

    return {
      startDate: dateStr,
      endDate: dateStr,
      queryMode: 'day' as const,
      displayLabel: isMatchToday ? 'Today' : `${selectedDay} ${monthName} ${selectedYear}`,
      badgeLabel: isMatchToday ? '● Live Today' : `● ${selectedDay} ${monthName} ${selectedYear}`,
      isToday: isMatchToday,
    };
  }, [selectedYear, selectedMonth, selectedDay, todayStr]);

  // Fetch entries when active query range changes
  useEffect(() => {
    // If Day mode viewing Today and we already have todayEntries from props
    if (queryMode === 'day' && isToday && todayEntries && todayEntries.length > 0) {
      setEntries(todayEntries);
      setIsLoading(false);
      return;
    }

    const cacheKey = `${queryMode}_${startDate}_${endDate}`;
    if (cacheRef.current[cacheKey]) {
      setEntries(cacheRef.current[cacheKey]);
      setIsLoading(false);
      return;
    }

    let isMounted = true;
    setIsLoading(true);

    const fetchPromise = queryMode === 'day'
      ? timeEntrySvc.getTimeEntries(undefined, startDate)
      : timeEntrySvc.getTimeEntries(undefined, undefined, startDate, endDate);

    fetchPromise
      .then((data) => {
        if (!isMounted) return;
        const list = Array.isArray(data) ? data : [];
        cacheRef.current[cacheKey] = list;
        setEntries(list);
      })
      .catch((err) => {
        console.error('Failed to fetch activity code entries:', err);
        if (isMounted) setEntries([]);
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [queryMode, startDate, endDate, isToday, todayEntries]);

  // Sync todayEntries when props update while on today
  useEffect(() => {
    if (queryMode === 'day' && isToday && todayEntries && todayEntries.length > 0) {
      setEntries(todayEntries);
    }
  }, [todayEntries, queryMode, isToday]);

  // Map project activity codes for title/description lookup
  const activityCodeMap = useMemo(() => {
    const map = new Map<string, string>();
    (activityCodes || []).forEach((ac) => {
      if (ac.code) {
        map.set(ac.code.toLowerCase(), ac.description || ac.code);
      }
      if (ac.id) {
        map.set(ac.id, ac.description || ac.code);
      }
    });
    return map;
  }, [activityCodes]);

  // Aggregate entries by Activity Code
  const { isLive, items, totalHours, totalOtHours, totalWorkers } = useMemo(() => {
    const map = new Map<string, {
      code: string;
      name: string;
      trade: string;
      category: string;
      regularHours: number;
      otHours: number;
      hours: number;
      workerIds: Set<string>;
    }>();

    const allWorkerIds = new Set<string>();
    (entries || []).forEach((entry) => {
      (entry.activitySplits || []).forEach((split) => {
        const rawCode = split.activityCode?.code || (split.activityCodeId ? `ACT-${split.activityCodeId.slice(0, 4)}` : '');
        const code = rawCode || 'GENERAL';
        const name =
          split.activityCode?.description ||
          activityCodeMap.get(code.toLowerCase()) ||
          activityCodeMap.get(split.activityCodeId) ||
          split.activityCode?.code ||
          'General Construction Activity';

        const splitHours = Number(split.hours) || 0;
        if (splitHours <= 0) return;

        if (!map.has(code)) {
          map.set(code, {
            code,
            name,
            trade: 'Site Works',
            category: 'Civil',
            regularHours: 0,
            otHours: 0,
            hours: 0,
            workerIds: new Set<string>(),
          });
        }

        const item = map.get(code)!;
        item.regularHours += splitHours;
        item.hours += splitHours;
        if (entry.employeeId) {
          item.workerIds.add(entry.employeeId);
          allWorkerIds.add(entry.employeeId);
        }
      });
    });

    const activeList = Array.from(map.values())
      .filter((item) => item.hours > 0)
      .map((item, idx) => {
        const theme = COLOR_PALETTES[idx % COLOR_PALETTES.length];
        return {
          ...item,
          workers: item.workerIds.size || 1,
          ...theme,
        };
      })
      .sort((a, b) => b.hours - a.hours);

    if (activeList.length > 0) {
      const totH = activeList.reduce((sum, i) => sum + i.hours, 0);
      const totOt = activeList.reduce((sum, i) => sum + i.otHours, 0);

      return {
        isLive: true,
        items: activeList,
        totalHours: totH,
        totalOtHours: totOt,
        totalWorkers: allWorkerIds.size,
      };
    }

    // If no live logged hours, show project's configured activity codes with 0h
    const projectCodesList = (activityCodes || []).slice(0, 8).map((ac, idx) => {
      const theme = COLOR_PALETTES[idx % COLOR_PALETTES.length];
      return {
        code: ac.code,
        name: ac.description || ac.code,
        trade: 'Site Task',
        category: 'Project Code',
        regularHours: 0,
        otHours: 0,
        hours: 0,
        workers: 0,
        ...theme,
      };
    });

    return {
      isLive: false,
      items: projectCodesList,
      totalHours: 0,
      totalOtHours: 0,
      totalWorkers: 0,
    };
  }, [entries, activityCodes, activityCodeMap]);

  // Group overflow beyond top 10 into "OTHERS" so X-axis labels remain legible on the Bar Chart.
  const chartData = useMemo<ActivityChartDatum[]>(() => {
    if (!isLive || totalHours <= 0) return [];
    const maxIndividual = 10;
    const primary = items.slice(0, maxIndividual);
    const overflow = items.slice(maxIndividual);

    const mapped: ActivityChartDatum[] = primary.map((item) => ({
      code: item.code,
      name: item.name,
      hours: Number(item.hours.toFixed(1)),
      pct: Math.round((item.hours / totalHours) * 100),
      workers: item.workers,
      fill: item.fill,
    }));

    if (overflow.length > 0) {
      const otherHours = overflow.reduce((s, i) => s + i.hours, 0);
      const otherWorkers = overflow.reduce((s, i) => s + i.workers, 0);
      mapped.push({
        code: 'OTHERS',
        name: `${overflow.length} other activity code${overflow.length !== 1 ? 's' : ''} (switch to List to view all)`,
        hours: Number(otherHours.toFixed(1)),
        pct: Math.round((otherHours / totalHours) * 100),
        workers: otherWorkers,
        fill: isDark ? '#52525B' : '#94A3B8',
      });
    }

    return mapped;
  }, [isLive, items, totalHours, isDark]);

  return (
    <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200/80 dark:border-obsidian-700 shadow-xs p-5 flex flex-col h-[480px] transition-colors">
      {/* ── Header ──────────────────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 flex-shrink-0 mb-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-sm font-bold text-slate-800 dark:text-zinc-100 flex items-center gap-1.5">
              <Activity size={16} className="text-emerald-600 dark:text-emerald-400" />
              Hours by Activity Code
            </h2>
            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
              isLive
                ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200/80 dark:border-emerald-500/30'
                : 'bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300 border border-slate-200/80 dark:border-obsidian-700'
            }`}>
              {isLive ? badgeLabel : `${displayLabel} (0h)`}
            </span>
          </div>
          <p className="text-[11px] text-slate-400 dark:text-zinc-400 mt-0.5">
            Man-hours distribution across site construction tasks
          </p>
        </div>

        {/* ── Unified Single Container Filter: [ Day ▾ ] [ Month ▾ ] [ Year ▾ ] ── */}
        <div className="flex items-center gap-2 flex-wrap self-end sm:self-auto">
          <div className="inline-flex items-center bg-slate-50 dark:bg-obsidian-850 border border-slate-200/90 dark:border-obsidian-700 rounded-xl p-1 shadow-2xs divide-x divide-slate-200/80">
            {/* Day Dropdown */}
            <div className="relative px-1">
              <select
                value={selectedDay}
                disabled={!selectedMonth}
                onChange={(e) => setSelectedDay(e.target.value)}
                className={`text-xs bg-transparent border-none focus:outline-none cursor-pointer py-1 pr-3 pl-1 transition-colors ${
                  !selectedMonth
                    ? 'text-slate-300 dark:text-zinc-600 cursor-not-allowed font-medium'
                    : selectedDay
                    ? 'text-slate-800 dark:text-zinc-100 font-bold'
                    : 'text-slate-400 dark:text-zinc-400 font-medium'
                }`}
                title={
                  !selectedMonth
                    ? 'Select a Month first to pick a Day'
                    : 'Pick a Day, or select "Day" to view the full month'
                }
              >
                <option value="">Day</option>
                {daysInSelectedMonth.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>

            {/* Month Dropdown */}
            <div className="relative px-1">
              <select
                value={selectedMonth}
                onChange={(e) => {
                  const newMonth = e.target.value;
                  setSelectedMonth(newMonth);
                  if (!newMonth) {
                    setSelectedDay('');
                  }
                }}
                className={`text-xs bg-transparent border-none focus:outline-none cursor-pointer py-1 pr-3 pl-1 transition-colors ${
                  selectedMonth ? 'text-slate-800 dark:text-zinc-100 font-bold' : 'text-slate-400 dark:text-zinc-400 font-medium'
                }`}
                title='Pick a Month, or select "Month" to view the full year'
              >
                <option value="">Month</option>
                {MONTHS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Year Dropdown */}
            <div className="relative px-1">
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="text-xs font-bold text-slate-800 dark:text-zinc-100 bg-transparent border-none focus:outline-none cursor-pointer py-1 pr-3 pl-1"
                title="Select Year"
              >
                {yearOptions.map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Quick "Today" Button if filter is not currently on Today */}
          {(!isToday || !selectedDay || !selectedMonth || selectedYear !== currentY) && (
            <button
              type="button"
              onClick={() => {
                setSelectedYear(currentY);
                setSelectedMonth(currentM);
                setSelectedDay(currentD);
              }}
              className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 border border-emerald-200/80 dark:border-emerald-500/30 px-2 py-1.5 rounded-xl transition-all shadow-2xs flex items-center gap-1"
              title="Reset to Today"
            >
              <Calendar size={12} className="text-emerald-600 dark:text-emerald-400" />
            </button>
          )}

          {/* View Switcher: Bar Chart vs Ranked List */}
          <div
            role="group"
            aria-label="Chart view toggle"
            className="inline-flex items-center bg-slate-100 dark:bg-[#18181B] border border-slate-200/90 dark:border-[#27272A] rounded-xl p-0.5"
          >
            <button
              type="button"
              onClick={() => setViewMode('chart')}
              aria-pressed={viewMode === 'chart'}
              title="Bar chart view"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                viewMode === 'chart'
                  ? 'bg-white dark:bg-[#27272A] text-slate-900 dark:text-[#FAFAFA] shadow-2xs'
                  : 'text-slate-500 dark:text-[#A1A1AA] hover:text-slate-800 dark:hover:text-[#FAFAFA]'
              }`}
            >
              <BarChart3 size={13} />
              <span className="hidden sm:inline">Chart</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-pressed={viewMode === 'list'}
              title="List view"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-white dark:bg-[#27272A] text-slate-900 dark:text-[#FAFAFA] shadow-2xs'
                  : 'text-slate-500 dark:text-[#A1A1AA] hover:text-slate-800 dark:hover:text-[#FAFAFA]'
              }`}
            >
              <List size={13} />
              <span className="hidden sm:inline">List</span>
            </button>
          </div>
        </div>
      </div>

      {/* ── KPI Summary Bar in Soft Pastel Tones ────────────────────────── */}
      <div className="grid grid-cols-3 gap-2.5 p-2.5 rounded-xl bg-slate-50/70 dark:bg-obsidian-850/70 border border-slate-100 dark:border-obsidian-700 text-xs flex-shrink-0 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-100 dark:border-emerald-500/25 flex items-center justify-center flex-shrink-0">
            <Clock size={14} />
          </div>
          <div className="min-w-0">
            <span className="text-[10px] text-slate-400 dark:text-zinc-400 block leading-tight font-medium">Total Hours</span>
            <span className="font-bold text-slate-800 dark:text-zinc-100 font-mono text-sm leading-tight truncate block">
              {formatHours(totalHours)}h
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-100 dark:border-amber-500/30 flex items-center justify-center flex-shrink-0">
            <Zap size={14} />
          </div>
          <div className="min-w-0">
            <span className="text-[10px] text-slate-400 dark:text-zinc-400 block leading-tight font-medium">Total OT</span>
            <span className="font-bold text-amber-700 dark:text-amber-400 font-mono text-sm leading-tight truncate block">
              +{formatHours(totalOtHours)}h
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 border border-blue-100 dark:border-blue-500/25 flex items-center justify-center flex-shrink-0">
            <Users size={14} />
          </div>
          <div className="min-w-0">
            <span className="text-[10px] text-slate-400 dark:text-zinc-400 block leading-tight font-medium">
              {isToday ? 'Deployed' : 'Active'}
            </span>
            <span className="font-bold text-slate-800 dark:text-zinc-100 font-mono text-sm leading-tight truncate block">
              {totalWorkers} workers
            </span>
          </div>
        </div>
      </div>

      {/* ── Middle Scrollable Visualization Area (Fixed Height with Internal Scroll) ── */}
      {isLoading ? (
        <div className="flex-1 min-h-0 flex flex-col items-center justify-center py-10 gap-2">
          <Loader2 size={24} className="text-emerald-500 animate-spin" />
          <p className="text-xs text-slate-500 dark:text-zinc-400 font-medium">Loading {displayLabel} data...</p>
        </div>
      ) : items.length === 0 ? (
        /* Empty State */
        <div className="flex-1 min-h-0 flex flex-col items-center justify-center py-8 px-4 text-center border border-dashed border-slate-200 dark:border-obsidian-700 rounded-xl bg-slate-50/50 dark:bg-obsidian-850/50">
          <div className="w-10 h-10 rounded-xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 flex items-center justify-center mb-2.5 shadow-2xs">
            <Activity size={18} className="text-slate-400 dark:text-zinc-400" />
          </div>
          <p className="text-xs font-bold text-slate-700 dark:text-zinc-200">No Activity Hours Recorded</p>
          <p className="text-[11px] text-slate-400 dark:text-zinc-400 mt-1 max-w-xs">
            No logged hours found for {displayLabel}.
          </p>
          <Link
            to="/admin/activity-codes"
            className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition-colors shadow-2xs"
          >
            <Plus size={13} />
            <span>Manage Activity Codes</span>
          </Link>
        </div>
      ) : viewMode === 'chart' ? (
        isLive && chartData.length > 0 ? (
          <div className="flex-1 min-h-0 w-full pt-1 pb-1">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={chartData}
                margin={{ top: 20, right: 12, left: -12, bottom: chartData.length > 5 ? 24 : 8 }}
                barCategoryGap="24%"
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke={isDark ? '#27272A' : '#E2E8F0'}
                />
                <XAxis
                  dataKey="code"
                  axisLine={{ stroke: isDark ? '#27272A' : '#CFD6E0' }}
                  tickLine={false}
                  interval={0}
                  angle={chartData.length > 5 ? -28 : 0}
                  textAnchor={chartData.length > 5 ? 'end' : 'middle'}
                  height={chartData.length > 5 ? 44 : 28}
                  tick={{
                    fill: isDark ? '#A1A1AA' : '#475569',
                    fontSize: 10,
                    fontWeight: 600,
                    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                  }}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: isDark ? '#71717A' : '#64748B', fontSize: 10 }}
                  tickFormatter={(v) => (Number(v) >= 1000 ? `${(Number(v) / 1000).toFixed(1)}k` : `${v}`)}
                />
                <RechartsTooltip
                  cursor={{ fill: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.04)' }}
                  content={<ActivityBarTooltip />}
                />
                <Bar dataKey="hours" radius={[6, 6, 0, 0]} maxBarSize={44}>
                  {chartData.map((entry) => (
                    <Cell key={entry.code} fill={entry.fill} />
                  ))}
                  <LabelList
                    dataKey="hours"
                    position="top"
                    formatter={formatCompactHours}
                    style={{
                      fill: isDark ? '#FAFAFA' : '#0F172A',
                      fontSize: 10,
                      fontWeight: 700,
                      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                    }}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col items-center justify-center py-8 px-4 text-center border border-dashed border-slate-200 dark:border-[#27272A] rounded-xl bg-slate-50/50 dark:bg-[#18181B]/60">
            <div className="w-10 h-10 rounded-xl bg-white dark:bg-[#121215] border border-slate-200 dark:border-[#27272A] flex items-center justify-center mb-2.5 shadow-2xs">
              <BarChart3 size={18} className="text-slate-400 dark:text-[#71717A]" />
            </div>
            <p className="text-xs font-bold text-slate-700 dark:text-[#FAFAFA]">No Activity Hours Recorded</p>
            <p className="text-[11px] text-slate-400 dark:text-[#A1A1AA] mt-1 max-w-xs">
              No logged hours found for {displayLabel}.
            </p>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1F1F24] hover:bg-slate-200 dark:hover:bg-[#27272A] text-slate-700 dark:text-[#FAFAFA] text-xs font-semibold transition-colors cursor-pointer"
            >
              <List size={13} />
              <span>View Configured Codes ({items.length})</span>
            </button>
          </div>
        )
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto pr-1.5 custom-scrollbar">
          {/* ── Visualization: Ranked Progress List View ── */}
          <div className="space-y-3 pt-0.5 pb-2">
            {items.map((act, index) => {
              const pct = totalHours > 0 ? Math.round((act.hours / totalHours) * 100) : 0;
              return (
                <div key={act.code} className="space-y-1.5 group">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 min-w-0 pr-2">
                      <span className="w-4 text-[10px] font-bold text-slate-400 dark:text-zinc-400">#{index + 1}</span>
                      <span className="font-mono font-bold text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-obsidian-800 text-slate-700 dark:text-zinc-200 border border-slate-200/60 dark:border-obsidian-700">
                        {act.code}
                      </span>
                      <span className="font-semibold text-slate-700 dark:text-zinc-200 truncate text-[11px]" title={act.name}>
                        {act.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0 font-mono text-right">
                      <span className="font-bold text-slate-800 dark:text-zinc-100 text-xs">
                        {formatHours(act.hours)}h
                      </span>
                      {act.otHours > 0 && (
                        <span className="text-[9px] text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10 border border-amber-200/60 dark:border-amber-500/30 px-1.5 py-0.2 rounded-full font-semibold hidden sm:inline">
                          +{formatHours(act.otHours)}h OT
                        </span>
                      )}
                      <span className="text-[10px] text-slate-400 dark:text-zinc-400 w-8 text-right font-semibold">
                        {pct}%
                      </span>
                    </div>
                  </div>

                  {/* Progress Bar with soft pastel gradient */}
                  <div className="h-2 w-full bg-slate-100 dark:bg-obsidian-800 rounded-full overflow-hidden flex">
                    <div
                      className={`h-full bg-gradient-to-r ${act.gradient} rounded-full transition-all duration-500`}
                      style={{ width: `${totalHours > 0 ? Math.max(3, pct) : 0}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Footer Link (Pinned at Bottom) ─────────────────────────────────── */}
      <div className="pt-2 border-t border-slate-100 dark:border-obsidian-700 flex items-center justify-between text-xs flex-shrink-0 mt-auto">
        <span className="text-[11px] text-slate-400 dark:text-zinc-400">
          {isLive
            ? `Showing ${items.length} active tasks (${displayLabel})`
            : `${items.length} project codes configured`}
        </span>
        <div className="flex items-center gap-3">
          <Link
            to="/admin/activity-codes"
            className="text-xs font-semibold text-slate-600 dark:text-zinc-300 hover:text-slate-800 dark:hover:text-zinc-100 hover:underline flex items-center gap-1 transition-colors"
          >
            <span>Activity Codes</span>
          </Link>
          <span className="text-slate-200">•</span>
          <Link
            to="/admin/reports"
            className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:text-emerald-800 hover:underline flex items-center gap-1 transition-colors"
          >
            <span>Full Labor Report</span>
            <ArrowUpRight size={13} />
          </Link>
        </div>
      </div>
    </div>
  );
}
