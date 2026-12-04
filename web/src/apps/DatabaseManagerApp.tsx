import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Archive,
  Bot,
  ChevronDown,
  ChevronRight,
  Code2,
  Database,
  Edit3,
  Eye,
  FunctionSquare,
  KeyRound,
  Layers,
  Lock,
  Moon,
  Network,
  Plus,
  Plug,
  PowerOff,
  RefreshCw,
  Server,
  Sun,
  Table2,
  Trash2,
  Users,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import type { DBConnectionProfile, DBEngine, DBSchemaSnapshot, ServerProfile } from '../types';
import { AIAuditPanel } from './dbmanager/AIAuditPanel';
import { BackupsPanel } from './dbmanager/BackupsPanel';
import { DataGridPanel } from './dbmanager/DataGridPanel';
import { DatabasesObjectsPanel } from './dbmanager/DatabasesObjectsPanel';
import { ERDPanel } from './dbmanager/ERDPanel';
import { MonitorPanel } from './dbmanager/MonitorPanel';
import { QueryStudioPanel } from './dbmanager/QueryStudioPanel';
import { TableDesignerPanel } from './dbmanager/TableDesignerPanel';
import { UsersPanel } from './dbmanager/UsersPanel';
import { Btn, DBContext, Empty, Field, MFAPrompt, Modal, Spinner, errMsg, formatBytes, inputCls, notify } from './dbmanager/shared';

type WorkspaceTab = 'grid' | 'studio' | 'designer' | 'erd' | 'objects' | 'users' | 'backups' | 'monitor' | 'ai';

const TABS: { id: WorkspaceTab; label: string; icon: typeof Table2 }[] = [
  { id: 'grid', label: 'Data Grid', icon: Table2 },
  { id: 'studio', label: 'SQL Studio', icon: Code2 },
  { id: 'designer', label: 'Table Designer', icon: Layers },
  { id: 'erd', label: 'ERD Designer', icon: Network },
  { id: 'objects', label: 'DB & Objects', icon: Database },
  { id: 'users', label: 'Users & RBAC', icon: Users },
  { id: 'backups', label: 'Backups & I/O', icon: Archive },
  { id: 'monitor', label: 'Monitor', icon: Activity },
  { id: 'ai', label: 'AI & Audit', icon: Bot },
];

const ENV_BADGE: Record<string, string> = {
  production: 'bg-rose-500/15 text-rose-500 border-rose-500/30',
  staging: 'bg-amber-500/15 text-amber-500 border-amber-500/30',
  development: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30',
};

const DEFAULT_PORTS: Record<DBEngine, number> = {
  postgres: 5432,
  mysql: 3306,
  mariadb: 3306,
  sqlite: 0,
};

interface ProfileForm {
  id?: string;
  name: string;
  engine: DBEngine;
  environment: 'production' | 'staging' | 'development';
  host: string;
  port: number;
  username: string;
  password: string;
  defaultDb: string;
  filePath: string;
  sslEnabled: boolean;
  sslMode: string;
  sshTunnelServerId: string;
  role: 'admin' | 'editor' | 'viewer';
  mfaRequired: boolean;
  mfaCode: string;
  isDemo: boolean;
}

const emptyForm = (): ProfileForm => ({
  name: '',
  engine: 'postgres',
  environment: 'development',
  host: '127.0.0.1',
  port: 5432,
  username: 'postgres',
  password: '',
  defaultDb: 'postgres',
  filePath: '',
  sslEnabled: true,
  sslMode: 'require',
  sshTunnelServerId: '',
  role: 'admin',
  mfaRequired: false,
  mfaCode: '',
  isDemo: false,
});

