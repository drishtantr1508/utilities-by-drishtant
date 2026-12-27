export type HapticEffectType =
  | 'click'
  | 'tick'
  | 'heavy'
  | 'zoom_step'
  | 'zoom_end'
  | 'scroll_tick'
  | 'scroll_end'
  | 'scroll_tick_subtle'
  | 'scroll_end_subtle';

export type ScrollHapticPreset = 'none' | 'subtle' | 'tight';

const SCROLL_HAPTIC_STORAGE_KEY = 'utilities_scroll_haptics_preset';

export function getScrollHapticPreset(): ScrollHapticPreset {
  try {
    const val = localStorage.getItem(SCROLL_HAPTIC_STORAGE_KEY);
    if (val === 'none' || val === 'subtle' || val === 'tight') return val;
  } catch {}
  return 'tight';
}

export function setScrollHapticPreset(preset: ScrollHapticPreset) {
  try {
    localStorage.setItem(SCROLL_HAPTIC_STORAGE_KEY, preset);
  } catch {}
}

export function triggerHaptic(type: HapticEffectType = 'click') {
  try {
    let resolvedType: HapticEffectType = type;
    if (type === 'scroll_tick' || type === 'scroll_end') {
      const preset = getScrollHapticPreset();
      if (preset === 'none') return;
      if (preset === 'subtle') {
        resolvedType = type === 'scroll_tick' ? 'scroll_tick_subtle' : 'scroll_end_subtle';
      }
    }

    // 1. Check Native HD Haptics Bridge (Android LRA or iOS Taptic Engine)
    const bridge = (window as any).AndroidHapticsBridge || (window as any).IOSHapticsBridge;
    if (bridge) {
      if (
        resolvedType === 'scroll_tick' ||
        resolvedType === 'scroll_end' ||
        resolvedType === 'scroll_tick_subtle' ||
        resolvedType === 'scroll_end_subtle'
      ) {
        if (typeof bridge.performHaptic === 'function') {
          bridge.performHaptic(resolvedType);
          return;
        }
      }
      if (resolvedType === 'zoom_step' && typeof bridge.zoomStep === 'function') {
        bridge.zoomStep();
        return;
      }
      if (resolvedType === 'zoom_end' && typeof bridge.zoomEnd === 'function') {
        bridge.zoomEnd();
        return;
      }
      if (resolvedType === 'tick' && typeof bridge.tick === 'function') {
        bridge.tick();
        return;
      }
      if (resolvedType === 'heavy' && typeof bridge.heavy === 'function') {
        bridge.heavy();
        return;
      }
      if (typeof bridge.click === 'function') {
        bridge.click();
        return;
      }
      if (typeof bridge.performHaptic === 'function') {
        bridge.performHaptic(resolvedType);
        return;
      }
    }

    // 2. Web fallback (crisp micro-pulse)
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      if (resolvedType === 'zoom_step') {
        navigator.vibrate(6);
      } else if (
        resolvedType === 'scroll_end' ||
        resolvedType === 'scroll_end_subtle' ||
        resolvedType === 'zoom_end' ||
        resolvedType === 'heavy'
      ) {
        navigator.vibrate([10, 25, 18]);
      } else if (resolvedType === 'scroll_tick' || resolvedType === 'scroll_tick_subtle' || resolvedType === 'tick') {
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

