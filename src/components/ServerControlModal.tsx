import React, { useCallback, useEffect, useState } from 'react';
import { Fingerprint, Lock, LogOut, RefreshCw, RotateCw, Server, Terminal, X } from 'lucide-react';
import { BackGestureState } from '../types';
import { getOpsToken, opsApi, ServiceStatus, setOpsToken, VMMetrics } from '../services/opsApi';
import { triggerHaptic } from '../utils/haptics';
import {
  getBiometricCredential,
  hasBiometricCredential,
  isBiometricAvailable,
  saveBiometricCredential,
} from '../utils/biometric';

const BIOMETRIC_KEY = 'gcp-ops-admin';

interface ServerControlModalProps {
  isOpen: boolean;
  backGesture?: BackGestureState | null;
  onClose: () => void;
}

export const ServerControlModal: React.FC<ServerControlModalProps> = ({ isOpen, backGesture, onClose }) => {
  const [isAuthed, setIsAuthed] = useState<boolean>(() => Boolean(getOpsToken()));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [bioAvailable] = useState<boolean>(() => isBiometricAvailable());
  const [hasSavedBio, setHasSavedBio] = useState<boolean>(() => hasBiometricCredential(BIOMETRIC_KEY));
  const [enableBioOnLogin, setEnableBioOnLogin] = useState<boolean>(true);
  const autoTriggeredRef = React.useRef(false);

  const [vm, setVm] = useState<VMMetrics | null>(null);
  const [services, setServices] = useState<ServiceStatus[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyUnit, setBusyUnit] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [logsModal, setLogsModal] = useState<{ unit: string; lines: string[] } | null>(null);

  const loadServices = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await opsApi.listServices();
      setVm(data.vm);
      setServices(data.services);
      setIsAuthed(true);
    } catch (err: any) {
      if (err?.message === 'Unauthorized') {
        setIsAuthed(false);
      } else {
        setErrorMsg(err?.message || 'Failed to fetch services');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const handleBiometricLogin = useCallback(async () => {
    triggerHaptic('click');
    setAuthLoading(true);
    setAuthError(null);
    try {
      const res = await getBiometricCredential(BIOMETRIC_KEY, 'Unlock GCP Server Control');
      if (!res.success || !res.email || !res.password) {
        if (res.error && !res.error.toLowerCase().includes('cancel')) {
          setAuthError(res.error);
        }
        return;
      }
      await opsApi.login(res.email, res.password);
      triggerHaptic('heavy');
      setIsAuthed(true);
      await loadServices();
    } catch (err: any) {
      setAuthError(err?.message || 'Biometric login failed');
    } finally {
      setAuthLoading(false);
    }
  }, [loadServices]);

  useEffect(() => {
    if (!isOpen) {
      autoTriggeredRef.current = false;
      return;
    }
    if (getOpsToken()) {
      loadServices();
    } else if (bioAvailable && hasSavedBio && !autoTriggeredRef.current) {
      autoTriggeredRef.current = true;
      handleBiometricLogin();
    }
  }, [isOpen, loadServices, bioAvailable, hasSavedBio, handleBiometricLogin]);

  if (!isOpen) return null;

  const isDismissing = Boolean(backGesture?.active && backGesture.destinationTabId === 'server-modal');
  const progress = isDismissing ? backGesture?.progress ?? 0 : 0;

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    triggerHaptic('click');
    setAuthLoading(true);
    setAuthError(null);
    try {
      await opsApi.login(email, password);
      if (bioAvailable && enableBioOnLogin) {
        const saved = await saveBiometricCredential(
          BIOMETRIC_KEY,
          email,
          password,
          'Save GCP Server Control login for biometric unlock'
        );
        if (saved.success) setHasSavedBio(true);
      }
      setIsAuthed(true);
      setPassword('');
      await loadServices();
    } catch (err: any) {
      setAuthError(err?.message || 'Invalid credentials');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = () => {
    triggerHaptic('heavy');
    setOpsToken(null);
    setIsAuthed(false);
    setServices([]);
    setVm(null);
    setLogsModal(null);
  };

  const handleToggle = async (svc: ServiceStatus) => {
    const isRunning = svc.active_state === 'active';
    const action = isRunning ? 'stop' : 'start';
    triggerHaptic('heavy');
    setBusyUnit(svc.name);
    setErrorMsg(null);
    try {
      const res = await opsApi.runAction(svc.name, action);
      setServices((prev) => prev.map((item) => (item.name === svc.name ? res.service : item)));
      setVm(res.vm);
    } catch (err: any) {
      setErrorMsg(err?.message || `Failed to ${action} ${svc.name}`);
    } finally {
      setBusyUnit(null);
    }
  };

  const handleRestart = async (svc: ServiceStatus) => {
    triggerHaptic('click');
    setBusyUnit(svc.name);
    setErrorMsg(null);
    try {
      const res = await opsApi.runAction(svc.name, 'restart');
      setServices((prev) => prev.map((item) => (item.name === svc.name ? res.service : item)));
      setVm(res.vm);
    } catch (err: any) {
      setErrorMsg(err?.message || `Failed to restart ${svc.name}`);
    } finally {
      setBusyUnit(null);
    }
  };

  const handleViewLogs = async (unitName: string) => {
    triggerHaptic('tick');
    setBusyUnit(unitName);
    try {
      const res = await opsApi.getLogs(unitName);
      setLogsModal(res);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load logs');
    } finally {
      setBusyUnit(null);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={onClose}
      style={{
        opacity: isDismissing ? 1 - progress * 0.5 : 1,
        transition: isDismissing ? 'none' : 'opacity 0.2s ease',
      }}
    >
      <div
        className="ops-modal"
        onClick={(e) => e.stopPropagation()}
        style={{
          transform: isDismissing ? `scale(${1 - progress * 0.06}) translateY(${progress * 24}px)` : 'none',
          opacity: isDismissing ? 1 - progress * 0.25 : 1,
          transition: isDismissing ? 'none' : 'transform 0.2s cubic-bezier(0.2, 0, 0, 1), opacity 0.2s ease',
        }}
      >
        <div className="ops-modal-header">
          <div className="ops-modal-title-group">
            <Server size={17} />
            <div>
              <h3 className="ops-modal-title">GCP Server Control</h3>
              <span className="ops-modal-sub">Live systemd process manager</span>
            </div>
          </div>

          <div className="ops-header-btns">
            {isAuthed && (
              <>
                <button
                  onClick={() => {
                    triggerHaptic('tick');
                    loadServices();
                  }}
                  className="ops-icon-btn"
                  title="Refresh status"
                >
                  <RefreshCw size={15} className={loading ? 'spin' : ''} />
                </button>
                <button onClick={handleLogout} className="ops-icon-btn" title="Sign Out">
                  <LogOut size={15} />
                </button>
              </>
            )}
            <button onClick={onClose} className="ops-icon-btn" title="Close">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="ops-modal-body">
          {!isAuthed ? (
            <form onSubmit={handleLogin} className="ops-login-form">
              <div className="ops-login-badge">
                <Lock size={15} />
                <span>Admin Authentication Required</span>
              </div>
              {authError && <div className="ops-error">{authError}</div>}
              <label className="ops-field">
                <span>Email</span>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@example.com"
                  autoComplete="email"
                />
              </label>
              <label className="ops-field">
                <span>Password</span>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  autoComplete="current-password"
                />
              </label>
              {bioAvailable && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.8rem', opacity: 0.85, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={enableBioOnLogin}
                    onChange={(e) => setEnableBioOnLogin(e.target.checked)}
                  />
                  <span>Remember with Touch ID / Face ID / Fingerprint</span>
                </label>
              )}
              <button type="submit" className="btn btn-primary ops-submit-btn" disabled={authLoading}>
                {authLoading ? 'Signing in…' : 'Sign In to Server Control'}
              </button>
              {bioAvailable && hasSavedBio && (
                <button
                  type="button"
                  onClick={handleBiometricLogin}
                  disabled={authLoading}
                  className="btn ops-submit-btn"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    background: 'var(--color-surface)',
                    border: '1px solid var(--color-border)',
                    color: 'var(--color-text-primary)',
                  }}
                >
                  <Fingerprint size={16} />
                  <span>Unlock with Biometrics</span>
                </button>
              )}
            </form>
          ) : (
            <>
              {vm && (
                <div className="ops-vm-bar">
                  <div className="ops-vm-stat">
                    <span>RAM</span>
                    <strong>
                      {vm.mem_used_mb} / {vm.mem_total_mb} MB
                    </strong>
                  </div>
                  <div className="ops-vm-stat">
                    <span>Swap</span>
                    <strong>
                      {vm.swap_used_mb} / {vm.swap_total_mb} MB
                    </strong>
                  </div>
                  <div className="ops-vm-stat">
                    <span>Load (1m)</span>
                    <strong>{vm.load_1m}</strong>
                  </div>
                </div>
              )}

              {errorMsg && <div className="ops-error">{errorMsg}</div>}

              <div className="ops-services-list">
                {services.map((svc) => {
                  const isActive = svc.active_state === 'active';
                  const isBusy = busyUnit === svc.name;
                  return (
                    <div key={svc.name} className="ops-service-card">
                      <div className="ops-service-info">
                        <div className="ops-service-top">
                          <span className={`ops-status-dot ${isActive ? 'active' : 'inactive'}`} />
                          <span className="ops-service-label">{svc.label}</span>
                          <span className="ops-unit-badge">{svc.name}</span>
                        </div>
                        <div className="ops-service-meta">
                          <span>Port {svc.port}</span>
                          <span>•</span>
                          <span>{isActive ? `Running${svc.memory_mb ? ` • ${svc.memory_mb} MB` : ''}` : svc.active_state}</span>
                        </div>
                      </div>

                      <div className="ops-service-actions">
                        <button
                          type="button"
                          onClick={() => handleViewLogs(svc.name)}
                          className="ops-icon-btn"
                          title="View logs"
                          disabled={isBusy}
                        >
                          <Terminal size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRestart(svc)}
                          className="ops-icon-btn"
                          title={`Restart ${svc.name}`}
                          disabled={isBusy}
                        >
                          <RotateCw size={14} className={isBusy ? 'spin' : ''} />
                        </button>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isActive}
                          onClick={() => handleToggle(svc)}
                          disabled={isBusy}
                          className={`ops-switch ${isActive ? 'on' : 'off'}`}
                          title={isActive ? `Stop ${svc.name}` : `Start ${svc.name}`}
                        >
                          <span className="ops-switch-thumb" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {logsModal && (
                <div className="ops-logs-box">
                  <div className="ops-logs-header">
                    <span>journalctl — {logsModal.unit}</span>
                    <button onClick={() => setLogsModal(null)} className="ops-logs-close">
                      Close
                    </button>
                  </div>
                  <pre className="ops-logs-pre">{logsModal.lines.join('\n') || 'No recent logs.'}</pre>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
