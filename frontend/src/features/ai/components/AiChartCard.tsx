import { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  AreaChart,
  Area,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { BarChart3, TrendingUp, PieChart as PieIcon, Activity } from 'lucide-react';
import type { AiDashboardChart } from '../services/aiService';

interface Props {
  chart: AiDashboardChart;
  theme?: 'admin' | 'super_admin';
}

const ADMIN_PALETTE = ['#059669', '#2563eb', '#d97706', '#7c3aed', '#0891b2', '#dc2626'];
const SA_PALETTE = ['#7c3aed', '#C9A84C', '#2563eb', '#059669', '#e11d48', '#0891b2'];

function truncateTick(val: unknown): string {
  const s = String(val ?? '');
  return s.length > 14 ? `${s.slice(0, 13)}…` : s;
}

export default function AiChartCard({ chart, theme = 'admin' }: Props) {
  const [chartType, setChartType] = useState<AiDashboardChart['type']>(chart.type);
  const palette = theme === 'super_admin' ? SA_PALETTE : ADMIN_PALETTE;

  const data = useMemo(() => {
    return chart.points.map((pt) => {
      const row: Record<string, string | number> = { name: pt.label };
      chart.series.forEach((s, idx) => {
        row[s.name] = pt.values[idx] ?? 0;
      });
      return row;
    });
  }, [chart]);

  const pieData = useMemo(() => {
    const primaryKey = chart.series[0]?.name || 'Value';
    return data.map((d) => ({
      name: String(d.name),
      value: Number(d[primaryKey] ?? 0),
    }));
  }, [data, chart.series]);

  const canSwitchCartesian = chart.type !== 'pie' && chartType !== 'pie';

  return (
    <section
      className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-4 sm:p-5 flex flex-col gap-3 min-w-0"
      aria-label={chart.title}
    >
      {/* Header + User Control Chart Switcher */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-slate-900 leading-snug">{chart.title}</h3>
          {chart.subtitle && (
            <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{chart.subtitle}</p>
          )}
        </div>

        {/* Allow user to switch between Bar / Line / Area (or Pie if single series) */}
        <div
          className="inline-flex items-center rounded-lg bg-slate-100 p-0.5 border border-slate-200 flex-shrink-0 print:hidden"
          role="group"
          aria-label="Chart visualization type"
        >
          <button
            type="button"
            onClick={() => setChartType('bar')}
            title="Bar chart"
            aria-label="Bar chart view"
            className={[
              'p-1.5 rounded-md transition-colors',
              chartType === 'bar'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-500 hover:text-slate-800',
            ].join(' ')}
          >
            <BarChart3 size={13} />
          </button>
          <button
            type="button"
            onClick={() => setChartType('line')}
            title="Line chart"
            aria-label="Line chart view"
            className={[
              'p-1.5 rounded-md transition-colors',
              chartType === 'line'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-500 hover:text-slate-800',
            ].join(' ')}
          >
            <TrendingUp size={13} />
          </button>
          <button
            type="button"
            onClick={() => setChartType('area')}
            title="Area chart"
            aria-label="Area chart view"
            className={[
              'p-1.5 rounded-md transition-colors',
              chartType === 'area'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-500 hover:text-slate-800',
            ].join(' ')}
          >
            <Activity size={13} />
          </button>
          {chart.series.length === 1 && (
            <button
              type="button"
              onClick={() => setChartType('pie')}
              title="Pie chart"
              aria-label="Pie chart view"
              className={[
                'p-1.5 rounded-md transition-colors',
                chartType === 'pie'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-500 hover:text-slate-800',
              ].join(' ')}
            >
              <PieIcon size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Chart Canvas */}
      <div className="w-full h-[270px] min-w-0">
        {data.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-slate-500">
            No data points available for this chart.
          </div>
        ) : chartType === 'pie' ? (
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={pieData}
                dataKey="value"
                nameKey="name"
                cx="50%"
                cy="48%"
                innerRadius={52}
                outerRadius={88}
                paddingAngle={2}
              >
                {pieData.map((_, idx) => (
                  <Cell key={idx} fill={palette[idx % palette.length]} />
                ))}
              </Pie>
              <Tooltip
                contentStyle={{
                  backgroundColor: '#ffffff',
                  borderColor: '#e2e8f0',
                  borderRadius: '0.75rem',
                  fontSize: '12px',
                  boxShadow: '0 8px 20px -4px rgb(15 23 42 / 0.12)',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
            </PieChart>
          </ResponsiveContainer>
        ) : chartType === 'line' ? (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fontSize: 11, fill: '#475569' }}
                tickFormatter={truncateTick}
                axisLine={{ stroke: '#cbd5e1' }}
                tickLine={false}
              />
              <YAxis tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} tickLine={false} />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#ffffff',
                  borderColor: '#e2e8f0',
                  borderRadius: '0.75rem',
                  fontSize: '12px',
                  boxShadow: '0 8px 20px -4px rgb(15 23 42 / 0.12)',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              {chart.series.map((s, idx) => (
                <Line
                  key={s.name}
                  type="monotone"
                  dataKey={s.name}
                  name={s.unit ? `${s.name} (${s.unit})` : s.name}
                  stroke={palette[idx % palette.length]}
                  strokeWidth={2.5}
                  dot={{ r: 3.5 }}
                  activeDot={{ r: 5.5 }}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        ) : chartType === 'area' ? (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fontSize: 11, fill: '#475569' }}
                tickFormatter={truncateTick}
                axisLine={{ stroke: '#cbd5e1' }}
                tickLine={false}
              />
              <YAxis tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} tickLine={false} />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#ffffff',
                  borderColor: '#e2e8f0',
                  borderRadius: '0.75rem',
                  fontSize: '12px',
                  boxShadow: '0 8px 20px -4px rgb(15 23 42 / 0.12)',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              {chart.series.map((s, idx) => {
                const color = palette[idx % palette.length];
                return (
                  <Area
                    key={s.name}
                    type="monotone"
                    dataKey={s.name}
                    name={s.unit ? `${s.name} (${s.unit})` : s.name}
                    stroke={color}
                    fill={color}
                    fillOpacity={0.16}
                    strokeWidth={2}
                  />
                );
              })}
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fontSize: 11, fill: '#475569' }}
                tickFormatter={truncateTick}
                axisLine={{ stroke: '#cbd5e1' }}
                tickLine={false}
              />
              <YAxis tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} tickLine={false} />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#ffffff',
                  borderColor: '#e2e8f0',
                  borderRadius: '0.75rem',
                  fontSize: '12px',
                  boxShadow: '0 8px 20px -4px rgb(15 23 42 / 0.12)',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              {chart.series.map((s, idx) => (
                <Bar
                  key={s.name}
                  dataKey={s.name}
                  name={s.unit ? `${s.name} (${s.unit})` : s.name}
                  fill={palette[idx % palette.length]}
                  radius={[6, 6, 0, 0]}
                  maxBarSize={44}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* Axis context footer when provided */}
      {canSwitchCartesian && (chart.xLabel || chart.yLabel) && (
        <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1 border-t border-slate-100">
          <span>{chart.xLabel ? `X: ${chart.xLabel}` : ''}</span>
          <span>{chart.yLabel ? `Y: ${chart.yLabel}` : ''}</span>
        </div>
      )}
    </section>
  );
}
