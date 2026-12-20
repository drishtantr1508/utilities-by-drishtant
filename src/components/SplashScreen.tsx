import React, { useEffect, useState } from 'react';

interface SplashScreenProps {
  onPhaseChange?: (phase: 'hold' | 'zoom' | 'done') => void;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({ onPhaseChange }) => {
  const [phase, setPhase] = useState<'hold' | 'zoom' | 'done'>(() => {
    if (
      typeof window !== 'undefined' &&
      ((window as any).AndroidAppBridge?.hasNativeSplash?.() ||
        (window as any).IOSAppBridge?.hasNativeSplash?.())
    ) {
      return 'done';
    }
    return 'hold';
  });

  useEffect(() => {
    if (phase === 'done') {
      onPhaseChange?.('done');
      return;
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      setPhase('done');
      onPhaseChange?.('done');
      return;
    }

    onPhaseChange?.('hold');

    const t1 = window.setTimeout(() => {
      setPhase('zoom');
      onPhaseChange?.('zoom');
    }, 350);

    const t2 = window.setTimeout(() => {
      setPhase('done');
      onPhaseChange?.('done');
    }, 1050);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [onPhaseChange]);

  if (phase === 'done') return null;

  return (
    <div
      className={`splash-overlay ${phase === 'zoom' ? 'splash-zoom-out' : ''}`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="splash-icon-svg"
      >
        <path d="M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3H6a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3V6a3 3 0 0 0-3-3 3 3 0 0 0-3 3 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 3 3 0 0 0-3-3z" />
      </svg>
    </div>
  );
};
