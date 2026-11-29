import { useEffect, useState } from 'react';
import { FileText, Folder, FolderPlus, RefreshCw, Save, Trash2, ArrowUp } from 'lucide-react';
import { api } from '../api';
import type { FileEntry } from '../types';

export function FilesApp({ serverId }: { serverId: string }) {
  const [cwd, setCwd] = useState('/');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [content, setContent] = useState('');
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState('');
  const [loading, setLoading] = useState(false);

  const loadDir = async (dir: string) => {
    setLoading(true);
    setMsg('');
    try {
      const list = await api.listFiles(serverId, dir);
      setEntries(list || []);
      setCwd(dir);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDir('/');
  }, [serverId]);

  const openEntry = async (entry: FileEntry) => {
    if (entry.isDir) {
      void loadDir(entry.path);
      return;
    }
    try {
      const res = await api.readFile(serverId, entry.path);
      setSelectedPath(entry.path);
      setContent(res.content);
      setDirty(false);
      setMsg('');
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  const saveFile = async () => {
    if (!selectedPath) return;
    try {
      await api.writeFile(serverId, selectedPath, content);
      setDirty(false);
      setMsg('Saved via SFTP');
      void loadDir(cwd);
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  const createFolder = async () => {
    const name = window.prompt('New folder name:');
    if (!name) return;
    const target = cwd === '/' ? `/${name}` : `${cwd}/${name}`;
    try {
      await api.mkdir(serverId, target);
      void loadDir(cwd);
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  const removeEntry = async (entry: FileEntry) => {
    if (!window.confirm(`Delete ${entry.path}?`)) return;
    try {
      await api.deleteFile(serverId, entry.path);
      if (selectedPath === entry.path) {
        setSelectedPath(null);
        setContent('');
      }
      void loadDir(cwd);
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  const goUp = () => {
    if (cwd === '/') return;
    const parent = cwd.split('/').slice(0, -1).join('/') || '/';
    void loadDir(parent);
  };

  return (
    <div className="flex flex-col h-full text-sm">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-slate-800 bg-slate-900/60">
        <button onClick={goUp} className="p-1.5 rounded hover:bg-slate-800 text-slate-300" title="Up">
          <ArrowUp className="w-4 h-4" />
        </button>
        <input
          value={cwd}
          onChange={(e) => setCwd(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void loadDir(cwd)}
          className="flex-1 bg-slate-950 border border-slate-800 rounded px-2.5 py-1 font-mono text-xs text-slate-200 focus:outline-none focus:border-amber-500"
        />
        <button onClick={createFolder} className="p-1.5 rounded hover:bg-slate-800 text-slate-300" title="New Folder">
          <FolderPlus className="w-4 h-4" />
        </button>
        <button onClick={() => void loadDir(cwd)} className="p-1.5 rounded hover:bg-slate-800 text-slate-300" title="Refresh">
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {msg && <div className="px-3 py-1 text-xs bg-amber-500/10 text-amber-300 border-b border-amber-500/20">{msg}</div>}

      <div className="flex-1 grid grid-cols-12 min-h-0">
        <div className="col-span-5 border-r border-slate-800 overflow-y-auto divide-y divide-slate-800/50">
          {entries.map((entry) => (
            <div
              key={entry.path}
              className={`flex items-center justify-between px-3 py-2 cursor-pointer hover:bg-slate-800/60 ${
                selectedPath === entry.path ? 'bg-amber-500/10 text-amber-200' : ''
              }`}
              onClick={() => void openEntry(entry)}
            >
              <div className="flex items-center gap-2 min-w-0">
                {entry.isDir ? (
                  <Folder className="w-4 h-4 text-amber-400 shrink-0" />
                ) : (
                  <FileText className="w-4 h-4 text-sky-400 shrink-0" />
                )}
                <span className="truncate font-mono text-xs">{entry.name}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-[11px] text-slate-500 font-mono">{entry.isDir ? 'dir' : `${entry.size}B`}</span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    void removeEntry(entry);
                  }}
                  className="p-1 rounded hover:bg-rose-500/20 text-slate-500 hover:text-rose-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
          {entries.length === 0 && <div className="p-4 text-xs text-slate-500">Empty directory</div>}
        </div>

        <div className="col-span-7 flex flex-col min-h-0 bg-slate-950/70">
          {selectedPath ? (
            <>
              <div className="flex items-center justify-between px-3 py-1.5 border-b border-slate-800 bg-slate-900/40">
                <span className="font-mono text-xs text-slate-300 truncate">{selectedPath}</span>
                <button
                  onClick={() => void saveFile()}
                  disabled={!dirty}
                  className="flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-40"
                >
                  <Save className="w-3.5 h-3.5" /> Save
                </button>
              </div>
              <textarea
                value={content}
                onChange={(e) => {
                  setContent(e.target.value);
                  setDirty(true);
                }}
                spellCheck={false}
                className="flex-1 w-full p-3 bg-transparent font-mono text-xs text-slate-200 focus:outline-none resize-none"
              />
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center text-xs text-slate-500">
              Select a file to view or edit over SFTP
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
