import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Container,
  Cpu,
  Folder,
  FolderOpen,
  FileText,
  HardDrive,
  Play,
  Plus,
  PowerOff,
  RefreshCw,
  RotateCw,
  Save,
  Settings2,
  Shield,
  Square,
  Star,
  Terminal,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import { pushNotification } from '../components/NotificationCenter';
import type {
  LocalShellInfo,
  WSLContainer,
  WSLDistroInfo,
  WSLFileEntry,
  WSLResourceMetrics,
  WSLTerminalProfile,
} from '../types';
import { TerminalApp } from './TerminalApp';

type WSLTab = 'distros' | 'terminal' | 'files' | 'docker' | 'profiles';

export function WSLApp() {
  const [tab, setTab] = useState<WSLTab>('distros');
  const [available, setAvailable] = useState(true);
  const [distros, setDistros] = useState<WSLDistroInfo[]>([]);
  const [shells, setShells] = useState<LocalShellInfo[]>([]);
  const [selectedDistro, setSelectedDistro] = useState('');
  const [resources, setResources] = useState<WSLResourceMetrics | null>(null);
  const [containers, setContainers] = useState<WSLContainer[]>([]);
  const [profiles, setProfiles] = useState<WSLTerminalProfile[]>([]);
  const [termTarget, setTermTarget] = useState<{ kind: string; distro?: string; title?: string; profileId?: string } | null>(null);

  // Cross-FS file browser
  const [fsTarget, setFsTarget] = useState<string>(''); // '' = Windows Host, otherwise distro name
  const [fsPath, setFsPath] = useState<string>('');
  const [fsEntries, setFsEntries] = useState<WSLFileEntry[]>([]);
  const [editingFile, setEditingFile] = useState<{ path: string; content: string } | null>(null);

  // Native WSL command runner
  const [cmdInput, setCmdInput] = useState('uname -a && lsb_release -a 2>/dev/null || cat /etc/os-release');
  const [cmdOutput, setCmdOutput] = useState('');

  // Profile form
  const [newProfile, setNewProfile] = useState<Partial<WSLTerminalProfile>>({
    name: '',
    kind: 'wsl',
    distro: '',
    startDir: '~',
    startupCmd: '',
  });

  const loadAll = useCallback(async () => {
    try {
      const [dRes, pRes] = await Promise.all([api.wslDistros(), api.wslProfiles()]);
      setAvailable(dRes.available);
      setDistros(dRes.distros || []);
      setShells(dRes.shells || []);
      setProfiles(pRes || []);
      if (dRes.distros?.length && !selectedDistro) {
        const def = dRes.distros.find((x) => x.isDefault) || dRes.distros[0];
        setSelectedDistro(def.name);
      }
    } catch (e) {
      pushNotification({ title: 'WSL Detection', message: String(e), level: 'error', category: 'system' });
    }
  }, [selectedDistro]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const loadDistroDetails = useCallback(async () => {
    if (!selectedDistro) return;
    try {
      const [res, ctrs] = await Promise.all([
        api.wslResources(selectedDistro).catch(() => null),
        api.wslContainers(selectedDistro).catch(() => []),
      ]);
      setResources(res);
      setContainers(ctrs || []);
    } catch {
      // ignore if distro is stopped
    }
  }, [selectedDistro]);

  useEffect(() => {
    void loadDistroDetails();
  }, [loadDistroDetails]);

  const loadFiles = useCallback(async (targetDistro: string, path: string) => {
    try {
      const res = await api.wslListFiles(targetDistro, path);
      setFsPath(res.path);
      setFsEntries(res.entries || []);
    } catch (e) {
      pushNotification({ title: 'WSL File Explorer', message: String(e), level: 'error', category: 'system' });
    }
  }, []);

  useEffect(() => {
    if (tab === 'files') void loadFiles(fsTarget, fsPath);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, fsTarget]);

  const launchTerminal = (kind: string, distro?: string, title?: string, profileId?: string) => {
    setTermTarget({ kind, distro, title, profileId });
    setTab('terminal');
  };

  const runDistroAction = async (action: 'terminate' | 'set-default' | 'start-ssh', distro: string) => {
    try {
      await api.wslDistroAction(action, distro);
      pushNotification({ title: 'WSL', message: `Action "${action}" completed for ${distro}`, level: 'success', category: 'system' });
      void loadAll();
      void loadDistroDetails();
    } catch (e) {
      pushNotification({ title: 'WSL', message: String(e), level: 'error', category: 'system' });
    }
  };

  const execCommand = async () => {
    if (!selectedDistro || !cmdInput.trim()) return;
    try {
      const res = await api.wslExec(selectedDistro, cmdInput);
      setCmdOutput(`${res.stdout}${res.stderr ? `\n[stderr]\n${res.stderr}` : ''}\n[exit ${res.exitCode} · ${res.durationMs}ms]`);
    } catch (e) {
      setCmdOutput(String(e));
    }
  };

  const controlContainer = async (id: string, action: 'start' | 'stop' | 'restart') => {
    if (!selectedDistro) return;
    try {
      await api.wslControlContainer(selectedDistro, id, action);
      pushNotification({ title: 'WSL2 Docker', message: `Container ${id}: ${action}`, level: 'success', category: 'deployment' });
      void loadDistroDetails();
    } catch (e) {
      pushNotification({ title: 'WSL2 Docker', message: String(e), level: 'error', category: 'deployment' });
    }
  };

  const openFile = async (entry: WSLFileEntry) => {
    if (entry.isDir) {
      void loadFiles(fsTarget, entry.path);
      return;
    }
    try {
      const res = await api.wslReadFile(fsTarget, entry.path);
      setEditingFile({ path: entry.path, content: res.content });
    } catch (e) {
      pushNotification({ title: 'Read File', message: String(e), level: 'error', category: 'system' });
    }
  };

  const saveFile = async () => {
    if (!editingFile) return;
    try {
      await api.wslWriteFile(fsTarget, editingFile.path, editingFile.content);
      pushNotification({ title: 'File Saved', message: editingFile.path, level: 'success', category: 'action' });
    } catch (e) {
      pushNotification({ title: 'Save Failed', message: String(e), level: 'error', category: 'action' });
    }
  };

  const saveProfile = async () => {
    if (!newProfile.name?.trim()) return;
    try {
      await api.wslSaveProfile(newProfile);
      setNewProfile({ name: '', kind: 'wsl', distro: selectedDistro, startDir: '~', startupCmd: '' });
      pushNotification({ title: 'Terminal Profile', message: `Saved profile "${newProfile.name}"`, level: 'success', category: 'action' });
      void loadAll();
    } catch (e) {
      pushNotification({ title: 'Terminal Profile', message: String(e), level: 'error', category: 'action' });
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#070b14] text-slate-200 overflow-hidden">
      {/* Header & Tabs */}
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-slate-800 bg-[#0b111e] shrink-0">
        <Terminal className="w-4 h-4 text-emerald-400" />
        <span className="text-xs font-bold tracking-wide">WSL &amp; Local Shell Hub</span>
        <span className={`text-[10px] px-2 py-0.5 rounded-full font-mono ${available ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-400'}`}>
          {available ? `${distros.length} WSL distro(s)` : 'Local Shells Mode'}
        </span>

        <div className="flex items-center gap-1 ml-2">
          {(
            [
              ['distros', 'Distributions & Resources'],
              ['terminal', 'Multi-Terminal'],
              ['files', 'Windows & WSL Files'],
              ['docker', 'WSL2 Docker'],
              ['profiles', 'Startup Profiles'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`px-2.5 py-1 rounded text-[11px] font-medium transition ${
                tab === id ? 'bg-[#367bf0] text-white' : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <button onClick={() => void loadAll()} title="Refresh WSL" className="ml-auto p-1 rounded hover:bg-slate-800 text-slate-400">
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Tab 1: Distros, Quick Shell Launchers, Native Exec & Resources */}
      {tab === 'distros' && (
        <div className="flex-1 overflow-auto p-3 space-y-4">
          {/* Quick Local Shell Launchers */}
          <section className="p-3 rounded-lg border border-slate-800 bg-[#0b111e]">
            <div className="text-[11px] font-semibold text-slate-300 mb-2">Launch Local or WSL Shell</div>
            <div className="flex flex-wrap gap-2">
              {shells.map((s) => (
                <button
                  key={s.id}
                  onClick={() => launchTerminal(s.kind, s.distro, s.name)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-900 border border-slate-700/80 hover:border-[#367bf0] text-[11px] font-medium"
                >
                  <Terminal className="w-3.5 h-3.5 text-[#6ea8fe]" />
                  {s.name}
                </button>
              ))}
            </div>
          </section>

          {/* Installed WSL Distros */}
          <section className="space-y-2">
            <div className="text-[11px] font-semibold text-slate-300">Installed WSL Distributions</div>
            {!distros.length ? (
              <div className="p-6 rounded-lg border border-slate-800 bg-[#0b111e] text-xs text-slate-400">
                No WSL distributions detected. You can still use PowerShell, CMD, and Git Bash in the Multi-Terminal tab, or install a distro with <code className="text-[#6ea8fe]">wsl --install</code>.
              </div>
            ) : (
              <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3">
                {distros.map((d) => {
                  const sel = d.name === selectedDistro;
                  const running = d.state.toLowerCase() === 'running';
                  return (
                    <div
                      key={d.name}
                      onClick={() => setSelectedDistro(d.name)}
                      className={`p-3 rounded-lg border cursor-pointer transition ${
                        sel ? 'border-[#367bf0] bg-[#367bf0]/[0.08]' : 'border-slate-800 bg-[#0b111e] hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span className={`w-2 h-2 rounded-full ${running ? 'bg-emerald-400' : 'bg-slate-500'}`} />
                        <span className="font-semibold text-xs">{d.name}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 font-mono text-cyan-400">WSL{d.version}</span>
                        {d.isDefault && <Star className="w-3.5 h-3.5 text-amber-400 ml-auto" />}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-1">State: {d.state}</div>
                      <div className="flex flex-wrap gap-1.5 mt-3">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            launchTerminal('wsl', d.name, d.name);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#367bf0] text-white text-[10px]"
                        >
                          <Terminal className="w-3 h-3" /> Open Shell
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            void runDistroAction('start-ssh', d.name);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[10px]"
                        >
                          <Shield className="w-3 h-3 text-emerald-400" /> Start SSH
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            void runDistroAction('set-default', d.name);
                          }}
                          className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[10px]"
                        >
                          Set Default
                        </button>
                        {running && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              void runDistroAction('terminate', d.name);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-rose-500/15 text-rose-400 hover:bg-rose-500/25 text-[10px]"
                          >
                            <PowerOff className="w-3 h-3" /> Stop
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Resource Monitor & Native Command Runner for Selected Distro */}
          {selectedDistro && (
            <div className="grid lg:grid-cols-2 gap-3">
              <section className="p-3 rounded-lg border border-slate-800 bg-[#0b111e] space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold flex items-center gap-1.5">
                    <Activity className="w-4 h-4 text-[#6ea8fe]" /> {selectedDistro} Resources &amp; Dev Tools
                  </span>
                  <button onClick={() => void loadDistroDetails()} className="text-[11px] text-[#6ea8fe] hover:underline">
                    Refresh
                  </button>
                </div>
                {resources ? (
                  <>
                    <div className="grid grid-cols-3 gap-2 text-[11px] font-mono">
                      <div className="p-2 rounded bg-slate-900 border border-slate-800">
                        <div className="text-slate-400 flex items-center gap-1"><Cpu className="w-3 h-3" /> CPU / Load</div>
                        <div className="text-sm font-semibold mt-0.5">{resources.cpuPercent || '0%'}</div>
                        <div className="text-[10px] text-slate-500">{resources.loadAvg}</div>
                      </div>
                      <div className="p-2 rounded bg-slate-900 border border-slate-800">
                        <div className="text-slate-400">Memory</div>
                        <div className="text-sm font-semibold mt-0.5">{resources.memUsedMb} / {resources.memTotalMb} MB</div>
                      </div>
                      <div className="p-2 rounded bg-slate-900 border border-slate-800">
                        <div className="text-slate-400 flex items-center gap-1"><HardDrive className="w-3 h-3" /> Disk (/)</div>
                        <div className="text-sm font-semibold mt-0.5">{resources.diskUsed} / {resources.diskTotal} ({resources.diskPct})</div>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
                      <span className={`px-2 py-0.5 rounded ${resources.sshRunning ? 'bg-emerald-500/15 text-emerald-400' : 'bg-slate-800 text-slate-400'}`}>
                        sshd: {resources.sshRunning ? 'running' : 'stopped'}
                      </span>
                      {Object.entries(resources.devTools || {}).map(([tool, ok]) => (
                        <span key={tool} className={`px-2 py-0.5 rounded ${ok ? 'bg-[#367bf0]/20 text-[#6ea8fe]' : 'bg-slate-900 text-slate-500'}`}>
                          {tool}
                        </span>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="text-xs text-slate-500">Click Refresh to inspect live resources inside {selectedDistro}.</div>
                )}
              </section>

              <section className="p-3 rounded-lg border border-slate-800 bg-[#0b111e] space-y-2">
                <div className="text-xs font-semibold">Execute Linux Command in {selectedDistro}</div>
                <div className="flex gap-2">
                  <input
                    value={cmdInput}
                    onChange={(e) => setCmdInput(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && void execCommand()}
                    className="flex-1 bg-slate-950 border border-slate-700 rounded px-2.5 py-1 text-xs font-mono"
                    aria-label="WSL command"
                  />
                  <button onClick={() => void execCommand()} className="inline-flex items-center gap-1 px-3 py-1 rounded bg-[#367bf0] text-white text-xs">
                    <Play className="w-3.5 h-3.5" /> Run
                  </button>
                </div>
                <pre className="p-2 rounded bg-slate-950 border border-slate-800 text-[11px] font-mono text-slate-300 max-h-36 overflow-auto whitespace-pre-wrap">
                  {cmdOutput || 'Command output appears here…'}
                </pre>
              </section>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Multi-Terminal */}
      {tab === 'terminal' && (
        <div className="flex-1 min-h-0">
          <TerminalApp defaultShell={termTarget || { kind: distros[0] ? 'wsl' : 'powershell', distro: distros[0]?.name, title: distros[0]?.name || 'PowerShell' }} />
        </div>
      )}

      {/* Tab 3: Windows & WSL Cross-FS File Explorer */}
      {tab === 'files' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex items-center gap-2 px-3 py-2 border-b border-slate-800 bg-[#0b111e]">
            <select
              value={fsTarget}
              onChange={(e) => {
                setFsTarget(e.target.value);
                setFsPath('');
                setEditingFile(null);
              }}
              className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs"
              aria-label="Filesystem target"
            >
              <option value="">Windows Host Filesystem</option>
              {distros.map((d) => (
                <option key={d.name} value={d.name}>
                  WSL · {d.name}
                </option>
              ))}
            </select>
            <input
              value={fsPath}
              onChange={(e) => setFsPath(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void loadFiles(fsTarget, fsPath)}
              className="flex-1 bg-slate-950 border border-slate-700 rounded px-2.5 py-1 text-xs font-mono"
              aria-label="Current path"
            />
            <button onClick={() => void loadFiles(fsTarget, fsPath)} className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs">
              Go
            </button>
          </div>

          <div className="flex-1 grid md:grid-cols-2 min-h-0">
            <div className="overflow-auto border-r border-slate-800 divide-y divide-slate-800/60">
              {fsEntries.map((f) => (
                <button
                  key={f.path}
                  onClick={() => void openFile(f)}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-slate-800/60"
                >
                  {f.isDir ? <FolderOpen className="w-4 h-4 text-amber-400 shrink-0" /> : <FileText className="w-4 h-4 text-sky-400 shrink-0" />}
                  <span className="truncate flex-1 font-mono">{f.name}</span>
                  {!f.isDir && <span className="text-[10px] text-slate-500 font-mono">{f.size} B</span>}
                </button>
              ))}
              {!fsEntries.length && (
                <div className="p-6 text-center text-xs text-slate-500 flex flex-col items-center gap-1">
                  <Folder className="w-5 h-5" /> Empty directory
                </div>
              )}
            </div>
            <div className="flex flex-col min-h-0 bg-[#0b111e]">
              {editingFile ? (
                <>
                  <div className="flex items-center justify-between px-3 py-1.5 border-b border-slate-800 text-xs">
                    <span className="font-mono truncate">{editingFile.path}</span>
                    <button onClick={() => void saveFile()} className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#367bf0] text-white text-[11px]">
                      <Save className="w-3 h-3" /> Save
                    </button>
                  </div>
                  <textarea
                    value={editingFile.content}
                    onChange={(e) => setEditingFile({ ...editingFile, content: e.target.value })}
                    className="flex-1 p-3 bg-slate-950 font-mono text-xs text-slate-200 focus:outline-none resize-none"
                  />
                </>
              ) : (
                <div className="p-6 text-xs text-slate-500">Select a file to view or edit across Windows and WSL filesystems.</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tab 4: WSL2 Docker & Containers */}
      {tab === 'docker' && (
        <div className="flex-1 overflow-auto p-3 space-y-3">
          <div className="flex items-center gap-2">
            <Container className="w-4 h-4 text-cyan-400" />
            <span className="text-xs font-semibold">Docker Containers inside {selectedDistro || 'WSL2'}</span>
            <button onClick={() => void loadDistroDetails()} className="ml-auto px-2.5 py-1 rounded bg-slate-800 text-xs">
              Refresh
            </button>
          </div>
          {!containers.length ? (
            <div className="p-6 rounded border border-slate-800 bg-[#0b111e] text-xs text-slate-400">
              No Docker containers found in {selectedDistro || 'selected WSL2 distro'} (ensure Docker Engine / Docker Desktop WSL2 integration is running).
            </div>
          ) : (
            <table className="w-full text-xs font-mono border-collapse">
              <thead className="text-left text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-1.5">Name</th>
                  <th className="py-1.5">Image</th>
                  <th className="py-1.5">Status</th>
                  <th className="py-1.5">Ports</th>
                  <th className="py-1.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {containers.map((c) => (
                  <tr key={c.id} className="border-b border-slate-800/70">
                    <td className="py-2 font-semibold">{c.name}</td>
                    <td className="text-slate-400">{c.image}</td>
                    <td>{c.status}</td>
                    <td className="text-slate-500">{c.ports}</td>
                    <td className="text-right space-x-1">
                      <button onClick={() => void controlContainer(c.id, 'start')} className="p-1 rounded bg-emerald-500/15 text-emerald-400" title="Start">
                        <Play className="w-3 h-3" />
                      </button>
                      <button onClick={() => void controlContainer(c.id, 'restart')} className="p-1 rounded bg-sky-500/15 text-sky-400" title="Restart">
                        <RotateCw className="w-3 h-3" />
                      </button>
                      <button onClick={() => void controlContainer(c.id, 'stop')} className="p-1 rounded bg-rose-500/15 text-rose-400" title="Stop">
                        <Square className="w-3 h-3" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Tab 5: Terminal Profiles & Startup Config */}
      {tab === 'profiles' && (
        <div className="flex-1 overflow-auto p-3 space-y-4">
          <section className="p-3 rounded-lg border border-slate-800 bg-[#0b111e] space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold">
              <Settings2 className="w-4 h-4 text-[#6ea8fe]" /> Create Terminal Startup Profile
            </div>
            <div className="grid sm:grid-cols-5 gap-2">
              <input
                value={newProfile.name || ''}
                onChange={(e) => setNewProfile({ ...newProfile, name: e.target.value })}
                placeholder="Profile Name"
                className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs"
              />
              <select
                value={newProfile.kind || 'wsl'}
                onChange={(e) => setNewProfile({ ...newProfile, kind: e.target.value as WSLTerminalProfile['kind'] })}
                className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs"
              >
                <option value="wsl">WSL</option>
                <option value="powershell">PowerShell</option>
                <option value="cmd">CMD</option>
                <option value="gitbash">Git Bash</option>
              </select>
              <input
                value={newProfile.distro || ''}
                onChange={(e) => setNewProfile({ ...newProfile, distro: e.target.value })}
                placeholder="Distro (if WSL)"
                className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs font-mono"
              />
              <input
                value={newProfile.startDir || ''}
                onChange={(e) => setNewProfile({ ...newProfile, startDir: e.target.value })}
                placeholder="Start dir (~ or C:\)"
                className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs font-mono"
              />
              <div className="flex gap-1">
                <input
                  value={newProfile.startupCmd || ''}
                  onChange={(e) => setNewProfile({ ...newProfile, startupCmd: e.target.value })}
                  placeholder="Startup cmd"
                  className="flex-1 bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs font-mono"
                />
                <button onClick={() => void saveProfile()} className="px-2.5 py-1 rounded bg-[#367bf0] text-white text-xs">
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </section>

          <div className="grid sm:grid-cols-2 gap-2">
            {profiles.map((p) => (
              <div key={p.id} className="flex items-center justify-between p-3 rounded-lg border border-slate-800 bg-[#0b111e] text-xs">
                <div>
                  <div className="font-semibold">{p.name}</div>
                  <div className="text-[11px] font-mono text-slate-400">
                    {p.kind} {p.distro ? `· ${p.distro}` : ''} {p.startDir ? `· cd ${p.startDir}` : ''} {p.startupCmd ? `· ${p.startupCmd}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => launchTerminal(p.kind, p.distro, p.name, p.id)}
                    className="px-2.5 py-1 rounded bg-[#367bf0] text-white text-[11px]"
                  >
                    Launch
                  </button>
                  <button
                    onClick={() => void api.wslDeleteProfile(p.id).then(loadAll)}
                    className="p-1 rounded text-rose-400 hover:bg-rose-500/15"
                    title="Delete profile"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