export function DatabaseManagerApp() {
  const [dark, setDark] = useState(true);
  const [profiles, setProfiles] = useState<DBConnectionProfile[]>([]);
  const [sshServers, setSSHServers] = useState<ServerProfile[]>([]);
  const [activeId, setActiveId] = useState<string>('');
  const [activeDB, setActiveDB] = useState<string>('');
  const [schema, setSchema] = useState<DBSchemaSnapshot | null>(null);
  const [selectedTable, setSelectedTable] = useState<string | null>(null);
  const [tab, setTab] = useState<WorkspaceTab>('grid');
  const [pendingSQL, setPendingSQL] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({ tables: true, views: true });
  const [connModal, setConnModal] = useState<ProfileForm | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [mfaResolver, setMfaResolver] = useState<((code: string | null) => void) | null>(null);

  const selectedTableRef = useRef<string | null>(selectedTable);
  selectedTableRef.current = selectedTable;

  const loadProfiles = useCallback(async () => {
    setLoading(true);
    try {
      const [list, srvs] = await Promise.all([api.dbListProfiles(), api.listServers().catch(() => [])]);
      setProfiles(list || []);
      setSSHServers(srvs || []);
      setActiveId((cur) => {
        if (list && list.length && !list.some((p) => p.id === cur)) {
          const first = list.find((p) => p.connected) || list[0];
          setActiveDB(first.defaultDb);
          return first.id;
        }
        return cur;
      });
    } catch (e) {
      notify(errMsg(e), 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProfiles();
  }, [loadProfiles]);

  const activeProfile = useMemo(() => profiles.find((p) => p.id === activeId) || null, [profiles, activeId]);

  const refreshSchema = useCallback(async () => {
    if (!activeProfile) return;
    try {
      const snap = await api.dbSchema(activeProfile.id, activeDB || activeProfile.defaultDb);
      setSchema(snap);
      if (snap.database && snap.database !== activeDB) setActiveDB(snap.database);
      const curTable = selectedTableRef.current;
      if (snap.tables.length && (!curTable || !snap.tables.some((t) => t.name === curTable))) {
        setSelectedTable(snap.tables[0].name);
      } else if (!snap.tables.length) {
        setSelectedTable(null);
      }
    } catch (e) {
      notify(`Schema load failed: ${errMsg(e)}`, 'error');
    }
  }, [activeProfile, activeDB]);

  useEffect(() => {
    if (activeProfile) void refreshSchema();
  }, [activeProfile, activeDB, refreshSchema]);

  const requestMFA = () =>
    new Promise<string | null>((resolve) => {
      setMfaResolver(() => resolve);
    });

  const openInQueryStudio = (sql: string) => {
    setPendingSQL(sql);
    setTab('studio');
  };

  const toggleSection = (key: string) => setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));

  const grouped = useMemo(() => {
    const map: Record<'production' | 'staging' | 'development', DBConnectionProfile[]> = {
      production: [],
      staging: [],
      development: [],
    };
    profiles.forEach((p) => {
      const k = p.environment in map ? p.environment : 'development';
      map[k].push(p);
    });
    return map;
  }, [profiles]);

  const connectProfile = async (p: DBConnectionProfile) => {
    try {
      const updated = await api.dbConnect(p.id);
      setProfiles((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      setActiveId(updated.id);
      setActiveDB(updated.defaultDb);
      notify(`Connected to ${updated.name}`, 'success');
    } catch (e) {
      notify(errMsg(e), 'error');
    }
  };

  const disconnectProfile = async (p: DBConnectionProfile) => {
    await api.dbDisconnect(p.id);
    setProfiles((prev) => prev.map((x) => (x.id === p.id ? { ...x, connected: false } : x)));
    notify(`Disconnected ${p.name}`, 'info');
  };

  const deleteProfile = async (p: DBConnectionProfile) => {
    if (!window.confirm(`Delete connection "${p.name}"?`)) return;
    try {
      await api.dbDeleteProfile(p.id);
      notify(`Deleted connection ${p.name}`, 'success');
      if (activeId === p.id) {
        setActiveId('');
        setSchema(null);
      }
      await loadProfiles();
    } catch (e) {
      notify(errMsg(e), 'error');
    }
  };

  const testConn = async () => {
    if (!connModal) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.dbTestProfile({ ...connModal });
      setTestResult(`✓ ${res.message}`);
    } catch (e) {
      setTestResult(`✕ ${errMsg(e)}`);
    } finally {
      setTesting(false);
    }
  };

  const saveConn = async () => {
    if (!connModal) return;
    try {
      const saved = await api.dbSaveProfile({ ...connModal });
      notify(`Saved connection ${saved.name}`, 'success');
      setConnModal(null);
      await loadProfiles();
      setActiveId(saved.id);
      setActiveDB(saved.defaultDb);
    } catch (e) {
      notify(errMsg(e), 'error');
    }
  };

  const themeVars = dark
    ? ({
        '--db-bg': '#0b1120',
        '--db-panel': '#111827',
        '--db-panel2': '#1e293b',
        '--db-border': '#263248',
        '--db-text': '#e2e8f0',
        '--db-muted': '#94a3b8',
        '--db-accent': '#3b82f6',
        '--db-input': '#0f172a',
        '--db-hover': 'rgba(59, 130, 246, 0.08)',
      } as React.CSSProperties)
    : ({
        '--db-bg': '#f8fafc',
        '--db-panel': '#ffffff',
        '--db-panel2': '#f1f5f9',
        '--db-border': '#cbd5e1',
        '--db-text': '#0f172a',
        '--db-muted': '#475569',
        '--db-accent': '#2563eb',
        '--db-input': '#ffffff',
        '--db-hover': 'rgba(37, 99, 235, 0.06)',
      } as React.CSSProperties);

  const openEditModal = (p: DBConnectionProfile) => {
    setTestResult(null);
    setConnModal({
      id: p.id,
      name: p.name,
      engine: p.engine,
      environment: p.environment,
      host: p.host,
      port: p.port,
      username: p.username,
      password: '',
      defaultDb: p.defaultDb,
      filePath: p.filePath || '',
      sslEnabled: p.sslEnabled,
      sslMode: p.sslMode || 'require',
      sshTunnelServerId: p.sshTunnelServerId || '',
      role: p.role,
      mfaRequired: p.mfaRequired,
      mfaCode: '',
      isDemo: p.isDemo,
    });
  };

  return (
    <div style={themeVars} className="flex flex-col h-full w-full bg-[var(--db-bg)] text-[var(--db-text)] select-text overflow-hidden">
      {/* Top Bar */}
      <header className="flex items-center gap-2 px-3 py-1.5 border-b border-[var(--db-border)] bg-[var(--db-panel)] shrink-0">
        <Database className="w-4 h-4 text-[var(--db-accent)]" />
        <span className="text-[12px] font-bold tracking-wide">Zuno Database Manager</span>
        {activeProfile && (
          <span className={`text-[10px] px-1.5 py-0.5 rounded border uppercase font-semibold ${ENV_BADGE[activeProfile.environment] || ''}`}>
            {activeProfile.environment}
          </span>
        )}
        {activeProfile?.sslEnabled && (
          <span className="inline-flex items-center gap-1 text-[10px] text-emerald-500">
            <Lock className="w-3 h-3" /> TLS
          </span>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          <Btn
            variant="primary"
            onClick={() => {
              setTestResult(null);
              setConnModal(emptyForm());
            }}
          >
            <Plus className="w-3.5 h-3.5" /> New Connection
          </Btn>
          <Btn onClick={() => setDark((d) => !d)} title={dark ? 'Switch to Light theme' : 'Switch to Dark theme'}>
            {dark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </Btn>
        </div>
      </header>

      <div className="flex flex-1 min-h-0">
        {/* Left Sidebar: Environment Connections + Tree Explorer */}
        <aside className="w-64 shrink-0 border-r border-[var(--db-border)] bg-[var(--db-panel)] flex flex-col min-h-0">
          <div className="p-2 border-b border-[var(--db-border)] max-h-[42%] overflow-auto space-y-2">
            {loading && !profiles.length ? (
              <Spinner label="Loading connections…" />
            ) : (
              (['production', 'staging', 'development'] as const).map((env) => {
                const list = grouped[env];
                if (!list.length) return null;
                return (
                  <div key={env}>
                    <div className="text-[10px] uppercase tracking-wider text-[var(--db-muted)] font-semibold px-1 mb-1">{env}</div>
                    {list.map((p) => {
                      const isActive = p.id === activeId;
                      return (
                        <div
                          key={p.id}
                          onClick={() => {
                            setActiveId(p.id);
                            setActiveDB(p.defaultDb);
                          }}
                          className={`group flex items-center gap-1.5 px-2 py-1 rounded text-[11px] cursor-pointer ${
                            isActive ? 'bg-[var(--db-accent)]/15 text-[var(--db-accent)] font-semibold' : 'hover:bg-[var(--db-hover)]'
                          }`}
                        >
                          <span className={`w-2 h-2 rounded-full shrink-0 ${p.connected ? 'bg-emerald-500' : 'bg-slate-500'}`} />
                          <Server className="w-3 h-3 shrink-0 opacity-70" />
                          <span className="truncate flex-1" title={`${p.name} (${p.engine})`}>
                            {p.name}
                          </span>
                          <span className="text-[9px] font-mono uppercase opacity-70">{p.engine === 'postgres' ? 'PG' : p.engine === 'mariadb' ? 'MDB' : p.engine === 'mysql' ? 'MY' : 'SQ3'}</span>
                          <div className="hidden group-hover:flex items-center gap-0.5">
                            {p.connected ? (
                              <button title="Disconnect" onClick={(e) => { e.stopPropagation(); void disconnectProfile(p); }} className="p-0.5 hover:text-amber-500">
                                <PowerOff className="w-3 h-3" />
                              </button>
                            ) : (
                              <button title="Connect" onClick={(e) => { e.stopPropagation(); void connectProfile(p); }} className="p-0.5 hover:text-emerald-500">
                                <Plug className="w-3 h-3" />
                              </button>
                            )}
                            <button title="Edit" onClick={(e) => { e.stopPropagation(); openEditModal(p); }} className="p-0.5 hover:text-[var(--db-accent)]">
                              <Edit3 className="w-3 h-3" />
                            </button>
                            <button title="Delete" onClick={(e) => { e.stopPropagation(); void deleteProfile(p); }} className="p-0.5 hover:text-rose-500">
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })
            )}
          </div>

          {/* Database Explorer Tree */}
          <div className="flex-1 min-h-0 overflow-auto p-2 text-[11px]">
            {!activeProfile ? (
              <Empty>Select a connection.</Empty>
            ) : !schema ? (
              <Spinner label="Inspecting schema…" />
            ) : (
              <div className="space-y-2">
                <div className="flex items-center gap-1">
                  <select
                    value={activeDB}
                    onChange={(e) => setActiveDB(e.target.value)}
                    className={`${inputCls} font-mono text-[11px]`}
                    aria-label="Active database"
                  >
                    {schema.databases.map((d) => (
                      <option key={d.name} value={d.name}>
                        {d.name} ({d.tablesCount})
                      </option>
                    ))}
                  </select>
                  <button onClick={() => void refreshSchema()} title="Refresh Explorer" className="p-1 rounded hover:bg-[var(--db-panel2)]">
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Tree categories */}
                {[
                  { key: 'tables', label: `Tables (${schema.tables.length})`, icon: Table2, items: schema.tables.map((t) => ({ name: t.name, meta: `${t.rowCount}r` })) },
                  { key: 'views', label: `Views (${schema.views.length})`, icon: Eye, items: schema.views.map((v) => ({ name: v.name, sql: v.definition })) },
                  { key: 'procedures', label: `Stored Procedures (${schema.procedures.length})`, icon: Code2, items: schema.procedures.map((p) => ({ name: p.name, sql: p.definition })) },
                  { key: 'functions', label: `Functions (${schema.functions.length})`, icon: FunctionSquare, items: schema.functions.map((f) => ({ name: f.name, sql: f.definition })) },
                  { key: 'triggers', label: `Triggers (${schema.triggers.length})`, icon: Zap, items: schema.triggers.map((t) => ({ name: t.name, sql: t.definition })) },
                  { key: 'events', label: `Events (${schema.events.length})`, icon: Activity, items: schema.events.map((e) => ({ name: e.name, sql: e.definition })) },
                  { key: 'indexes', label: `Indexes (${schema.indexes.length})`, icon: KeyRound, items: schema.indexes.map((i) => ({ name: i.name, sql: i.definition })) },
                ].map((cat) => {
                  const Icon = cat.icon;
                  const open = !!expanded[cat.key];
                  return (
                    <div key={cat.key}>
                      <button
                        onClick={() => toggleSection(cat.key)}
                        className="w-full flex items-center gap-1 px-1 py-0.5 rounded hover:bg-[var(--db-hover)] text-[var(--db-muted)] font-semibold"
                      >
                        {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                        <Icon className="w-3 h-3" />
                        <span>{cat.label}</span>
                      </button>
                      {open && (
                        <div className="pl-4 mt-0.5 space-y-0.5">
                          {cat.items.map((item) => (
                            <button
                              key={item.name}
                              onClick={() => {
                                if (cat.key === 'tables') {
                                  setSelectedTable(item.name);
                                  if (tab !== 'grid' && tab !== 'designer') setTab('grid');
                                } else if ('sql' in item && item.sql) {
                                  openInQueryStudio(item.sql);
                                }
                              }}
                              className={`w-full flex items-center justify-between px-1.5 py-0.5 rounded font-mono text-left ${
                                cat.key === 'tables' && selectedTable === item.name
                                  ? 'bg-[var(--db-accent)]/20 text-[var(--db-accent)]'
                                  : 'hover:bg-[var(--db-hover)]'
                              }`}
                            >
                              <span className="truncate">{item.name}</span>
                              {'meta' in item && item.meta && <span className="text-[9px] text-[var(--db-muted)]">{item.meta}</span>}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
                <div className="pt-2 border-t border-[var(--db-border)] text-[10px] text-[var(--db-muted)]">
                  Total schema: {formatBytes(schema.databases.find((d) => d.name === activeDB)?.sizeBytes || 0)}
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* Main Workspace */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0">
          <nav className="flex items-center gap-0.5 px-2 pt-1.5 border-b border-[var(--db-border)] bg-[var(--db-panel)] overflow-x-auto shrink-0" aria-label="Database Manager Views">
            {TABS.map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => setTab(t.id)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-t text-[11px] font-medium whitespace-nowrap border-b-2 transition ${
                    active ? 'border-[var(--db-accent)] text-[var(--db-accent)] bg-[var(--db-bg)]' : 'border-transparent text-[var(--db-muted)] hover:text-[var(--db-text)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" /> {t.label}
                </button>
              );
            })}
          </nav>

          <div className="flex-1 min-h-0">
            {!activeProfile ? (
              <Empty>Create or select a database connection to begin.</Empty>
            ) : (
              <DBContext.Provider
                value={{
                  profile: activeProfile,
                  db: activeDB || activeProfile.defaultDb,
                  schema,
                  refreshSchema,
                  selectedTable,
                  setSelectedTable,
                  openInQueryStudio,
                  requestMFA,
                  canWrite: activeProfile.role !== 'viewer',
                  isAdmin: activeProfile.role === 'admin',
                }}
              >
                {tab === 'grid' && <DataGridPanel />}
                {tab === 'studio' && <QueryStudioPanel pendingSQL={pendingSQL} onConsumePending={() => setPendingSQL(null)} dark={dark} />}
                {tab === 'designer' && <TableDesignerPanel />}
                {tab === 'erd' && <ERDPanel />}
                {tab === 'objects' && <DatabasesObjectsPanel onSwitchDB={(name) => setActiveDB(name)} />}
                {tab === 'users' && <UsersPanel />}
                {tab === 'backups' && <BackupsPanel />}
                {tab === 'monitor' && <MonitorPanel />}
                {tab === 'ai' && <AIAuditPanel />}
              </DBContext.Provider>
            )}
          </div>
        </main>
      </div>

      {/* Add / Edit Connection Modal */}
      {connModal && (
        <Modal title={connModal.id ? `Edit Connection: ${connModal.name}` : 'New Database Connection'} onClose={() => setConnModal(null)} wide>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Connection Name">
              <input value={connModal.name} onChange={(e) => setConnModal({ ...connModal, name: e.target.value })} className={inputCls} placeholder="Prod Primary PostgreSQL" />
            </Field>
            <Field label="Database Engine">
              <select
                value={connModal.engine}
                onChange={(e) => {
                  const eng = e.target.value as DBEngine;
                  setConnModal({ ...connModal, engine: eng, port: DEFAULT_PORTS[eng] });
                }}
                className={inputCls}
              >
                <option value="postgres">PostgreSQL</option>
                <option value="mysql">MySQL</option>
                <option value="mariadb">MariaDB</option>
                <option value="sqlite">SQLite</option>
              </select>
            </Field>
            <Field label="Environment Group">
              <select value={connModal.environment} onChange={(e) => setConnModal({ ...connModal, environment: e.target.value as ProfileForm['environment'] })} className={inputCls}>
                <option value="production">Production</option>
                <option value="staging">Staging</option>
                <option value="development">Development</option>
              </select>
            </Field>
            <Field label="RBAC Role">
              <select value={connModal.role} onChange={(e) => setConnModal({ ...connModal, role: e.target.value as ProfileForm['role'] })} className={inputCls}>
                <option value="admin">Admin (Full Control)</option>
                <option value="editor">Editor (DML &amp; DDL)</option>
                <option value="viewer">Viewer (Read-Only)</option>
              </select>
            </Field>

            {connModal.engine === 'sqlite' ? (
              <div className="col-span-2">
                <Field label="SQLite File Path">
                  <input value={connModal.filePath} onChange={(e) => setConnModal({ ...connModal, filePath: e.target.value })} className={`${inputCls} font-mono`} placeholder="/srv/app/data.db" />
                </Field>
              </div>
            ) : (
              <>
                <Field label="Host / IP">
                  <input value={connModal.host} onChange={(e) => setConnModal({ ...connModal, host: e.target.value })} className={`${inputCls} font-mono`} />
                </Field>
                <Field label="Port">
                  <input type="number" value={connModal.port} onChange={(e) => setConnModal({ ...connModal, port: Number(e.target.value) })} className={`${inputCls} font-mono`} />
                </Field>
                <Field label="Username">
                  <input value={connModal.username} onChange={(e) => setConnModal({ ...connModal, username: e.target.value })} className={`${inputCls} font-mono`} />
                </Field>
                <Field label="Password (Vault Encrypted)">
                  <input type="password" value={connModal.password} onChange={(e) => setConnModal({ ...connModal, password: e.target.value })} className={inputCls} placeholder={connModal.id ? 'Leave blank to keep existing' : '••••••••'} />
                </Field>
              </>
            )}

            <Field label="Default Database">
              <input value={connModal.defaultDb} onChange={(e) => setConnModal({ ...connModal, defaultDb: e.target.value })} className={`${inputCls} font-mono`} />
            </Field>
            <Field label="SSH Tunnel Server (Optional)">
              <select value={connModal.sshTunnelServerId} onChange={(e) => setConnModal({ ...connModal, sshTunnelServerId: e.target.value })} className={inputCls}>
                <option value="">Direct TCP / TLS</option>
                {sshServers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.host})
                  </option>
                ))}
              </select>
            </Field>

            <div className="col-span-2 flex flex-wrap items-center gap-4 pt-1 text-[11px]">
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={connModal.sslEnabled} onChange={(e) => setConnModal({ ...connModal, sslEnabled: e.target.checked })} /> SSL / TLS Encryption
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={connModal.mfaRequired} onChange={(e) => setConnModal({ ...connModal, mfaRequired: e.target.checked })} /> Require MFA PIN for Destructive Ops
              </label>
              {connModal.mfaRequired && (
                <input
                  value={connModal.mfaCode}
                  onChange={(e) => setConnModal({ ...connModal, mfaCode: e.target.value.replace(/\D/g, '') })}
                  className={`${inputCls} w-32 font-mono`}
                  placeholder="6-digit PIN"
                  maxLength={8}
                />
              )}
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={connModal.isDemo} onChange={(e) => setConnModal({ ...connModal, isDemo: e.target.checked })} /> Demo Sandbox Mode
              </label>
            </div>
          </div>

          {testResult && (
            <div className={`mt-3 p-2 rounded text-[11px] font-mono ${testResult.startsWith('✓') ? 'bg-emerald-500/15 text-emerald-500' : 'bg-rose-500/15 text-rose-500'}`}>
              {testResult}
            </div>
          )}

          <div className="flex justify-end gap-2 mt-4">
            <Btn onClick={() => void testConn()} disabled={testing}>
              <Plug className="w-3.5 h-3.5" /> {testing ? 'Testing…' : 'Test Connection'}
            </Btn>
            <Btn onClick={() => setConnModal(null)}>Cancel</Btn>
            <Btn variant="primary" onClick={() => void saveConn()}>
              Save Profile
            </Btn>
          </div>
        </Modal>
      )}

      {mfaResolver && (
        <MFAPrompt
          onSubmit={(code) => {
            mfaResolver(code);
            setMfaResolver(null);
          }}
          onCancel={() => {
            mfaResolver(null);
            setMfaResolver(null);
          }}
        />
      )}
    </div>
  );
}
