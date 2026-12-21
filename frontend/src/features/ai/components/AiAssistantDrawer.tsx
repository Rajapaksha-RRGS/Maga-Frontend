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
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 md:p-7"
      role="dialog"
      aria-modal="true"
      aria-label="Mäga AI Assistant"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-950/55 dark:bg-black/70 backdrop-blur-sm transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Spacious floating copilot modal */}
      <div
        className={[
          'relative z-10 w-full max-w-4xl h-[88vh] max-h-[800px] min-h-[460px]',
          'rounded-3xl overflow-hidden flex flex-col',
          'bg-[#F4F6F9] dark:bg-[#0C0C0F]',
          'border border-[#CFD6E0] dark:border-[#27272A]',
          'shadow-[0_32px_90px_-20px_rgba(15,23,42,0.45)] dark:shadow-[0_32px_90px_-20px_rgba(0,0,0,0.8)]',
          'animate-in fade-in zoom-in-95 duration-200',
        ].join(' ')}
      >
        <AiChatWorkspace variant="drawer" theme={theme} onClose={onClose} />
      </div>
    </div>
  );
}
