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
  | 'traffic'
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
  | 'dbmanager'
  | 'wsl'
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

export interface TrafficEntry {
  id: string;
  timestamp: string;
  direction: 'incoming' | 'outgoing' | 'vps';
  method: string;
  url: string;
  protocol: string;
  sourceIp: string;
  destIp: string;
  statusCode: number;
  durationMs: number;
  bytesIn: number;
  bytesOut: number;
  reqHeaders?: Record<string, string>;
  respHeaders?: Record<string, string>;
  reqPreview?: string;
  respPreview?: string;
  userAgent?: string;
  suspicious: boolean;
  alertReason?: string;
}

export interface TrafficAlert {
  id: string;
  timestamp: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  category: string;
  direction: string;
  sourceIp: string;
  destIp: string;
  method: string;
  target: string;
  description: string;
  acknowledged: boolean;
}

export interface TrafficHistoryBucket {
  bucket: string;
  requests: number;
  incoming: number;
  outgoing: number;
  errors4xx: number;
  errors5xx: number;
  suspicious: number;
  bytesIn: number;
  bytesOut: number;
  totalLatencyMs: number;
  avgLatencyMs: number;
}

export interface TrafficEndpointStat {
  target: string;
  count: number;
  errors: number;
  avgMs: number;
  bytes: number;
}

export interface TrafficIPStat {
  ip: string;
  requests: number;
  bytes: number;
  errors: number;
}

export interface TrafficAnalytics {
  totalRequests: number;
  incomingCount: number;
  outgoingCount: number;
  vpsCount: number;
  activeAlerts: number;
  totalBytesIn: number;
  totalBytesOut: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  status2xx: number;
  status3xx: number;
  status4xx: number;
  status5xx: number;
  protocols: Record<string, number>;
  topEndpoints?: TrafficEndpointStat[];
  topSourceIps?: TrafficIPStat[];
  topDestIps?: TrafficIPStat[];
  history: TrafficHistoryBucket[];
}

export interface TrafficSnapshot {
  entries: TrafficEntry[];
  alerts: TrafficAlert[];
  analytics: TrafficAnalytics;
}

