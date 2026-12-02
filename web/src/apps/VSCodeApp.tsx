import { useEffect, useState } from 'react';
import * as monaco from 'monaco-editor';
import Editor, { loader } from '@monaco-editor/react';
import editorWorker from 'monaco-editor/editor/editor.worker?worker';
import jsonWorker from 'monaco-editor/language/json/json.worker?worker';
import cssWorker from 'monaco-editor/language/css/css.worker?worker';
import htmlWorker from 'monaco-editor/language/html/html.worker?worker';
import tsWorker from 'monaco-editor/language/typescript/ts.worker?worker';
import {
  ChevronDown,
  ChevronRight,
  Code2,
  FileCode2,
  FilePlus,
  Folder,
  FolderOpen,
  FolderPlus,
  RefreshCw,
  Save,
  Server,
  TerminalSquare,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { BrowserApp } from './NetworkBrowserDiskApps';
import { TerminalApp } from './TerminalApp';
import type { FileEntry } from '../types';

self.MonacoEnvironment = {
  getWorker(_, label) {
    if (label === 'json') return new jsonWorker();
    if (label === 'css' || label === 'scss' || label === 'less') return new cssWorker();
    if (label === 'html' || label === 'handlebars' || label === 'razor') return new htmlWorker();
    if (label === 'typescript' || label === 'javascript') return new tsWorker();
    return new editorWorker();
  },
};

loader.config({ monaco });

function detectLanguage(filePath: string): string {
  const lower = filePath.toLowerCase();
  const base = lower.split('/').pop() || '';
  if (base === 'dockerfile') return 'dockerfile';
  if (base.endsWith('.ts') || base.endsWith('.tsx')) return 'typescript';
  if (base.endsWith('.js') || base.endsWith('.jsx') || base.endsWith('.mjs')) return 'javascript';
  if (base.endsWith('.json')) return 'json';
  if (base.endsWith('.go')) return 'go';
  if (base.endsWith('.py')) return 'python';
  if (base.endsWith('.rs')) return 'rust';
  if (base.endsWith('.sh') || base.endsWith('.bash') || base.endsWith('.zsh')) return 'shell';
  if (base.endsWith('.yaml') || base.endsWith('.yml')) return 'yaml';
  if (base.endsWith('.md')) return 'markdown';
  if (base.endsWith('.html') || base.endsWith('.htm')) return 'html';
  if (base.endsWith('.css') || base.endsWith('.scss')) return 'css';
  if (base.endsWith('.sql')) return 'sql';
  if (base.endsWith('.xml') || base.endsWith('.svg')) return 'xml';
  if (base.endsWith('.conf') || base.endsWith('.ini') || base.endsWith('.env')) return 'ini';
  return 'plaintext';
}

interface OpenTab {
  path: string;
  name: string;
  content: string;
  savedContent: string;
  language: string;
}

export function VSCodeApp({ serverId }: { serverId: string | null }) {
  const [mode, setMode] = useState<'workspace' | 'vscodedev' | 'codeserver'>(serverId ? 'workspace' : 'vscodedev');
  const [webIdeUrl, setWebIdeUrl] = useState<'https://vscode.dev' | 'https://github.dev'>('https://vscode.dev');
  const [rootPath, setRootPath] = useState('/srv/app');
  const [rootInput, setRootInput] = useState('/srv/app');
  const [treeMap, setTreeMap] = useState<Record<string, FileEntry[]>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({ '/srv/app': true });
  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [showSidebar, setShowSidebar] = useState(true);
  const [showTerminal, setShowTerminal] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [newEntryMode, setNewEntryMode] = useState<'file' | 'folder' | null>(null);
  const [newEntryName, setNewEntryName] = useState('');

  // Remote code-server / code serve-web tunnel state
  const [tunnelPort, setTunnelPort] = useState('8000');
  const [activeTunnelPort, setActiveTunnelPort] = useState<string | null>(null);
  const [tunnelNonce, setTunnelNonce] = useState(0);

  const loadDir = async (dirPath: string) => {
    if (!serverId) return;
    try {
      const entries = await api.listFiles(serverId, dirPath);
      const sorted = [...(entries || [])].sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      setTreeMap((prev) => ({ ...prev, [dirPath]: sorted }));
      setStatusMsg('');
    } catch (e) {
      if (dirPath === rootPath && dirPath !== '/') {
        setRootPath('/');
        setRootInput('/');
        setExpanded({ '/': true });
        void loadDir('/');
        return;
      }
      setStatusMsg((e as Error).message);
    }
  };

  useEffect(() => {
    setTreeMap({});
    setTabs([]);
    setActivePath(null);
    if (!serverId) return;
    setExpanded({ [rootPath]: true });
    void loadDir(rootPath);
  }, [serverId]);

  const openRoot = (target: string) => {
    const clean = target.trim() || '/';
    setRootPath(clean);
    setRootInput(clean);
    setExpanded((prev) => ({ ...prev, [clean]: true }));
    void loadDir(clean);
  };

  const toggleDir = (dirPath: string) => {
    const next = !expanded[dirPath];
    setExpanded((prev) => ({ ...prev, [dirPath]: next }));
    if (next && !treeMap[dirPath]) {
      void loadDir(dirPath);
    }
  };

  const openFile = async (entry: FileEntry) => {
    if (!serverId) return;
    if (entry.isDir) {
      toggleDir(entry.path);
      return;
    }
    const existing = tabs.find((t) => t.path === entry.path);
    if (existing) {
      setActivePath(existing.path);
      return;
    }
    try {
      const res = await api.readFile(serverId, entry.path);
      const tab: OpenTab = {
        path: entry.path,
        name: entry.name,
        content: res.content,
        savedContent: res.content,
        language: detectLanguage(entry.path),
      };
      setTabs((prev) => [...prev, tab]);
      setActivePath(entry.path);
      setStatusMsg('');
    } catch (e) {
      setStatusMsg((e as Error).message);
    }
  };

  const saveActiveTab = async () => {
    if (!serverId) return;
    const tab = tabs.find((t) => t.path === activePath);
    if (!tab) return;
    try {
      await api.writeFile(serverId, tab.path, tab.content);
      setTabs((prev) =>
        prev.map((t) => (t.path === tab.path ? { ...t, savedContent: t.content } : t))
      );
      setStatusMsg(`Saved ${tab.name}`);
    } catch (e) {
      setStatusMsg((e as Error).message);
    }
  };

  const closeTab = (path: string) => {
    setTabs((prev) => {
      const next = prev.filter((t) => t.path !== path);
      if (activePath === path) {
        setActivePath(next.length > 0 ? next[next.length - 1].path : null);
      }
      return next;
    });
  };

  const createEntry = async () => {
    if (!serverId) return;
    const name = newEntryName.trim();
    if (!name || !newEntryMode) return;
    const full = rootPath === '/' ? `/${name}` : `${rootPath}/${name}`;
    try {
      if (newEntryMode === 'folder') {
        await api.mkdir(serverId, full);
      } else {
        await api.writeFile(serverId, full, '');
      }
      setNewEntryMode(null);
      setNewEntryName('');
      await loadDir(rootPath);
      if (newEntryMode === 'file') {
        void openFile({ name, path: full, isDir: false, size: 0, mode: '-rw-r--r--', modTime: '' });
      }
    } catch (e) {
      setStatusMsg((e as Error).message);
    }
  };

  const deleteEntry = async (entry: FileEntry) => {
    if (!serverId) return;
    try {
      await api.deleteFile(serverId, entry.path);
      closeTab(entry.path);
      const parent = entry.path.slice(0, entry.path.lastIndexOf('/')) || '/';
      void loadDir(parent);
    } catch (e) {
      setStatusMsg((e as Error).message);
    }
  };

  const activeTab = tabs.find((t) => t.path === activePath) || null;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (activeTab && mode === 'workspace') {
          e.preventDefault();
          void saveActiveTab();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, mode]);

  const renderTree = (dirPath: string, depth = 0): React.ReactNode => {
    const entries = treeMap[dirPath] || [];
    return entries.map((entry) => {
      const isExp = Boolean(expanded[entry.path]);
      const isActive = activePath === entry.path;
      return (
        <div key={entry.path}>
          <div
            style={{ paddingLeft: `${8 + depth * 12}px` }}
            onClick={() => void openFile(entry)}
            className={`group flex items-center justify-between pr-2 py-1 cursor-pointer text-[12px] ${
              isActive ? 'bg-[#37373d] text-white' : 'text-[#cccccc] hover:bg-[#2a2d2e]'
            }`}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              {entry.isDir ? (
                <>
                  {isExp ? <ChevronDown className="w-3.5 h-3.5 shrink-0 text-slate-400" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0 text-slate-400" />}
                  {isExp ? <FolderOpen className="w-3.5 h-3.5 shrink-0 text-amber-400" /> : <Folder className="w-3.5 h-3.5 shrink-0 text-amber-400" />}
                </>
              ) : (
                <>
                  <span className="w-3.5 shrink-0" />
                  <FileCode2 className="w-3.5 h-3.5 shrink-0 text-sky-400" />
                </>
              )}
              <span className="truncate">{entry.name}</span>
            </div>
            <button
              onClick={(e) => {
                e.stopPropagation();
                void deleteEntry(entry);
              }}
              className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-rose-500/20 text-rose-400"
              title="Delete"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
          {entry.isDir && isExp && renderTree(entry.path, depth + 1)}
        </div>
      );
    });
  };

  return (
    <div className="flex flex-col h-full bg-[#1e1e1e] text-[#cccccc] text-xs select-none">
      {/* Top Mode Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 bg-[#252526] border-b border-[#333333]">
        <div className="flex flex-wrap items-center gap-1.5">
          <Code2 className="w-4 h-4 text-[#007acc]" />
          <span className="font-semibold text-slate-200">ZunoCodeIDE</span>
          <div className="flex items-center gap-0.5 ml-2 bg-[#1e1e1e] border border-[#3c3c3c] rounded p-0.5">
            <button
              onClick={() => setMode('workspace')}
              className={`px-2 py-0.5 rounded text-[11px] transition ${
                mode === 'workspace' ? 'bg-[#007acc] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              SFTP Workspace
            </button>
            <button
              onClick={() => setMode('vscodedev')}
              className={`px-2 py-0.5 rounded text-[11px] transition ${
                mode === 'vscodedev' ? 'bg-[#007acc] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              VS Code Web (vscode.dev)
            </button>
            <button
              onClick={() => setMode('codeserver')}
              className={`px-2 py-0.5 rounded text-[11px] transition ${
                mode === 'codeserver' ? 'bg-[#007acc] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Remote code-server
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {mode === 'workspace' && activeTab && (
            <button
              onClick={() => void saveActiveTab()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#007acc] hover:bg-[#1a8ad4] text-white font-medium"
              title="Save (Ctrl+S)"
            >
              <Save className="w-3 h-3" /> Save
            </button>
          )}
          {mode === 'workspace' && serverId && (
            <button
              onClick={() => setShowTerminal((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded border border-[#3c3c3c] ${
                showTerminal ? 'bg-[#007acc]/25 text-sky-300 border-[#007acc]' : 'bg-[#2d2d2d] text-slate-300 hover:bg-[#3c3c3c]'
              }`}
              title="Toggle Integrated Terminal"
            >
              <TerminalSquare className="w-3.5 h-3.5" /> Terminal
            </button>
          )}
        </div>
      </div>

      {/* Main Content */}
      {mode === 'vscodedev' ? (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-[#252526] border-b border-[#333333] text-[11px]">
            <div className="flex items-center gap-1.5">
              <span className="text-slate-400">Cloud IDE:</span>
              <button
                onClick={() => setWebIdeUrl('https://vscode.dev')}
                className={`px-2 py-0.5 rounded ${
                  webIdeUrl === 'https://vscode.dev' ? 'bg-[#007acc] text-white' : 'bg-[#2d2d2d] text-slate-300 hover:bg-[#3c3c3c]'
                }`}
              >
                vscode.dev
              </button>
              <button
                onClick={() => setWebIdeUrl('https://github.dev')}
                className={`px-2 py-0.5 rounded ${
                  webIdeUrl === 'https://github.dev' ? 'bg-[#007acc] text-white' : 'bg-[#2d2d2d] text-slate-300 hover:bg-[#3c3c3c]'
                }`}
              >
                github.dev
              </button>
            </div>
            <span className="text-slate-400 hidden sm:inline">Powered by Zuno Chromium Engine</span>
          </div>
          <div className="flex-1 min-h-0">
            <BrowserApp key={webIdeUrl} serverId={serverId} initialUrl={webIdeUrl} />
          </div>
        </div>
      ) : !serverId ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-slate-400 space-y-3">
          <Code2 className="w-10 h-10 text-[#007acc]/70" />
          <div className="text-sm font-medium text-slate-200">No SSH Server Connected</div>
          <div className="max-w-md text-xs text-slate-400">
            Connect to an SSH server to use SFTP Workspace or Remote code-server, or switch to{' '}
            <strong className="text-slate-200">VS Code Web (vscode.dev)</strong> to start coding immediately.
          </div>
          <button
            onClick={() => setMode('vscodedev')}
            className="px-3 py-1.5 rounded bg-[#007acc] hover:bg-[#1a8ad4] text-white font-medium"
          >
            Open VS Code Web (vscode.dev)
          </button>
        </div>
      ) : mode === 'workspace' ? (
        <div className="flex-1 flex min-h-0">
          {/* Activity Bar */}
          <div className="w-10 bg-[#333333] border-r border-[#252526] flex flex-col items-center py-2 gap-2 shrink-0">
            <button
              onClick={() => setShowSidebar((v) => !v)}
              className={`p-2 rounded ${showSidebar ? 'text-white border-l-2 border-[#007acc]' : 'text-slate-400 hover:text-white'}`}
              title="Explorer"
            >
              <Folder className="w-4 h-4" />
            </button>
            <button
              onClick={() => setShowTerminal((v) => !v)}
              className={`p-2 rounded ${showTerminal ? 'text-white' : 'text-slate-400 hover:text-white'}`}
              title="Toggle Terminal"
            >
              <TerminalSquare className="w-4 h-4" />
            </button>
            <button
              onClick={() => setMode('codeserver')}
              className="p-2 rounded text-slate-400 hover:text-white"
              title="Remote code-server Tunnel"
            >
              <Server className="w-4 h-4" />
            </button>
          </div>

          {/* Explorer Sidebar */}
          {showSidebar && (
            <div className="w-56 bg-[#252526] border-r border-[#333333] flex flex-col min-h-0 shrink-0">
              <div className="flex items-center justify-between px-3 py-1.5 text-[11px] uppercase tracking-wider text-slate-400 border-b border-[#333333]">
                <span>Explorer</span>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => {
                      setNewEntryMode('file');
                      setNewEntryName('');
                    }}
                    className="p-1 rounded hover:bg-[#3c3c3c] text-slate-300"
                    title="New File"
                  >
                    <FilePlus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => {
                      setNewEntryMode('folder');
                      setNewEntryName('');
                    }}
                    className="p-1 rounded hover:bg-[#3c3c3c] text-slate-300"
                    title="New Folder"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => void loadDir(rootPath)}
                    className="p-1 rounded hover:bg-[#3c3c3c] text-slate-300"
                    title="Refresh"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1 p-1.5 border-b border-[#333333]">
                <input
                  value={rootInput}
                  onChange={(e) => setRootInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && openRoot(rootInput)}
                  className="flex-1 bg-[#1e1e1e] border border-[#3c3c3c] rounded px-2 py-0.5 font-mono text-[11px] text-slate-200 focus:outline-none focus:border-[#007acc]"
                />
                <button
                  onClick={() => openRoot(rootInput)}
                  className="px-2 py-0.5 rounded bg-[#3c3c3c] hover:bg-[#4c4c4c] text-[11px]"
                >
                  Open
                </button>
              </div>

              {newEntryMode && (
                <div className="p-1.5 border-b border-[#333333] bg-[#1e1e1e] flex items-center gap-1">
                  <input
                    autoFocus
                    value={newEntryName}
                    onChange={(e) => setNewEntryName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void createEntry();
                      if (e.key === 'Escape') setNewEntryMode(null);
                    }}
                    placeholder={newEntryMode === 'folder' ? 'folder-name' : 'file.ts'}
                    className="flex-1 bg-[#252526] border border-[#007acc] rounded px-2 py-0.5 font-mono text-[11px] text-slate-100 focus:outline-none"
                  />
                </div>
              )}

              <div className="flex-1 overflow-y-auto py-1">{renderTree(rootPath)}</div>
            </div>
          )}

          {/* Editor + Bottom Terminal */}
          <div className="flex-1 flex flex-col min-w-0 min-h-0">
            {/* Tabs Bar */}
            <div className="flex items-center bg-[#252526] border-b border-[#333333] overflow-x-auto shrink-0">
              {tabs.map((tab) => {
                const dirty = tab.content !== tab.savedContent;
                const isAct = tab.path === activePath;
                return (
                  <div
                    key={tab.path}
                    onClick={() => setActivePath(tab.path)}
                    className={`flex items-center gap-2 px-3 py-1.5 border-r border-[#333333] cursor-pointer text-[12px] shrink-0 ${
                      isAct ? 'bg-[#1e1e1e] text-white border-t-2 border-t-[#007acc]' : 'bg-[#2d2d2d] text-slate-400 hover:bg-[#2a2d2e]'
                    }`}
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-sky-400" />
                    <span>{tab.name}</span>
                    {dirty && <span className="w-2 h-2 rounded-full bg-amber-400" title="Unsaved changes" />}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTab(tab.path);
                      }}
                      className="p-0.5 rounded hover:bg-[#3c3c3c] text-slate-400 hover:text-white"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Monaco Editor */}
            <div className="flex-1 min-h-0 relative">
              {activeTab ? (
                <Editor
                  height="100%"
                  theme="vs-dark"
                  path={activeTab.path}
                  language={activeTab.language}
                  value={activeTab.content}
                  onChange={(val) => {
                    const next = val ?? '';
                    setTabs((prev) =>
                      prev.map((t) => (t.path === activeTab.path ? { ...t, content: next } : t))
                    );
                  }}
                  options={{
                    minimap: { enabled: true },
                    fontSize: 13,
                    automaticLayout: true,
                    scrollBeyondLastLine: false,
                    tabSize: 2,
                  }}
                />
              ) : (
                <div className="h-full flex flex-col items-center justify-center text-center p-6 text-slate-400 space-y-3">
                  <Code2 className="w-12 h-12 text-[#007acc]/70" />
                  <div className="text-sm font-medium text-slate-200">ZunoCodeIDE Workspace</div>
                  <div className="max-w-md text-xs text-slate-400">
                    Select any file from the SFTP Explorer on the left to edit with Monaco Editor, press{' '}
                    <span className="font-mono text-slate-200">Ctrl+S</span> to save, or open the integrated terminal below.
                  </div>
                  <div className="flex flex-wrap justify-center gap-2 pt-1">
                    <button
                      onClick={() => openRoot('/srv/app')}
                      className="px-3 py-1.5 rounded bg-[#2d2d2d] hover:bg-[#3c3c3c] text-slate-200 border border-[#3c3c3c]"
                    >
                      Open /srv/app
                    </button>
                    <button
                      onClick={() => openRoot('/etc/nginx/sites-enabled')}
                      className="px-3 py-1.5 rounded bg-[#2d2d2d] hover:bg-[#3c3c3c] text-slate-200 border border-[#3c3c3c]"
                    >
                      Open Nginx Configs
                    </button>
                    <button
                      onClick={() => setShowTerminal(true)}
                      className="px-3 py-1.5 rounded bg-[#007acc]/25 hover:bg-[#007acc]/35 text-sky-300 border border-[#007acc]/40"
                    >
                      Open Terminal
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Integrated Terminal */}
            {showTerminal && (
              <div className="h-52 border-t border-[#333333] flex flex-col shrink-0">
                <div className="flex items-center justify-between px-3 py-1 bg-[#252526] border-b border-[#333333] text-[11px]">
                  <span className="font-medium text-slate-300">TERMINAL</span>
                  <button onClick={() => setShowTerminal(false)} className="text-slate-400 hover:text-white">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex-1 min-h-0">
                  <TerminalApp serverId={serverId} />
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Remote code-server / code serve-web HTTP + WebSocket SSH Tunnel Mode */
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex flex-wrap items-center gap-2 px-3 py-2 bg-[#252526] border-b border-[#333333]">
            <span className="text-slate-300">Remote Loopback Port:</span>
            <input
              value={tunnelPort}
              onChange={(e) => setTunnelPort(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  setActiveTunnelPort(tunnelPort.trim());
                  setTunnelNonce((n) => n + 1);
                }
              }}
              placeholder="8000"
              className="w-24 bg-[#1e1e1e] border border-[#3c3c3c] rounded px-2 py-1 font-mono text-slate-100 focus:outline-none focus:border-[#007acc]"
            />
            <button
              onClick={() => {
                setActiveTunnelPort(tunnelPort.trim());
                setTunnelNonce((n) => n + 1);
              }}
              className="px-3 py-1 rounded bg-[#007acc] hover:bg-[#1a8ad4] text-white font-medium"
            >
              Connect Tunnel
            </button>
            <span className="text-[11px] text-slate-400 font-mono">
              Server cmd: code serve-web --host 127.0.0.1 --port {tunnelPort || '8000'} --without-connection-token
            </span>
          </div>

          {activeTunnelPort ? (
            <iframe
              key={`${activeTunnelPort}-${tunnelNonce}`}
              title="Remote VS Code Tunnel"
              src={`/api/servers/${encodeURIComponent(serverId)}/tunnel/${encodeURIComponent(activeTunnelPort)}/`}
              className="flex-1 w-full bg-[#1e1e1e] border-0"
            />
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-slate-400 space-y-2">
              <Server className="w-10 h-10 text-[#007acc]/70" />
              <div className="text-sm font-medium text-slate-200">Remote code-server / VS Code Web Tunnel</div>
              <div className="max-w-lg text-xs text-slate-400">
                Run <code className="text-sky-300">code serve-web</code> or <code className="text-sky-300">code-server</code> on{' '}
                <code className="text-sky-300">127.0.0.1</code> on your Linux server, then click{' '}
                <strong className="text-slate-200">Connect Tunnel</strong> to proxy HTTP and WebSocket traffic over SSH.
              </div>
            </div>
          )}
        </div>
      )}

      {/* VS Code Status Bar */}
      <div className="flex items-center justify-between px-3 py-1 bg-[#007acc] text-white text-[11px]">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-medium">{serverId ? `SSH: ${serverId}` : 'ZunoCodeIDE'}</span>
          {activeTab && <span className="truncate font-mono opacity-90">{activeTab.path}</span>}
          {statusMsg && <span className="bg-black/20 px-1.5 rounded">{statusMsg}</span>}
        </div>
        <div className="flex items-center gap-3 shrink-0 font-mono">
          {activeTab && <span>{activeTab.language}</span>}
          <span>UTF-8</span>
        </div>
      </div>
    </div>
  );
}
