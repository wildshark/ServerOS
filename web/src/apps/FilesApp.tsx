import { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  Download,
  FileText,
  Folder,
  FolderInput,
  FolderPlus,
  Pencil,
  RefreshCw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../api';
import type { FileEntry } from '../types';

function formatBytes(n: number): string {
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

export function FilesApp({
  serverId,
  initialPath,
  initialFile,
}: {
  serverId: string;
  initialPath?: string;
  initialFile?: string;
}) {
  const [cwd, setCwd] = useState(initialPath || '/');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [content, setContent] = useState('');
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState('');
  const [loading, setLoading] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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
    const startDir = initialPath || '/';
    void loadDir(startDir);
    if (initialFile) {
      void api
        .readFile(serverId, initialFile)
        .then((res) => {
          setSelectedPath(initialFile);
          setContent(res.content);
          setDirty(false);
        })
        .catch((e) => setMsg((e as Error).message));
    }
  }, [serverId, initialPath, initialFile]);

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

  const handleUploadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const dest = cwd === '/' ? `/${f.name}` : `${cwd}/${f.name}`;
        setUploadPct(0);
        await api.uploadFileStream(serverId, dest, f, (loaded, total) => {
          setUploadPct(total > 0 ? Math.round((loaded / total) * 100) : 100);
        });
      }
      setUploadPct(null);
      setMsg(`Uploaded ${files.length} file(s) to ${cwd}`);
      void loadDir(cwd);
    } catch (err) {
      setUploadPct(null);
      setMsg((err as Error).message);
    }
  };

  const downloadEntry = (entry: FileEntry) => {
    const a = document.createElement('a');
    a.href = api.downloadFileUrl(serverId, entry.path);
    a.download = entry.isDir ? `${entry.name}.zip` : entry.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const renameEntry = async (entry: FileEntry) => {
    const nextName = window.prompt(`Rename ${entry.name} to:`, entry.name);
    if (!nextName || nextName === entry.name) return;
    const newPath = cwd === '/' ? `/${nextName.trim()}` : `${cwd}/${nextName.trim()}`;
    try {
      await api.renameFile(serverId, entry.path, newPath);
      if (selectedPath === entry.path) setSelectedPath(newPath);
      setMsg(`Renamed to ${nextName.trim()}`);
      void loadDir(cwd);
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  const moveEntry = async (entry: FileEntry) => {
    const destDir = window.prompt(`Move ${entry.name} to directory:`, '/root/uploads');
    if (!destDir) return;
    const cleanDir = destDir.trim().replace(/\/$/, '') || '/';
    const newPath = cleanDir === '/' ? `/${entry.name}` : `${cleanDir}/${entry.name}`;
    try {
      await api.renameFile(serverId, entry.path, newPath);
      if (selectedPath === entry.path) setSelectedPath(null);
      setMsg(`Moved to ${newPath}`);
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
      <div className="flex items-center gap-1.5 px-3 py-2 border-b border-slate-800 bg-slate-900/60">
        <button onClick={goUp} className="p-1.5 rounded hover:bg-slate-800 text-slate-300" title="Up">
          <ArrowUp className="w-4 h-4" />
        </button>
        <input
          value={cwd}
          onChange={(e) => setCwd(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void loadDir(cwd)}
          className="flex-1 bg-slate-950 border border-slate-800 rounded px-2.5 py-1 font-mono text-xs text-slate-200 focus:outline-none focus:border-amber-500"
        />
        <button
          onClick={() => void loadDir('/root/uploads')}
          className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] font-mono text-[#6ea8fe]"
          title="Jump to /root/uploads"
        >
          /root/uploads
        </button>
        <button
          onClick={() => fileInputRef.current?.click()}
          className="p-1.5 rounded hover:bg-slate-800 text-sky-400"
          title="Upload files to current directory"
        >
          <Upload className="w-4 h-4" />
        </button>
        <input ref={fileInputRef} type="file" multiple className="hidden" onChange={(e) => void handleUploadFiles(e)} />
        <button onClick={() => void createFolder()} className="p-1.5 rounded hover:bg-slate-800 text-slate-300" title="New Folder">
          <FolderPlus className="w-4 h-4" />
        </button>
        <button onClick={() => void loadDir(cwd)} className="p-1.5 rounded hover:bg-slate-800 text-slate-300" title="Refresh">
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {uploadPct !== null && (
        <div className="px-3 py-1 bg-sky-500/10 text-sky-300 text-xs border-b border-sky-500/20 flex items-center justify-between">
          <span>Uploading... {uploadPct}%</span>
        </div>
      )}
      {msg && <div className="px-3 py-1 text-xs bg-amber-500/10 text-amber-300 border-b border-amber-500/20">{msg}</div>}

      <div className="flex-1 grid grid-cols-12 min-h-0">
        <div className="col-span-5 border-r border-slate-800 overflow-y-auto divide-y divide-slate-800/50">
          {entries.map((entry) => (
            <div
              key={entry.path}
              className={`group flex items-center justify-between px-3 py-2 cursor-pointer hover:bg-slate-800/60 ${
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
              <div className="flex items-center gap-1 shrink-0">
                <span className="text-[11px] text-slate-500 font-mono mr-1">
                  {entry.isDir ? 'dir' : formatBytes(entry.size)}
                </span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    downloadEntry(entry);
                  }}
                  className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-emerald-500/20 text-slate-400 hover:text-emerald-300"
                  title={entry.isDir ? 'Download folder (.zip)' : 'Download file'}
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    void renameEntry(entry);
                  }}
                  className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-amber-500/20 text-slate-400 hover:text-amber-300"
                  title="Rename"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    void moveEntry(entry);
                  }}
                  className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-violet-500/20 text-slate-400 hover:text-violet-300"
                  title="Move"
                >
                  <FolderInput className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    void removeEntry(entry);
                  }}
                  className="p-1 rounded hover:bg-rose-500/20 text-slate-500 hover:text-rose-400"
                  title="Delete"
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
            <div className="flex-1 flex items-center justify-center text-xs text-slate-500 p-4 text-center">
              Select a file to view or edit over SFTP, or drag &amp; drop files/folders anywhere to upload to /root/uploads/
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
