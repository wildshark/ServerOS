export type AuthType = 'key' | 'password' | 'demo';

export interface ServerProfile {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  authType: AuthType;
  trustedFingerprint?: string;
  connected: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ServerOverview {
  hostname: string;
  os: string;
  kernel: string;
  uptime: string;
  load: string;
  memTotal: string;
  memUsed: string;
  cpuCores: string;
  ip: string;
  diskTotal?: string;
  diskUsed?: string;
  diskPct?: string;
}

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  mode: string;
  modTime: string;
}

export interface ServiceUnit {
  name: string;
  load: string;
  active: string;
  sub: string;
  description: string;
}

export interface ContainerInfo {
  id: string;
  name: string;
  image: string;
  status: string;
  ports: string;
}

export interface NginxSite {
  name: string;
  path: string;
}

export interface BrowserStatus {
  available: boolean;
  engine: string;
  path?: string;
  error?: string;
}

export interface PortEntry {
  proto: string;
  state: string;
  address: string;
  process: string;
}

export interface DiskMount {
  filesystem: string;
  type: string;
  size: string;
  used: string;
  avail: string;
  usePct: string;
  mount: string;
}

export interface SecuritySummary {
  ufw: string[];
  fail2ban: string[];
  logins: string[];
  failed: string[];
}

export interface PackageInfo {
  name: string;
  version: string;
  status: string;
}

export interface GitStatus {
  repoPath: string;
  branch: string;
  commit: string;
  remote: string;
  changes: string[];
}

export interface ProcessInfo {
  pid: number;
  ppid: number;
  user: string;
  cpu: number;
  mem: number;
  rssKb: number;
  state: string;
  elapsed: string;
  command: string;
  args: string;
}

export interface TaskManagerSnapshot {
  overview: ServerOverview;
  load1: string;
  load5: string;
  load15: string;
  total: number;
  running: number;
  sleeping: number;
  stopped: number;
  zombie: number;
  swapTotal: string;
  swapUsed: string;
  processes: ProcessInfo[];
}

export type AppId =
  | 'servers'
  | 'tasks'
  | 'terminal'
  | 'files'
  | 'services'
  | 'docker'
  | 'logs'
  | 'cron'
  | 'nginx'
  | 'ports'
  | 'browser'
  | 'disk'
  | 'security'
  | 'sshkeys'
  | 'packages'
  | 'git'
  | 'vscode'
  | 'vscodeweb'
  | 'notepad'
  | 'mcp'
  | 'dockersandbox'
  | 's3';

export interface S3Profile {
  id: string;
  name: string;
  provider: 'aws' | 'minio' | 'r2' | 'spaces' | 'custom' | 'demo';
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  hasSecret: boolean;
  usePathStyle: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface S3Object {
  key: string;
  name: string;
  isDir: boolean;
  size: number;
  etag?: string;
  lastModified?: string;
}

export interface MCPInfo {
  executable: string;
  tools: { name: string; description: string }[];
  geminiCli: { configPath: string; command: string; snippet: Record<string, unknown> };
  opencodeCli: { configPath: string; command: string; snippet: Record<string, unknown> };
}

export interface SandboxCLIInfo {
  id: string;
  name: string;
  package: string;
  binary: string;
  containerName: string;
  installed: boolean;
  running: boolean;
  validated: boolean;
  version?: string;
}

export interface SandboxStatus {
  target: 'vps' | 'windows';
  platform: string;
  dockerInstalled: boolean;
  dockerRunning: boolean;
  dockerVersion?: string;
  desktopDetected?: boolean;
  sandboxExists: boolean;
  networkReady: boolean;
  volumeReady: boolean;
  clis: SandboxCLIInfo[];
  checkedAt: string;
}

export interface SandboxJob {
  id: string;
  target: string;
  action: string;
  cli?: string;
  status: 'running' | 'success' | 'failed';
  step: string;
  progress: number;
  logs: string[];
  error?: string;
  startedAt: string;
  endedAt?: string;
}

export type SplitZone = 'left' | 'right' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export type HelpTopic = 'about' | 'shortcuts' | 'update' | 'settings';

export interface OSWindow {
  id: string;
  appId: AppId;
  title: string;
  workspace: number;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  minimized: boolean;
  maximized: boolean;
  splitZone?: SplitZone | null;
  props?: Record<string, string>;
}
