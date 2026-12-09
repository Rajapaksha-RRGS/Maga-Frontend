import { useState, useEffect, useRef, useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import AiAssistantDrawer from './AiAssistantDrawer';

interface Props {
  theme?: 'admin' | 'super_admin';
}

interface Position {
  x: number;
  y: number;
}

const ORB_SIZE = 56;
const EDGE_MARGIN = 16;
const DRAG_THRESHOLD_PX = 5;
const STORAGE_KEY = 'maga_ai_orb_position';

function clampPosition(x: number, y: number): Position {
  if (typeof window === 'undefined') return { x, y };
  const maxX = Math.max(EDGE_MARGIN, window.innerWidth - ORB_SIZE - EDGE_MARGIN);
  const maxY = Math.max(EDGE_MARGIN, window.innerHeight - ORB_SIZE - EDGE_MARGIN);
  return {
    x: Math.min(Math.max(EDGE_MARGIN, x), maxX),
    y: Math.min(Math.max(EDGE_MARGIN, y), maxY),
  };
}

function getDefaultPosition(): Position {
  if (typeof window === 'undefined') return { x: 24, y: 24 };
  return clampPosition(
    window.innerWidth - ORB_SIZE - 24,
    window.innerHeight - ORB_SIZE - 24
  );
}

function loadSavedPosition(): Position {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return getDefaultPosition();
    const parsed = JSON.parse(raw) as Partial<Position>;
    if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
      return clampPosition(parsed.x, parsed.y);
    }
  } catch {
    // Ignore malformed storage values
  }
  return getDefaultPosition();
}

function savePosition(pos: Position): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(pos));
  } catch {
    // Ignore storage quota errors
  }
}

/** Crisp custom Mäga 4-diamond geometric mark */
function MagaOrbLogo({ isSA }: { isSA: boolean }) {
  const diamondFill = isSA ? '#C9A84C' : '#0D6E6E';
  const diamondDarkFill = isSA ? '#E2C36B' : '#14B8A6';

  return (
    <div className="flex flex-col items-center justify-center leading-none">
      <svg
        width="24"
        height="24"
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="transition-transform duration-150 group-hover:scale-105"
      >
        {/* Top diamond */}
        <path
          d="M16 3L20.8 7.8L16 12.6L11.2 7.8L16 3Z"
          fill="currentColor"
          className={isSA ? 'text-[#C9A84C]' : 'text-[#0D5C63] dark:text-emerald-400'}
        />
        {/* Left diamond */}
        <path
          d="M7.8 11.2L12.6 16L7.8 20.8L3 16L7.8 11.2Z"
          fill={diamondFill}
          className="dark:opacity-95"
        />
        {/* Right diamond */}
        <path
          d="M24.2 11.2L29 16L24.2 20.8L19.4 16L24.2 11.2Z"
          fill={diamondDarkFill}
        />
        {/* Bottom diamond */}
        <path
          d="M16 19.4L20.8 24.2L16 29L11.2 24.2L16 19.4Z"
          fill="currentColor"
          className={isSA ? 'text-[#C9A84C]' : 'text-[#0D5C63] dark:text-emerald-400'}
        />
      </svg>
      <span
        className={[
          'text-[8px] font-extrabold tracking-[0.14em] uppercase mt-0.5',
          isSA
            ? 'text-amber-700 dark:text-[#E2C36B]'
            : 'text-[#0D5C63] dark:text-emerald-300',
        ].join(' ')}
      >
        MÄGA
      </span>
    </div>
  );
}

