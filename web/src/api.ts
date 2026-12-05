import type {
  BrowserStatus,
  ContainerInfo,
  DBAIResponse,
  DBAuditEntry,
  DBBackupRecord,
  DBBackupSchedule,
  DBConnectionProfile,
  DBMonitorSnapshot,
  DBObject,
  DBQueryResult,
  DBSavedQuery,
  DBSchemaSnapshot,
  DBTableDataResult,
  DBTableSchema,
  DBUser,
  LocalShellInfo,
  LogErrorReport,
  WSLContainer,
  WSLDistroInfo,
  WSLFileEntry,
  WSLResourceMetrics,
  WSLTerminalProfile,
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
  renameFile: (id: string, oldPath: string, newPath: string) =>
    request<{ renamed: boolean }>(`/api/servers/${id}/files/rename`, {
      method: 'POST',
      body: JSON.stringify({ oldPath, newPath }),
    }),
  deleteFile: (id: string, path: string) =>
    request<{ deleted: boolean }>(`/api/servers/${id}/files/delete`, {
      method: 'POST',
      body: JSON.stringify({ path }),
    }),
  downloadFileUrl: (id: string, path: string) =>
    `/api/servers/${encodeURIComponent(id)}/files/download?path=${encodeURIComponent(path)}`,
  uploadFileStream: (
    id: string,
    remotePath: string,
    file: Blob,
    onProgress?: (loaded: number, total: number) => void
  ): Promise<{ path: string; size: number }> =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/api/servers/${encodeURIComponent(id)}/files/upload?path=${encodeURIComponent(remotePath)}`);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      if (onProgress) {
        xhr.upload.onprogress = (ev) => {
          onProgress(ev.loaded, ev.lengthComputable ? ev.total : file.size);
        };
      }
      xhr.onload = () => {
        try {
          const parsed = JSON.parse(xhr.responseText || '{}') as ApiEnvelope<{ path: string; size: number }>;
          if (xhr.status >= 200 && xhr.status < 300 && parsed.ok && parsed.data) {
            resolve(parsed.data);
          } else {
            reject(new Error(parsed.error || `Upload failed (HTTP ${xhr.status})`));
          }
        } catch {
          reject(new Error(`Upload failed (HTTP ${xhr.status})`));
        }
      };
      xhr.onerror = () => reject(new Error('Network error during file upload'));
      xhr.onabort = () => reject(new Error('Upload aborted'));
      xhr.send(file);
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
  checkLogErrors: (id: string, unit = '', lines = 150) =>
    request<LogErrorReport>(`/api/servers/${id}/logs/errors?unit=${encodeURIComponent(unit)}&lines=${lines}`),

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

  // ---- Zuno Database Manager ----
  dbListProfiles: () => request<DBConnectionProfile[]>('/api/db/profiles'),
  dbSaveProfile: (payload: Record<string, unknown>) =>
    request<DBConnectionProfile>('/api/db/profiles', { method: 'POST', body: JSON.stringify(payload) }),
  dbTestProfile: (payload: Record<string, unknown>) =>
    request<{ message: string }>('/api/db/profiles/test', { method: 'POST', body: JSON.stringify(payload) }),
  dbDeleteProfile: (id: string) =>
    request<{ deleted: boolean }>(`/api/db/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  dbConnect: (id: string) =>
    request<DBConnectionProfile>(`/api/db/profiles/${encodeURIComponent(id)}/connect`, { method: 'POST' }),
  dbDisconnect: (id: string) =>
    request<{ connected: boolean }>(`/api/db/profiles/${encodeURIComponent(id)}/disconnect`, { method: 'POST' }),
  dbSchema: (id: string, db: string) =>
    request<DBSchemaSnapshot>(`/api/db/profiles/${encodeURIComponent(id)}/schema?db=${encodeURIComponent(db)}`),
  dbDatabaseAction: (id: string, payload: { action: string; name: string; newName?: string; charset?: string; mfaCode?: string }) =>
    request<{ updated: boolean }>(`/api/db/profiles/${encodeURIComponent(id)}/databases`, { method: 'POST', body: JSON.stringify(payload) }),
  dbTableAction: (
    id: string,
    payload: { action: string; db: string; schema?: DBTableSchema; oldName?: string; newName?: string; copyData?: boolean; mfaCode?: string }
  ) => request<{ updated: boolean }>(`/api/db/profiles/${encodeURIComponent(id)}/tables`, { method: 'POST', body: JSON.stringify(payload) }),
  dbRows: (id: string, params: Record<string, string | number>) => {
    const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
    return request<DBTableDataResult>(`/api/db/profiles/${encodeURIComponent(id)}/rows?${qs}`);
  },
  dbRowAction: (id: string, payload: Record<string, unknown>) =>
    request<{ inserted?: number; updated?: boolean; deleted?: number }>(`/api/db/profiles/${encodeURIComponent(id)}/rows`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  dbQuery: (id: string, db: string, sql: string, explainOnly = false, mfaCode = '') =>
    request<DBQueryResult>(`/api/db/profiles/${encodeURIComponent(id)}/query`, {
      method: 'POST',
      body: JSON.stringify({ db, sql, explainOnly, mfaCode }),
    }),
  dbObjectAction: (id: string, payload: { action: 'upsert' | 'drop'; db: string; object?: DBObject; kind?: string; name?: string }) =>
    request<{ updated: boolean }>(`/api/db/profiles/${encodeURIComponent(id)}/objects`, { method: 'POST', body: JSON.stringify(payload) }),
  dbUsers: (id: string) => request<DBUser[]>(`/api/db/profiles/${encodeURIComponent(id)}/users`),
  dbUserAction: (id: string, payload: { action: 'upsert' | 'delete'; user?: DBUser; password?: string; username?: string; mfaCode?: string }) =>
    request<{ updated: boolean }>(`/api/db/profiles/${encodeURIComponent(id)}/users`, { method: 'POST', body: JSON.stringify(payload) }),
  dbImport: (id: string, db: string, table: string, format: string, file: File) => {
    const fd = new FormData();
    fd.append('db', db);
    fd.append('table', table);
    fd.append('format', format);
    fd.append('file', file);
    return fetch(`/api/db/profiles/${encodeURIComponent(id)}/import`, { method: 'POST', body: fd }).then(async (res) => {
      const body = (await res.json()) as ApiEnvelope<{ imported: number }>;
      if (!res.ok || !body.ok) throw new Error(body.error || `HTTP ${res.status}`);
      return body.data as { imported: number };
    });
  },
  dbExportUrl: (id: string, db: string, table: string, format: string) =>
    `/api/db/profiles/${encodeURIComponent(id)}/export?db=${encodeURIComponent(db)}&table=${encodeURIComponent(table)}&format=${encodeURIComponent(format)}`,
  dbBackups: (id: string) => request<DBBackupRecord[]>(`/api/db/profiles/${encodeURIComponent(id)}/backups`),
  dbBackupAction: (id: string, payload: Record<string, unknown>) =>
    request<DBBackupRecord & { restoredStatements?: number }>(`/api/db/profiles/${encodeURIComponent(id)}/backups`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  dbSchedules: (id: string) => request<DBBackupSchedule[]>(`/api/db/profiles/${encodeURIComponent(id)}/schedules`),
  dbScheduleAction: (id: string, payload: { action: 'save' | 'delete'; schedule?: Partial<DBBackupSchedule>; id?: string }) =>
    request<DBBackupSchedule>(`/api/db/profiles/${encodeURIComponent(id)}/schedules`, { method: 'POST', body: JSON.stringify(payload) }),
  dbMonitor: (id: string, db: string) =>
    request<DBMonitorSnapshot>(`/api/db/profiles/${encodeURIComponent(id)}/monitor?db=${encodeURIComponent(db)}`),
  dbQueries: (profileId: string) => request<DBSavedQuery[]>(`/api/db/queries?profileId=${encodeURIComponent(profileId)}`),
  dbSaveQuery: (q: Partial<DBSavedQuery>) => request<DBSavedQuery>('/api/db/queries', { method: 'POST', body: JSON.stringify(q) }),
  dbDeleteQuery: (id: string) => request<{ deleted: boolean }>(`/api/db/queries?id=${encodeURIComponent(id)}`, { method: 'DELETE' }),
  dbAI: (payload: { profileId: string; task: string; database: string; prompt: string; sql?: string }) =>
    request<DBAIResponse>('/api/db/ai', { method: 'POST', body: JSON.stringify(payload) }),
  dbAudit: (limit = 100) => request<DBAuditEntry[]>(`/api/db/audit?limit=${limit}`),

  // ---- WSL & Local Shells ----
  wslDistros: () =>
    request<{ available: boolean; distros: WSLDistroInfo[]; shells: LocalShellInfo[]; warning?: string }>('/api/wsl/distros'),
  wslDistroAction: (action: 'terminate' | 'set-default' | 'start-ssh', distro: string) =>
    request<{ ok: boolean }>('/api/wsl/distros/action', { method: 'POST', body: JSON.stringify({ action, distro }) }),
  wslExec: (distro: string, command: string) =>
    request<{ stdout: string; stderr: string; exitCode: number; durationMs: number }>('/api/wsl/exec', {
      method: 'POST',
      body: JSON.stringify({ distro, command }),
    }),
  wslResources: (distro: string) =>
    request<WSLResourceMetrics>(`/api/wsl/resources?distro=${encodeURIComponent(distro)}`),
  wslContainers: (distro: string) =>
    request<WSLContainer[]>(`/api/wsl/containers?distro=${encodeURIComponent(distro)}`),
  wslControlContainer: (distro: string, id: string, action: 'start' | 'stop' | 'restart') =>
    request<{ stdout: string; stderr: string; exitCode: number }>('/api/wsl/containers', {
      method: 'POST',
      body: JSON.stringify({ distro, id, action }),
    }),
  wslListFiles: (distro: string, path = '') =>
    request<{ path: string; entries: WSLFileEntry[] }>(
      `/api/wsl/files/list?distro=${encodeURIComponent(distro)}&path=${encodeURIComponent(path)}`
    ),
  wslReadFile: (distro: string, path: string) =>
    request<{ content: string }>(`/api/wsl/files/read?distro=${encodeURIComponent(distro)}&path=${encodeURIComponent(path)}`),
  wslWriteFile: (distro: string, path: string, content: string) =>
    request<{ saved: boolean }>('/api/wsl/files/write', { method: 'POST', body: JSON.stringify({ distro, path, content }) }),
  wslProfiles: () => request<WSLTerminalProfile[]>('/api/wsl/profiles'),
  wslSaveProfile: (p: Partial<WSLTerminalProfile>) =>
    request<WSLTerminalProfile>('/api/wsl/profiles', { method: 'POST', body: JSON.stringify(p) }),
  wslDeleteProfile: (id: string) =>
    request<{ deleted: boolean }>(`/api/wsl/profiles?id=${encodeURIComponent(id)}`, { method: 'DELETE' }),
};
