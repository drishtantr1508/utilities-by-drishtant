import { Capacitor } from '@capacitor/core';

const OPS_BASE = Capacitor.isNativePlatform()
  ? 'https://salarycalculatorbydrishtant.netlify.app/ops'
  : '/ops';

const TOKEN_KEY = 'utilities_ops_token';

export interface VMMetrics {
  mem_used_mb: number;
  mem_total_mb: number;
  swap_used_mb: number;
  swap_total_mb: number;
  load_1m: string;
}

export interface ServiceStatus {
  name: string;
  label: string;
  description: string;
  port: number;
  active_state: string;
  sub_state: string;
  pid: number | null;
  memory_mb: number | null;
  since: string;
}

export interface ServicesResponse {
  vm: VMMetrics;
  services: ServiceStatus[];
}

export function getOpsToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setOpsToken(token: string | null) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

async function opsFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getOpsToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${OPS_BASE}${path}`, {
    ...options,
    headers,
  });

  if (res.status === 401) {
    setOpsToken(null);
    throw new Error('Unauthorized');
  }
  if (!res.ok) {
    let msg = `Error ${res.status}`;
    try {
      const data = await res.json();
      if (data?.detail) msg = data.detail;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json();
}

export const opsApi = {
  login: async (email: string, password: string) => {
    const data = await opsFetch<{ access_token: string; user: { email: string } }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setOpsToken(data.access_token);
    return data;
  },
  getMe: () => opsFetch<{ email: string }>('/auth/me'),
  listServices: () => opsFetch<ServicesResponse>('/services'),
  runAction: (unitName: string, action: 'start' | 'stop' | 'restart') =>
    opsFetch<{ service: ServiceStatus; vm: VMMetrics }>(`/services/${encodeURIComponent(unitName)}/action`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),
  getLogs: (unitName: string) =>
    opsFetch<{ unit: string; lines: string[] }>(`/services/${encodeURIComponent(unitName)}/logs`),
};