export default function FloatingAiAssistant({ theme = 'admin' }: Props) {
  const location = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [position, setPosition] = useState<Position>(loadSavedPosition);
  const [isDragging, setIsDragging] = useState(false);

  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
    latestX: number;
    latestY: number;
  } | null>(null);
  const suppressClickRef = useRef(false);

  // Keep orb inside viewport when window resizes
  useEffect(() => {
    const handleResize = () => {
      setPosition((prev) => {
        const clamped = clampPosition(prev.x, prev.y);
        savePosition(clamped);
        return clamped;
      });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Cleanup active pointer listeners on unmount
  const removeWindowListenersRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    return () => {
      removeWindowListenersRef.current?.();
    };
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      const startX = e.clientX;
      const startY = e.clientY;
      const originX = position.x;
      const originY = position.y;

      dragStateRef.current = {
        pointerId: e.pointerId,
        startX,
        startY,
        originX,
        originY,
        moved: false,
        latestX: originX,
        latestY: originY,
      };

      const handlePointerMove = (moveEvent: PointerEvent) => {
        const state = dragStateRef.current;
        if (!state || moveEvent.pointerId !== state.pointerId) return;

        const dx = moveEvent.clientX - state.startX;
        const dy = moveEvent.clientY - state.startY;

        if (!state.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
          state.moved = true;
          setIsDragging(true);
        }

        if (state.moved) {
          const next = clampPosition(state.originX + dx, state.originY + dy);
          state.latestX = next.x;
          state.latestY = next.y;
          setPosition(next);
        }
      };

      const finishDrag = (endEvent: PointerEvent) => {
        const state = dragStateRef.current;
        if (!state || endEvent.pointerId !== state.pointerId) return;

        if (state.moved) {
          suppressClickRef.current = true;
          savePosition({ x: state.latestX, y: state.latestY });
        }

        dragStateRef.current = null;
        setIsDragging(false);
        cleanup();
      };

      const cleanup = () => {
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', finishDrag);
        window.removeEventListener('pointercancel', finishDrag);
        removeWindowListenersRef.current = null;
      };

      removeWindowListenersRef.current?.();
      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', finishDrag);
      window.addEventListener('pointercancel', finishDrag);
      removeWindowListenersRef.current = cleanup;
    },
    [position.x, position.y]
  );

  const handleClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    setDrawerOpen(true);
  };

  const isOnFullAiPage = location.pathname.endsWith('/ai-assistant');
  const isSA = theme === 'super_admin';
  const showLabelOnLeft =
    typeof window !== 'undefined' && position.x > window.innerWidth / 2;

  return (
    <>
      {!drawerOpen && !isOnFullAiPage && (
        <div
          className="fixed top-0 left-0 z-40 print:hidden select-none"
          style={{
            width: ORB_SIZE,
            height: ORB_SIZE,
            transform: `translate3d(${position.x}px, ${position.y}px, 0)`,
            transition: isDragging ? 'none' : 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          <button
            type="button"
            onPointerDown={handlePointerDown}
            onClick={handleClick}
            aria-label="Open Mäga AI Assistant"
            aria-expanded={drawerOpen}
            title="Mäga AI Assistant (Drag to move)"
            className={[
              'group relative w-full h-full rounded-full touch-none outline-none',
              'focus-visible:ring-2 focus-visible:ring-offset-2',
              isSA ? 'focus-visible:ring-[#C9A84C]' : 'focus-visible:ring-[#0D5C63]',
              isDragging
                ? 'cursor-grabbing scale-105'
                : 'cursor-grab hover:scale-105 active:scale-95',
              'transition-transform duration-150',
            ].join(' ')}
          >
            {/* Clean matte circular badge with Mäga logo */}
            <span
              className={[
                'relative w-full h-full rounded-full flex items-center justify-center',
                'bg-white dark:bg-obsidian-900',
                'shadow-[0_8px_22px_rgba(15,23,42,0.16)] dark:shadow-[0_8px_24px_rgba(0,0,0,0.55)]',
                isSA
                  ? 'border-2 border-[#C9A84C]/70 dark:border-[#C9A84C]/60 group-hover:border-[#C9A84C]'
                  : 'border-2 border-[#0D5C63]/35 dark:border-emerald-500/40 group-hover:border-[#0D5C63] dark:group-hover:border-emerald-400',
                'transition-colors duration-150',
              ].join(' ')}
            >
              <MagaOrbLogo isSA={isSA} />
            </span>

            {/* Subtle AI badge at bottom-right corner */}
            <span
              aria-hidden="true"
              className={[
                'absolute -bottom-0.5 -right-0.5 px-1.5 py-[1px] rounded-full text-[9px] font-bold tracking-wide leading-tight',
                'border border-white dark:border-obsidian-950 shadow-sm',
                isSA
                  ? 'bg-[#C9A84C] text-[#1A0A2E]'
                  : 'bg-[#0D5C63] dark:bg-emerald-500 text-white dark:text-obsidian-950',
              ].join(' ')}
            >
              AI
            </span>

            {/* Hover label pill */}
            {!isDragging && (
              <span
                aria-hidden="true"
                className={[
                  'pointer-events-none hidden md:flex items-center gap-1.5 absolute top-1/2 -translate-y-1/2',
                  showLabelOnLeft ? 'right-[calc(100%+10px)]' : 'left-[calc(100%+10px)]',
                  'px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap',
                  'bg-white dark:bg-obsidian-900 text-slate-800 dark:text-zinc-100',
                  'border border-slate-200 dark:border-obsidian-700 shadow-md',
                  'opacity-0 scale-95 group-hover:opacity-100 group-hover:scale-100 transition-all duration-150',
                ].join(' ')}
              >
                <span
                  className={[
                    'w-1.5 h-1.5 rounded-full',
                    isSA ? 'bg-[#C9A84C]' : 'bg-[#0D5C63] dark:bg-emerald-400',
                  ].join(' ')}
                />
                <span>Mäga AI</span>
              </span>
            )}
          </button>
        </div>
      )}

      <AiAssistantDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        theme={theme}
      />
    </>
  );
}