export interface VPSTrafficSummary {
  interface: string;
  rxBytes: number;
  txBytes: number;
  activeConns: number;
  entries: TrafficEntry[];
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

export type DBEngine = 'mysql' | 'mariadb' | 'postgres' | 'sqlite';

export interface DBConnectionProfile {
  id: string;
  name: string;
  engine: DBEngine;
  environment: 'production' | 'staging' | 'development';
  host: string;
  port: number;
  username: string;
  hasPassword: boolean;
  defaultDb: string;
  filePath?: string;
  sslEnabled: boolean;
  sslMode?: string;
  sshTunnelServerId?: string;
  role: 'admin' | 'editor' | 'viewer';
  mfaRequired: boolean;
  isDemo: boolean;
  connected: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DBColumnDef {
  name: string;
  type: string;
  nullable: boolean;
  defaultValue?: string;
  primaryKey: boolean;
  autoIncrement: boolean;
  unique: boolean;
  comment?: string;
}

export interface DBForeignKeyDef {
  name: string;
  column: string;
  refTable: string;
  refColumn: string;
  onDelete?: string;
  onUpdate?: string;
}

export interface DBIndexDef {
  name: string;
  columns: string[];
  unique: boolean;
  method?: string;
}

export interface DBTableSchema {
  name: string;
  rowCount: number;
  sizeBytes: number;
  engine?: string;
  columns: DBColumnDef[];
  foreignKeys: DBForeignKeyDef[];
  indexes: DBIndexDef[];
  constraints?: string[];
  posX?: number;
  posY?: number;
}

export interface DBObject {
  name: string;
  kind: 'view' | 'procedure' | 'function' | 'trigger' | 'event' | 'index';
  table?: string;
  definition: string;
  createdAt?: string;
}

export interface DBDatabaseInfo {
  name: string;
  sizeBytes: number;
  tablesCount: number;
  viewsCount: number;
  charset?: string;
}

export interface DBSchemaSnapshot {
  profileId: string;
  database: string;
  databases: DBDatabaseInfo[];
  tables: DBTableSchema[];
  views: DBObject[];
  procedures: DBObject[];
  functions: DBObject[];
  triggers: DBObject[];
  events: DBObject[];
  indexes: DBObject[];
}

export interface DBTableDataResult {
  table: string;
  primaryKey: string;
  columns: DBColumnDef[];
  rows: Record<string, unknown>[];
  totalCount: number;
}

export interface DBQueryResult {
  sql: string;
  columns: string[];
  rows: Record<string, unknown>[];
  rowsAffected: number;
  durationMs: number;
  explainPlan?: string[];
  performanceNotes?: string[];
  executedAt: string;
}

export interface DBSavedQuery {
  id: string;
  name: string;
  profileId: string;
  database: string;
  sql: string;
  durationMs?: number;
  isSaved: boolean;
  createdAt: string;
}

export interface DBPrivilegeRule {
  level: 'global' | 'database' | 'table' | 'column';
  database?: string;
  table?: string;
  column?: string;
  privileges: string[];
}

export interface DBUser {
  username: string;
  host?: string;
  role: string;
  superuser: boolean;
  privileges: DBPrivilegeRule[];
}

export interface DBBackupRecord {
  id: string;
  profileId: string;
  database: string;
  kind: 'full' | 'incremental' | 'scheduled';
  compressed: boolean;
  fileName: string;
  sizeBytes: number;
  status: 'queued' | 'running' | 'completed' | 'failed';
  error?: string;
  createdAt: string;
}

export interface DBBackupSchedule {
  id: string;
  profileId: string;
  database: string;
  cronExpr: string;
  kind: string;
  compressed: boolean;
  enabled: boolean;
}

export interface DBRunningQuery {
  pid: number;
  user: string;
  database: string;
  state: string;
  durationMs: number;
  slow: boolean;
  sql: string;
}

export interface DBMonitorSnapshot {
  profileId: string;
  database: string;
  activeConnections: number;
  maxConnections: number;
  queriesPerSec: number;
  cacheHitRatio: number;
  cpuPercent: number;
  memoryMb: number;
  databaseSizeBytes: number;
  tableSizes: Record<string, number>;
  runningQueries: DBRunningQuery[];
  slowQueries: DBRunningQuery[];
  timestamp: string;
}

export interface DBAuditEntry {
  id: string;
  timestamp: string;
  actor: string;
  role: string;
  profileId: string;
  database?: string;
  action: string;
  target: string;
  status: string;
  details?: string;
}

export interface DBAIResponse {
  task: string;
  sql?: string;
  explanation: string;
  suggestions?: string[];
}

export interface WSLDistroInfo {
  name: string;
  state: string;
  version: number;
  isDefault: boolean;
}

export interface LocalShellInfo {
  id: string;
  name: string;
  kind: 'powershell' | 'cmd' | 'gitbash' | 'wsl';
  distro?: string;
  command: string;
  available: boolean;
}

export interface WSLTerminalProfile {
  id: string;
  name: string;
  kind: 'wsl' | 'powershell' | 'cmd' | 'gitbash';
  distro?: string;
  startDir?: string;
  startupCmd?: string;
  env?: Record<string, string>;
}

export interface WSLResourceMetrics {
  distro: string;
  state: string;
  version: number;
  cpuPercent: string;
  loadAvg: string;
  memTotalMb: number;
  memUsedMb: number;
  diskTotal: string;
  diskUsed: string;
  diskPct: string;
  uptime: string;
  devTools: Record<string, boolean>;
  sshRunning: boolean;
  collectedAt: string;
}

export interface WSLContainer {
  id: string;
  name: string;
  image: string;
  status: string;
  state: string;
  ports: string;
}

export interface WSLFileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  modTime: string;
}

export interface LogErrorEntry {
  id: string;
  severity: 'critical' | 'error' | 'warning';
  source: string;
  message: string;
}

export interface LogErrorReport {
  totalScanned: number;
  criticalCount: number;
  errorCount: number;
  warningCount: number;
  entries: LogErrorEntry[];
  checkedAt: string;
}
