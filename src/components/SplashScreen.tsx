import React, { useEffect, useState } from 'react';
import { triggerHaptic } from '../utils/haptics';

interface SplashScreenProps {
  onPhaseChange?: (phase: 'enter' | 'zoom' | 'done') => void;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({ onPhaseChange }) => {
  const [phase, setPhase] = useState<'enter' | 'zoom' | 'done'>('enter');

  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      setPhase('done');
      onPhaseChange?.('done');
      return;
    }

    onPhaseChange?.('enter');

    const t1 = window.setTimeout(() => {
      triggerHaptic('tick');
    }, 180);

    const t2 = window.setTimeout(() => {
      setPhase('zoom');
      onPhaseChange?.('zoom');
      triggerHaptic('click');
    }, 760);

    const t3 = window.setTimeout(() => {
      setPhase('done');
      onPhaseChange?.('done');
    }, 1480);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [onPhaseChange]);

  if (phase === 'done') return null;

  return (
    <div
      className={`splash-overlay ${phase === 'zoom' ? 'splash-zoom-out' : 'splash-enter'}`}
      aria-hidden="true"
    >
      <div className="splash-ambient-glow" />
      <div className="splash-ring splash-ring-1" />
      <div className="splash-ring splash-ring-2" />

      <div className="splash-center">
        <div className="splash-icon-badge">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="splash-icon-svg"
          >
            <path d="M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3H6a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3V6a3 3 0 0 0-3-3 3 3 0 0 0-3 3 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 3 3 0 0 0-3-3z" />
          </svg>
        </div>

        <div className="splash-wordmark">
          <span className="splash-title">Utilities</span>
          <span className="splash-subtitle">by Drishtant</span>
        </div>
      </div>
    </div>
  );
};
