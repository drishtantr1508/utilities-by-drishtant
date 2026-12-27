export type HapticEffectType = 'click' | 'tick' | 'heavy' | 'zoom_step' | 'zoom_end' | 'scroll_tick' | 'scroll_end';

export function triggerHaptic(type: HapticEffectType = 'click') {
  try {
    // 1. Check Native HD Haptics Bridge (Android LRA or iOS Taptic Engine)
    const bridge = (window as any).AndroidHapticsBridge || (window as any).IOSHapticsBridge;
    if (bridge) {
      if (type === 'scroll_tick' || type === 'scroll_end') {
        if (typeof bridge.performHaptic === 'function') {
          bridge.performHaptic(type);
          return;
        }
      }
      if (type === 'zoom_step' && typeof bridge.zoomStep === 'function') {
        bridge.zoomStep();
        return;
      }
      if (type === 'zoom_end' && typeof bridge.zoomEnd === 'function') {
        bridge.zoomEnd();
        return;
      }
      if (type === 'tick' && typeof bridge.tick === 'function') {
        bridge.tick();
        return;
      }
      if (type === 'heavy' && typeof bridge.heavy === 'function') {
        bridge.heavy();
        return;
      }
      if (typeof bridge.click === 'function') {
        bridge.click();
        return;
      }
      if (typeof bridge.performHaptic === 'function') {
        bridge.performHaptic(type);
        return;
      }
    }

    // 2. Web fallback (crisp micro-pulse)
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      if (type === 'zoom_step') {
        navigator.vibrate(6);
      } else if (type === 'scroll_end' || type === 'zoom_end' || type === 'heavy') {
        navigator.vibrate([10, 25, 18]);
      } else if (type === 'scroll_tick' || type === 'tick') {
        navigator.vibrate(4);
      } else {
        navigator.vibrate(10);
      }
    }
  } catch (e) {
    // Ignore errors
  }
}

// Global click & tap tactile listener
export function initGlobalHaptics() {
  if (typeof window === 'undefined') return;

  // Listen for haptic and native TTS events dispatched from in-app tool iframes
  window.addEventListener('message', (event) => {
    try {
      if (event.data && (event.data.type === 'HAPTIC_TRIGGER' || event.data.type === 'HAPTIC_FEEDBACK')) {
        const effect = event.data.effect || 'click';
        triggerHaptic(effect as HapticEffectType);
      } else if (event.data?.type === 'TTS_SPEAK' && typeof event.data.text === 'string') {
        const bridge = (window as any).AndroidTTSBridge || (window as any).IOSTTSBridge;
        if (bridge && typeof bridge.speak === 'function') {
          bridge.speak(event.data.text);
        } else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          try {
            window.speechSynthesis.cancel();
            const utterance = new SpeechSynthesisUtterance(event.data.text);
            window.speechSynthesis.speak(utterance);
          } catch (err) {}
        }
      } else if (event.data?.type === 'TTS_STOP') {
        const bridge = (window as any).AndroidTTSBridge || (window as any).IOSTTSBridge;
        if (bridge && typeof bridge.stop === 'function') {
          bridge.stop();
        } else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          try {
            window.speechSynthesis.cancel();
          } catch (err) {}
        }
      }
    } catch (e) {}
  });

  // Attach tactile response to all interactive taps across the host app
  const interactiveSelector = 'button, [role="button"], a, input, select, textarea, [data-interactive="true"], summary';

  document.addEventListener('pointerdown', (e) => {
    const target = e.target as HTMLElement | null;
    if (target && target.closest(interactiveSelector)) {
      triggerHaptic('click');
    }
  }, { capture: true, passive: true });
}

