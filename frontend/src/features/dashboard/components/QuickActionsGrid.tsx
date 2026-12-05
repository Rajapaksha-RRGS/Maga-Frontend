/**
 * QuickActionsGrid.tsx
 *
 * 6 shortcut cards for the most commonly used admin pages.
 * Emerald primary, blue secondary.
 */
import { Link } from 'react-router-dom';
import {
  ClipboardList,
  Cog,
  Truck,
  CheckCircle2,
  BarChart3,
  Users,
  ArrowRight,
  Clock,
} from 'lucide-react';

interface QuickAction {
  label: string;
  description: string;
  to: string;
  icon: React.ReactNode;
  accent: string;
  accentBg: string;
}

const ACTIONS: QuickAction[] = [
  {
    label: 'Daily Time Entry',
    description: 'Log supervisor labor & plant hours',
    to: '/admin/time-entry',
    icon: <Clock size={20} />,
    accent: 'text-blue-600 dark:text-blue-400',
    accentBg: 'bg-blue-50 dark:bg-blue-500/10 group-hover:bg-blue-100 dark:group-hover:bg-blue-500/20',
  },
  {
    label: 'Labour assign',
    description: 'Assign employees to supervisors',
    to: '/admin/assignments/labour',
    icon: <ClipboardList size={20} />,
    accent: 'text-emerald-600 dark:text-emerald-400',
    accentBg: 'bg-emerald-50 dark:bg-emerald-500/10 group-hover:bg-emerald-100 dark:group-hover:bg-emerald-500/20',
  },
  {
    label: 'Operator assign',
    description: 'Assign operators to equipment',
    to: '/admin/assignments/operator',
    icon: <Cog size={20} />,
    accent: 'text-blue-600 dark:text-blue-400',
    accentBg: 'bg-blue-50 dark:bg-blue-500/10 group-hover:bg-blue-100 dark:group-hover:bg-blue-500/20',
  },
  {
    label: 'Equipment assign',
    description: 'Schedule equipment for today',
    to: '/admin/assignments/equipment',
    icon: <Truck size={20} />,
    accent: 'text-indigo-600 dark:text-indigo-400',
    accentBg: 'bg-indigo-50 dark:bg-indigo-500/10 group-hover:bg-indigo-100 dark:group-hover:bg-indigo-500/20',
  },
  {
    label: 'Approvals',
    description: 'Review and approve daily sheets',
    to: '/admin/approvals',
    icon: <CheckCircle2 size={20} />,
    accent: 'text-emerald-600 dark:text-emerald-400',
    accentBg: 'bg-emerald-50 dark:bg-emerald-500/10 group-hover:bg-emerald-100 dark:group-hover:bg-emerald-500/20',
  },
  {
    label: 'Reports',
    description: 'Export payroll & ERP reports',
    to: '/admin/reports',
    icon: <BarChart3 size={20} />,
    accent: 'text-blue-600 dark:text-blue-400',
    accentBg: 'bg-blue-50 dark:bg-blue-500/10 group-hover:bg-blue-100 dark:group-hover:bg-blue-500/20',
  },
  {
    label: 'Employee master',
    description: 'Manage employee records',
    to: '/admin/employees',
    icon: <Users size={20} />,
    accent: 'text-indigo-600 dark:text-indigo-400',
    accentBg: 'bg-indigo-50 dark:bg-indigo-500/10 group-hover:bg-indigo-100 dark:group-hover:bg-indigo-500/20',
  },
];

export default function QuickActionsGrid() {
  return (
    <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200/80 dark:border-obsidian-700 shadow-sm p-5 flex flex-col gap-4">
      <h2 className="text-sm font-semibold text-slate-800 dark:text-zinc-100">Quick actions</h2>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-3.5">
        {ACTIONS.map((action) => (
          <Link
            key={action.to}
            to={action.to}
            className="group flex flex-col gap-3 p-4 rounded-xl border border-slate-100 dark:border-obsidian-700 hover:border-slate-200 hover:shadow-sm transition-all bg-slate-50/50 dark:bg-obsidian-850/50 hover:bg-white dark:hover:bg-obsidian-800"
          >
            <div className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors ${action.accentBg} ${action.accent}`}>
              {action.icon}
            </div>
            <div className="flex-1">
              <p className="text-xs font-semibold text-slate-800 dark:text-zinc-100 leading-tight">{action.label}</p>
              <p className="text-[11px] text-slate-400 dark:text-zinc-400 mt-0.5 leading-tight">{action.description}</p>
            </div>
            <ArrowRight
              size={13}
              className={`${action.accent} opacity-0 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all`}
            />
          </Link>
        ))}
      </div>
    </div>
  );
}
