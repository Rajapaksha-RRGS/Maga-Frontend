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
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 md:p-8"
      role="dialog"
      aria-modal="true"
      aria-label="Mäga AI Assistant"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-950/50 backdrop-blur-[3px] transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Centered floating rounded popup */}
      <div className="relative z-10 w-full max-w-3xl h-[84vh] max-h-[740px] min-h-[420px] rounded-3xl overflow-hidden bg-white dark:bg-obsidian-900 shadow-[0_24px_64px_-12px_rgba(0,0,0,0.45)] border border-slate-200 dark:border-obsidian-700 flex flex-col">
        <AiChatWorkspace variant="drawer" theme={theme} onClose={onClose} />
      </div>
    </div>
  );
}
