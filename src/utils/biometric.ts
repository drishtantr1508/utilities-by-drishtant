export interface BiometricResult {
  requestId: string;
  success: boolean;
  email?: string;
  password?: string;
  error?: string;
}

interface NativeBiometricBridge {
  isAvailable(): boolean;
  hasCredential(key: string): boolean;
  deleteCredential(key: string): boolean;
  authenticateAndSave(requestId: string, key: string, email: string, password: string, reason: string): void;
  authenticateAndGet(requestId: string, key: string, reason: string): void;
}

function getBridge(): NativeBiometricBridge | null {
  if (typeof window === 'undefined') return null;
  return (window as any).NativeBiometricBridge || null;
}

export function isBiometricAvailable(): boolean {
  try {
    return Boolean(getBridge()?.isAvailable?.());
  } catch {
    return false;
  }
}

export function hasBiometricCredential(key: string): boolean {
  try {
    return Boolean(getBridge()?.hasCredential?.(key));
  } catch {
    return false;
  }
}

export function deleteBiometricCredential(key: string): boolean {
  try {
    return Boolean(getBridge()?.deleteCredential?.(key));
  } catch {
    return false;
  }
}

function waitForBiometricResult(requestId: string, timeoutMs = 90000): Promise<BiometricResult> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener('NATIVE_BIOMETRIC_RESULT', handler as EventListener);
      resolve({ requestId, success: false, error: 'Biometric prompt timed out' });
    }, timeoutMs);

    const handler = (e: CustomEvent<BiometricResult>) => {
      if (!e.detail || e.detail.requestId !== requestId) return;
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      window.removeEventListener('NATIVE_BIOMETRIC_RESULT', handler as EventListener);
      resolve(e.detail);
    };

    window.addEventListener('NATIVE_BIOMETRIC_RESULT', handler as EventListener);
  });
}

export async function saveBiometricCredential(
  key: string,
  email: string,
  password: string,
  reason = 'Confirm biometrics to enable instant unlock'
): Promise<BiometricResult> {
  const bridge = getBridge();
  const requestId = `bio_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  if (!bridge) {
    return { requestId, success: false, error: 'Native biometric bridge unavailable' };
  }
  const promise = waitForBiometricResult(requestId);
  bridge.authenticateAndSave(requestId, key, email, password, reason);
  return promise;
}

export async function getBiometricCredential(
  key: string,
  reason = 'Authenticate to sign in'
): Promise<BiometricResult> {
  const bridge = getBridge();
  const requestId = `bio_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  if (!bridge) {
    return { requestId, success: false, error: 'Native biometric bridge unavailable' };
  }
  const promise = waitForBiometricResult(requestId);
  bridge.authenticateAndGet(requestId, key, reason);
  return promise;
}
