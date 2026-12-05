import { useEffect } from 'react';
import AiChatWorkspace from './AiChatWorkspace';

interface Props {
  open: boolean;
  onClose: () => void;
  theme?: 'admin' | 'super_admin';
}

export default function AiAssistantDrawer({ open, onClose, theme = 'admin' }: Props) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Mäga AI Assistant">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-950/45 backdrop-blur-[2px] transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Slide-over panel */}
      <div className="relative z-10 w-full max-w-xl h-full bg-white dark:bg-obsidian-900 shadow-2xl border-l border-slate-200 dark:border-obsidian-700 flex flex-col">
        <AiChatWorkspace variant="drawer" theme={theme} onClose={onClose} />
      </div>
    </div>
  );
}
