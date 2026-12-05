/**
 * SupervisorCardList.tsx — Mobile card rendering for supervisor list.
 */
import CardList from '../../../components/CardList';
import StatusBadge from '../../../components/StatusBadge';
import { KeyRound, UserX, Trash2 } from 'lucide-react';
import type { Supervisor } from '../services/supervisorService';

interface Props {
  data: Supervisor[];
  onCardClick: (s: Supervisor) => void;
  onResetPassword: (id: string) => void;
  onDeactivate: (id: string) => void;
  onDelete?: (id: string) => void;
}

export default function SupervisorCardList({ data, onCardClick, onResetPassword, onDeactivate, onDelete }: Props) {
  return (
    <CardList data={data} keyField="id" renderCard={(sup) => (
      <div className="rounded-lg border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 px-4 py-3">
        <button
          onClick={() => onCardClick(sup)}
          className="w-full text-left flex items-center gap-3 mb-2"
        >
          <div className="w-9 h-9 rounded-full bg-slate-100 dark:bg-obsidian-800 flex items-center justify-center flex-shrink-0">
            <span className="text-sm font-medium text-slate-600 dark:text-zinc-300">{sup.fullName.charAt(0)}</span>
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-slate-800 dark:text-zinc-100">{sup.fullName}</p>
            <p className="text-xs text-slate-500 dark:text-zinc-400 truncate font-mono">{sup.username}</p>
          </div>
          <StatusBadge status={sup.status} />
        </button>
        <div className="flex items-center gap-2 pl-12">
          {sup.linkedEmployeeName && (
            <span className="text-xs text-slate-400 dark:text-zinc-400">Linked: {sup.linkedEmployeeName}</span>
          )}
          <div className="ml-auto flex gap-1">
            <button onClick={() => onResetPassword(sup.id)} title="Reset password" className="w-9 h-9 rounded-md flex items-center justify-center text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-obsidian-800 transition-colors">
              <KeyRound size={14} />
            </button>
            {sup.status === 'active' && (
              <button onClick={() => onDeactivate(sup.id)} title="Deactivate" className="w-9 h-9 rounded-md flex items-center justify-center text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-obsidian-800 transition-colors">
                <UserX size={14} />
              </button>
            )}
            {onDelete && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  if (window.confirm(`Are you sure you want to delete supervisor "${sup.fullName}"?`)) {
                    onDelete(sup.id);
                  }
                }}
                title="Delete"
                className="w-9 h-9 rounded-md flex items-center justify-center text-red-500 hover:bg-red-50 dark:hover:bg-red-500/15 transition-colors"
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
        </div>
      </div>
    )} />
  );
}
