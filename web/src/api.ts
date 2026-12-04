import type {
  BrowserStatus,
  ContainerInfo,
  DiskMount,
  FileEntry,
  GitStatus,
  MCPInfo,
  NginxSite,
  PackageInfo,
  PortEntry,
  S3Object,
  S3Profile,
  SandboxJob,
  SandboxStatus,
  SecuritySummary,
  ServerOverview,
  ServerProfile,
  ServiceUnit,
  TaskManagerSnapshot,
  TrafficSnapshot,
  VPSTrafficSummary,
} from './types';

interface ApiEnvelope<T> {
  ok: boolean;
  data?: T;
  error?: string;
  fingerprint?: string;
  keyType?: string;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  const body = (await res.json()) as ApiEnvelope<T>;
  if (!res.ok || !body.ok) {
    const err = new Error(body.error || `HTTP ${res.status}`) as Error & {
      fingerprint?: string;
      keyType?: string;
    };
    err.fingerprint = body.fingerprint;
    err.keyType = body.keyType;
    throw err;
  }
  return body.data as T;
}

export const api = {
  health: () => request<{ status: string; version: string }>('/api/health'),
  browserStatus: () => request<BrowserStatus>('/api/browser/status'),
  openExternalBrowser: (url: string) =>
    request<{ launched: boolean }>('/api/browser/open-external', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  mcpInfo: () => request<MCPInfo>('/api/mcp/info'),
  sandboxStatus: (target: 'vps' | 'windows', serverId?: string | null) =>
    request<SandboxStatus>(
      `/api/sandbox/status?target=${encodeURIComponent(target)}${serverId ? `&serverId=${encodeURIComponent(serverId)}` : ''}`
    ),
  startSandboxJob: (payload: { target: 'vps' | 'windows'; serverId?: string | null; action: string; cli?: string }) =>
    request<SandboxJob>('/api/sandbox/jobs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getSandboxJob: (jobId: string) => request<SandboxJob>(`/api/sandbox/jobs/${encodeURIComponent(jobId)}`),
  listServers: () => request<ServerProfile[]>('/api/servers'),
  saveServer: (payload: Record<string, unknown>) =>
    request<ServerProfile>('/api/servers', { method: 'POST', body: JSON.stringify(payload) }),
  updateServer: (id: string, payload: Record<string, unknown>) =>
    request<ServerProfile>(`/api/servers/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteServer: (id: string) =>
    request<{ deleted: boolean }>(`/api/servers/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  connectServer: (id: string) =>
    request<ServerProfile>(`/api/servers/${encodeURIComponent(id)}/connect`, { method: 'POST' }),
  disconnectServer: (id: string) =>
    request<{ connected: boolean }>(`/api/servers/${encodeURIComponent(id)}/disconnect`, { method: 'POST' }),

  overview: (id: string) => request<ServerOverview>(`/api/servers/${id}/overview`),
  listFiles: (id: string, path: string) =>
    request<FileEntry[]>(`/api/servers/${id}/files/list?path=${encodeURIComponent(path)}`),
  readFile: (id: string, path: string) =>
    request<{ path: string; content: string }>(`/api/servers/${id}/files/read?path=${encodeURIComponent(path)}`),
  writeFile: (id: string, path: string, content: string) =>
    request<{ saved: boolean }>(`/api/servers/${id}/files/write`, {
      method: 'POST',
      body: JSON.stringify({ path, content }),
    }),
  mkdir: (id: string, path: string) =>
    request<{ created: boolean }>(`/api/servers/${id}/files/mkdir`, {
      method: 'POST',
      body: JSON.stringify({ path }),
    }),
  deleteFile: (id: string, path: string) =>
    request<{ deleted: boolean }>(`/api/servers/${id}/files/delete`, {
      method: 'POST',
      body: JSON.stringify({ path }),
    }),

  listServices: (id: string) => request<ServiceUnit[]>(`/api/servers/${id}/services`),
  controlService: (id: string, unit: string, action: string) =>
    request<{ stdout: string; stderr: string; exitCode: number }>(`/api/servers/${id}/services`, {
      method: 'POST',
      body: JSON.stringify({ unit, action }),
    }),

  listDocker: (id: string) => request<ContainerInfo[]>(`/api/servers/${id}/docker`),
  controlDocker: (id: string, containerId: string, action: string) =>
    request<{ stdout: string; stderr: string; exitCode: number }>(`/api/servers/${id}/docker`, {
      method: 'POST',
      body: JSON.stringify({ id: containerId, action }),
    }),

  getLogs: (id: string, unit = '', lines = 120) =>
    request<{ logs: string }>(`/api/servers/${id}/logs?unit=${encodeURIComponent(unit)}&lines=${lines}`),

  getCron: (id: string) => request<string[]>(`/api/servers/${id}/cron`),
  saveCron: (id: string, lines: string[]) =>
    request<{ saved: boolean }>(`/api/servers/${id}/cron`, {
      method: 'POST',
      body: JSON.stringify({ lines }),
    }),

  listNginx: (id: string) => request<NginxSite[]>(`/api/servers/${id}/nginx`),
  testNginx: (id: string) =>
    request<{ stdout: string; stderr: string; exitCode: number }>(`/api/servers/${id}/nginx`, { method: 'POST' }),

  listPorts: (id: string) => request<PortEntry[]>(`/api/servers/${id}/ports`),
  getVPSTraffic: (id: string) => request<VPSTrafficSummary>(`/api/servers/${id}/traffic`),
  importVPSTraffic: (id: string) =>
    request<{ summary: VPSTrafficSummary; imported: number }>(`/api/servers/${id}/traffic`, { method: 'POST' }),
  trafficSnapshot: (params: { direction?: string; method?: string; status?: string; query?: string; limit?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.direction) qs.set('direction', params.direction);
    if (params.method) qs.set('method', params.method);
    if (params.status) qs.set('status', params.status);
    if (params.query) qs.set('query', params.query);
    if (params.limit) qs.set('limit', String(params.limit));
    return request<TrafficSnapshot>(`/api/traffic/snapshot?${qs.toString()}`);
  },
  ackTrafficAlert: (id: string) =>
    request<{ acknowledged: number }>('/api/traffic/alerts/ack', {
      method: 'POST',
      body: JSON.stringify({ id }),
    }),
  clearTraffic: (clearHistory = false) =>
    request<{ cleared: boolean }>('/api/traffic/clear', {
      method: 'POST',
      body: JSON.stringify({ clearHistory }),
    }),
  probeTraffic: (payload: { method: string; url: string; payload?: string }) =>
    request<{ url: string; statusCode: number; protocol: string; durationMs: number; bytes: number }>('/api/traffic/probe', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getTaskManager: (id: string) => request<TaskManagerSnapshot>(`/api/servers/${id}/tasks`),
  signalProcess: (id: string, pid: number, signal: string) =>
    request<{ stdout: string; stderr: string; exitCode: number }>(`/api/servers/${id}/tasks`, {
      method: 'POST',
      body: JSON.stringify({ pid, signal }),
    }),
  listDisks: (id: string) => request<DiskMount[]>(`/api/servers/${id}/disk`),
  getSecurity: (id: string) => request<SecuritySummary>(`/api/servers/${id}/security`),

  listSSHKeys: (id: string) => request<string[]>(`/api/servers/${id}/sshkeys`),
  addSSHKey: (id: string, key: string) =>
    request<{ added: boolean }>(`/api/servers/${id}/sshkeys`, {
      method: 'POST',
      body: JSON.stringify({ key }),
    }),
  removeSSHKey: (id: string, index: number) =>
    request<{ removed: boolean }>(`/api/servers/${id}/sshkeys?index=${index}`, { method: 'DELETE' }),

  listPackages: (id: string) => request<PackageInfo[]>(`/api/servers/${id}/packages`),

  getGit: (id: string, path: string) =>
    request<GitStatus>(`/api/servers/${id}/git?path=${encodeURIComponent(path)}`),
  runGit: (id: string, path: string, action: string) =>
    request<{ stdout: string; stderr: string; exitCode: number }>(`/api/servers/${id}/git`, {
      method: 'POST',
      body: JSON.stringify({ path, action }),
    }),

  listS3Profiles: () => request<S3Profile[]>('/api/s3/profiles'),
  saveS3Profile: (payload: Record<string, unknown>) =>
    request<S3Profile>('/api/s3/profiles', { method: 'POST', body: JSON.stringify(payload) }),
  deleteS3Profile: (id: string) =>
    request<{ deleted: boolean }>(`/api/s3/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  testS3Profile: (id: string) =>
    request<{ connected: boolean }>(`/api/s3/profiles/${encodeURIComponent(id)}/test`, { method: 'POST' }),
  listS3Objects: (id: string, prefix = '') =>
    request<S3Object[]>(`/api/s3/profiles/${encodeURIComponent(id)}/objects?prefix=${encodeURIComponent(prefix)}`),
  getS3Object: (id: string, key: string) =>
    request<{ key: string; content: string }>(`/api/s3/profiles/${encodeURIComponent(id)}/object?key=${encodeURIComponent(key)}`),
  putS3Object: (id: string, key: string, content: string) =>
    request<{ saved: boolean }>(`/api/s3/profiles/${encodeURIComponent(id)}/object`, {
      method: 'POST',
      body: JSON.stringify({ key, content }),
    }),
  deleteS3Object: (id: string, key: string) =>
    request<{ deleted: boolean }>(`/api/s3/profiles/${encodeURIComponent(id)}/object?key=${encodeURIComponent(key)}`, {
      method: 'DELETE',
    }),
};
