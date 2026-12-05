  import { Lottie } from 'lottie-react';
import constructionGreenAnimation from '../assets/construction-green.json';

export interface ConstructionLottieLoaderProps {
  /** Primary loading title shown below the animation */
  text?: string;
  /** Secondary helper text shown below the title */
  subtext?: string;
  /** Minimum height of the loader container */
  minHeight?: string;
  /** Max width of the Lottie animation container */
  maxWidth?: string;
  /** Show or hide the text block below the animation */
  showText?: boolean;
  /** Playback speed multiplier (default: 1) */
  speed?: number;
  /** Additional CSS classes for the outer container */
  className?: string;
}

/**
 * Green-themed Construction Site Lottie loading animation.
 * Uses the recolored Lottie JSON derived from Construction site.lottie.
 */
export function ConstructionLottieLoader({
  text = 'Loading',
  subtext = 'Please wait while we prepare your workspace...',
  minHeight = '360px',
  maxWidth = '420px',
  showText = true,
  speed = 1,
  className = '',
}: ConstructionLottieLoaderProps) {
  return (
    <div
      className={`relative flex flex-col items-center justify-center w-full select-none ${className}`}
      style={{ minHeight }}
    >
      <div className="w-full" style={{ maxWidth }}>
        <Lottie
          src={constructionGreenAnimation}
          loop
          autoplay
          speed={speed}
          className="w-full aspect-video"
        />
      </div>

      {showText && (
        <div className="flex flex-col items-center mt-2 gap-1.5 text-center px-4">
          <div className="flex items-center gap-1.5">
            <h2 className="text-lg font-bold text-emerald-950 dark:text-zinc-100 tracking-tight">{text}</h2>
            <span className="inline-flex gap-[3px] mt-0.5">
              <span
                className="w-1.5 h-1.5 rounded-full bg-emerald-700 dark:bg-emerald-400 animate-bounce"
                style={{ animationDelay: '0ms' }}
              />
              <span
                className="w-1.5 h-1.5 rounded-full bg-emerald-500 dark:bg-emerald-300 animate-bounce"
                style={{ animationDelay: '150ms' }}
              />
              <span
                className="w-1.5 h-1.5 rounded-full bg-green-400 dark:bg-green-300 animate-bounce"
                style={{ animationDelay: '300ms' }}
              />
            </span>
          </div>
          {subtext && <p className="text-sm text-emerald-700/80 dark:text-zinc-400 font-normal">{subtext}</p>}
        </div>
      )}
    </div>
  );
}

export default ConstructionLottieLoader;
