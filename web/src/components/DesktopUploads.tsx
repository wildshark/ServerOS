import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  File as FileIcon,
  FileArchive,
  FileCode2,
  FileImage,
  FileText,
  Folder,
  FolderInput,
  Pencil,
  RotateCw,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { FileEntry } from '../types';

export const UPLOADS_DIR = '/root/uploads';
const UPLOAD_POS_KEY = 'zuno_upload_icon_pos_v1';

interface FSFileEntry {
  isFile: true;
  isDirectory: false;
  name: string;
  file: (ok: (f: File) => void, err?: (e: unknown) => void) => void;
}

interface FSDirectoryReader {
  readEntries: (ok: (entries: FSEntry[]) => void, err?: (e: unknown) => void) => void;
}

interface FSDirectoryEntry {
  isFile: false;
  isDirectory: true;
  name: string;
  createReader: () => FSDirectoryReader;
}

type FSEntry = FSFileEntry | FSDirectoryEntry;

interface DroppedBatch {
  dirs: string[];
  files: { file: File; relPath: string }[];
}

function sanitizeRelSegment(seg: string): string {
  return seg.replace(/\\/g, '/').split('/').filter((p) => p && p !== '.' && p !== '..').join('/');
}

async function readAllDirEntries(reader: FSDirectoryReader): Promise<FSEntry[]> {
  const all: FSEntry[] = [];
  while (true) {
    const batch = await new Promise<FSEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (!batch || batch.length === 0) break;
    all.push(...batch);
  }
  return all;
}

async function traverseEntry(entry: FSEntry, parentRel: string, out: DroppedBatch): Promise<void> {
  const safeName = sanitizeRelSegment(entry.name);
  if (!safeName) return;
  const rel = parentRel ? `${parentRel}/${safeName}` : safeName;

  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => {
      entry.file(resolve, reject);
    });
    out.files.push({ file, relPath: rel });
    return;
  }

  if (entry.isDirectory) {
    out.dirs.push(rel);
    const children = await readAllDirEntries(entry.createReader());
    for (const child of children) {
      await traverseEntry(child, rel, out);
    }
  }
}

export async function extractDroppedItems(dt: DataTransfer): Promise<DroppedBatch> {
  const out: DroppedBatch = { dirs: [], files: [] };
  const items = Array.from(dt.items || []);
  const webkitEntries: FSEntry[] = [];

  for (const item of items) {
    if (item.kind !== 'file') continue;
    const getEntry = (item as DataTransferItem & { webkitGetAsEntry?: () => FSEntry | null }).webkitGetAsEntry;
    const entry = getEntry ? getEntry.call(item) : null;
    if (entry) {
      webkitEntries.push(entry);
    }
  }

  if (webkitEntries.length > 0) {
    for (const entry of webkitEntries) {
      await traverseEntry(entry, '', out);
    }
    return out;
  }

  // Fallback for environments without webkitGetAsEntry
  for (const file of Array.from(dt.files || [])) {
    const rel = sanitizeRelSegment((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name);
    if (rel) {
      out.files.push({ file, relPath: rel });
    }
  }
  return out;
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function pickFileIcon(entry: FileEntry) {
  if (entry.isDir) return { Icon: Folder, cls: 'text-amber-400' };
  const low = entry.name.toLowerCase();
  if (/\.(png|jpe?g|gif|webp|svg|ico)$/.test(low)) return { Icon: FileImage, cls: 'text-pink-400' };
  if (/\.(zip|tar|gz|tgz|bz2|xz|7z|rar)$/.test(low)) return { Icon: FileArchive, cls: 'text-orange-400' };
  if (/\.(ts|tsx|js|jsx|go|py|rs|sh|json|ya?ml|toml|sql|html|css|c|cpp|java)$/.test(low)) {
    return { Icon: FileCode2, cls: 'text-sky-400' };
  }
  if (/\.(md|txt|log|conf|ini|csv)$/.test(low)) return { Icon: FileText, cls: 'text-emerald-300' };
  return { Icon: FileIcon, cls: 'text-slate-300' };
}

interface UploadTask {
  id: string;
  relPath: string;
  remotePath: string;
  file: File;
  size: number;
  loaded: number;
  status: 'queued' | 'uploading' | 'done' | 'error';
  error?: string;
}

type PosMap = Record<string, { x: number; y: number }>;

function loadUploadPos(): PosMap {
  try {
    const raw = localStorage.getItem(UPLOAD_POS_KEY);
    return raw ? (JSON.parse(raw) as PosMap) : {};
  } catch {
    return {};
  }
}

export function DesktopUploads({
  serverId,
  onOpenEntry,
  onNotify,
}: {
  serverId: string | null;
  onOpenEntry: (entry: FileEntry) => void;
  onNotify: (msg: string) => void;
}) {
  const [items, setItems] = useState<FileEntry[]>([]);
  const [positions, setPositions] = useState<PosMap>(loadUploadPos);
  const [dragOverlay, setDragOverlay] = useState(false);
  const [tasks, setTasks] = useState<UploadTask[]>([]);
  const [hudVisible, setHudVisible] = useState(false);
  const [speedBps, setSpeedBps] = useState(0);

  const [ctxMenu, setCtxMenu] = useState<{ entry: FileEntry; x: number; y: number } | null>(null);
  const [dialog, setDialog] = useState<
    | { mode: 'rename'; entry: FileEntry; value: string }
    | { mode: 'move'; entry: FileEntry; value: string }
    | { mode: 'delete'; entry: FileEntry }
    | null
  >(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [dialogErr, setDialogErr] = useState('');

  const dragCounterRef = useRef(0);
  const iconDragRef = useRef<{
    path: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  const refreshUploads = useCallback(async () => {
    if (!serverId) {
      setItems([]);
      return;
    }
    try {
      const list = await api.listFiles(serverId, UPLOADS_DIR);
      setItems(list || []);
    } catch {
      try {
        await api.mkdir(serverId, UPLOADS_DIR);
        const list = await api.listFiles(serverId, UPLOADS_DIR);
        setItems(list || []);
      } catch {
        setItems([]);
      }
    }
  }, [serverId]);

  useEffect(() => {
    void refreshUploads();
  }, [refreshUploads]);

  useEffect(() => {
    const closeMenu = () => setCtxMenu(null);
    window.addEventListener('click', closeMenu);
    return () => window.removeEventListener('click', closeMenu);
  }, []);

  const runUploadBatch = useCallback(
    async (dirs: string[], batchTasks: UploadTask[]) => {
      if (!serverId) {
        onNotify('Connect to an SSH server before uploading files.');
        return;
      }

      setHudVisible(true);
      const startTime = performance.now();
      let bytesCompleted = 0;

      // 1. Ensure /root/uploads and all dropped subdirectories exist
      try {
        await api.mkdir(serverId, UPLOADS_DIR);
        for (const d of dirs) {
          await api.mkdir(serverId, `${UPLOADS_DIR}/${d}`);
        }
      } catch (e) {
        onNotify(`Failed to prepare ${UPLOADS_DIR}: ${(e as Error).message}`);
        return;
      }

      if (batchTasks.length === 0 && dirs.length > 0) {
        await refreshUploads();
        onNotify(`Uploaded ${dirs.length} folder(s) to ${UPLOADS_DIR}/`);
        return;
      }

      // 2. Concurrent worker pool (up to 3 parallel streams for fast bulk uploads + smooth large files)
      let cursor = 0;
      let okCount = 0;
      let failCount = 0;

      const worker = async () => {
        while (cursor < batchTasks.length) {
          const idx = cursor++;
          const task = batchTasks[idx];
          setTasks((prev) =>
            prev.map((t) => (t.id === task.id ? { ...t, status: 'uploading', error: undefined } : t))
          );

          try {
            await api.uploadFileStream(serverId, task.remotePath, task.file, (loaded) => {
              const elapsedSec = Math.max(0.1, (performance.now() - startTime) / 1000);
              setSpeedBps((bytesCompleted + loaded) / elapsedSec);
              setTasks((prev) =>
                prev.map((t) => (t.id === task.id ? { ...t, loaded } : t))
              );
            });
            bytesCompleted += task.size;
            okCount++;
            setTasks((prev) =>
              prev.map((t) => (t.id === task.id ? { ...t, loaded: t.size, status: 'done' } : t))
            );
            // Immediately refresh desktop icons so newly completed uploads appear right away
            void refreshUploads();
          } catch (e) {
            failCount++;
            const msg = (e as Error).message || 'Upload failed';
            setTasks((prev) =>
              prev.map((t) => (t.id === task.id ? { ...t, status: 'error', error: msg } : t))
            );
          }
        }
      };

      const concurrency = Math.min(3, batchTasks.length);
      await Promise.all(Array.from({ length: concurrency }, () => worker()));
      await refreshUploads();

      if (failCount === 0) {
        onNotify(
          okCount === 1
            ? `Uploaded ${batchTasks[0].relPath} to ${UPLOADS_DIR}/`
            : `Uploaded ${okCount} files to ${UPLOADS_DIR}/`
        );
      } else {
        onNotify(`Upload finished: ${okCount} succeeded, ${failCount} failed`);
      }
    },
    [serverId, onNotify, refreshUploads]
  );

  const retryTask = (task: UploadTask) => {
    const reset: UploadTask = { ...task, loaded: 0, status: 'queued', error: undefined };
    setTasks((prev) => prev.map((t) => (t.id === task.id ? reset : t)));
    void runUploadBatch([], [reset]);
  };

  // Global OS file/folder drag-and-drop listeners
  useEffect(() => {
    const isExternalFileDrag = (e: DragEvent) => {
      const types = Array.from(e.dataTransfer?.types || []);
      return types.includes('Files') && !types.includes('application/x-zuno-app');
    };

    const onDragEnter = (e: DragEvent) => {
      if (!isExternalFileDrag(e)) return;
      e.preventDefault();
      dragCounterRef.current++;
      setDragOverlay(true);
    };

    const onDragOver = (e: DragEvent) => {
      if (!isExternalFileDrag(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      setDragOverlay(true);
    };

    const onDragLeave = (e: DragEvent) => {
      if (!isExternalFileDrag(e)) return;
      e.preventDefault();
      dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
      if (dragCounterRef.current === 0) {
        setDragOverlay(false);
      }
    };

    const onDrop = async (e: DragEvent) => {
      if (!isExternalFileDrag(e)) return;
      e.preventDefault();
      e.stopPropagation();
      dragCounterRef.current = 0;
      setDragOverlay(false);

      if (!serverId) {
        onNotify('Connect to a VPS server first to upload dropped files.');
        return;
      }
      if (!e.dataTransfer) return;

      const batch = await extractDroppedItems(e.dataTransfer);
      if (batch.files.length === 0 && batch.dirs.length === 0) return;

      const now = Date.now();
      const newTasks: UploadTask[] = batch.files.map((f, i) => ({
        id: `up-${now}-${i}`,
        relPath: f.relPath,
        remotePath: `${UPLOADS_DIR}/${f.relPath}`,
        file: f.file,
        size: f.file.size,
        loaded: 0,
        status: 'queued',
      }));

      setTasks((prev) => [...newTasks, ...prev].slice(0, 150));
      void runUploadBatch(batch.dirs, newTasks);
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [serverId, onNotify, runUploadBatch]);

  const handleDownload = (entry: FileEntry) => {
    if (!serverId) return;
    const a = document.createElement('a');
    a.href = api.downloadFileUrl(serverId, entry.path);
    a.download = entry.isDir ? `${entry.name}.zip` : entry.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    onNotify(`Downloading ${entry.isDir ? `${entry.name}.zip` : entry.name}...`);
  };

  const submitDialog = async () => {
    if (!dialog || !serverId) return;
    setDialogBusy(true);
    setDialogErr('');
    try {
      if (dialog.mode === 'delete') {
        await api.deleteFile(serverId, dialog.entry.path);
        onNotify(`Deleted ${dialog.entry.name}`);
      } else if (dialog.mode === 'rename') {
        const cleanName = sanitizeRelSegment(dialog.value.trim());
        if (!cleanName || cleanName.includes('/')) {
          setDialogErr('Enter a valid file or folder name without slashes.');
          setDialogBusy(false);
          return;
        }
        const newPath = `${UPLOADS_DIR}/${cleanName}`;
        await api.renameFile(serverId, dialog.entry.path, newPath);
        setPositions((prev) => {
          if (!prev[dialog.entry.path]) return prev;
          const next = { ...prev, [newPath]: prev[dialog.entry.path] };
          delete next[dialog.entry.path];
          localStorage.setItem(UPLOAD_POS_KEY, JSON.stringify(next));
          return next;
        });
        onNotify(`Renamed to ${cleanName}`);
      } else if (dialog.mode === 'move') {
        const rawDest = dialog.value.trim();
        if (!rawDest.startsWith('/')) {
          setDialogErr('Destination path must be an absolute POSIX path starting with /');
          setDialogBusy(false);
          return;
        }
        const trimmedDest = rawDest.endsWith('/') && rawDest.length > 1 ? rawDest.slice(0, -1) : rawDest;
        const targetPath =
          trimmedDest === dialog.entry.path
            ? trimmedDest
            : `${trimmedDest}/${dialog.entry.name}`;
        await api.renameFile(serverId, dialog.entry.path, targetPath);
        onNotify(`Moved ${dialog.entry.name} to ${targetPath}`);
      }
      setDialog(null);
      await refreshUploads();
    } catch (e) {
      setDialogErr((e as Error).message);
    } finally {
      setDialogBusy(false);
    }
  };

  const getDefaultPos = (idx: number) => {
    const col = Math.floor(idx / 5);
    const row = idx % 5;
    return { x: 132 + col * 108, y: 56 + row * 100 };
  };

  const totalBytes = tasks.reduce((acc, t) => acc + t.size, 0);
  const loadedBytes = tasks.reduce((acc, t) => acc + (t.status === 'done' ? t.size : t.loaded), 0);
  const overallPct = totalBytes > 0 ? Math.min(100, Math.round((loadedBytes / totalBytes) * 100)) : 100;
  const activeUploading = tasks.some((t) => t.status === 'uploading' || t.status === 'queued');

  return (
    <>
      {/* Uploaded Desktop Icons from /root/uploads/ */}
      {items.map((entry, idx) => {
        const pos = positions[entry.path] || getDefaultPos(idx);
        const { Icon, cls } = pickFileIcon(entry);
        return (
          <div
            key={entry.path}
            style={{ left: pos.x, top: pos.y }}
            title={`${entry.path} (${entry.isDir ? 'Folder' : formatSize(entry.size)})`}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setCtxMenu({
                entry,
                x: Math.min(e.clientX, window.innerWidth - 200),
                y: Math.min(e.clientY, window.innerHeight - 210),
              });
            }}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              iconDragRef.current = {
                path: entry.path,
                startX: e.clientX,
                startY: e.clientY,
                origX: pos.x,
                origY: pos.y,
                moved: false,
              };
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const drag = iconDragRef.current;
              if (!drag || drag.path !== entry.path) return;
              const dx = e.clientX - drag.startX;
              const dy = e.clientY - drag.startY;
              if (Math.abs(dx) >= 6 || Math.abs(dy) >= 6) drag.moved = true;
              if (drag.moved) {
                const nx = Math.max(8, Math.min(window.innerWidth - 96, drag.origX + dx));
                const ny = Math.max(44, Math.min(window.innerHeight - 150, drag.origY + dy));
                setPositions((prev) => ({ ...prev, [entry.path]: { x: nx, y: ny } }));
              }
            }}
            onPointerUp={(e) => {
              const drag = iconDragRef.current;
              if (!drag || drag.path !== entry.path) return;
              iconDragRef.current = null;
              if (drag.moved) {
                // Check if dropped onto another folder icon on the desktop to move inside it
                const dropTargetFolder = items.find((other) => {
                  if (!other.isDir || other.path === entry.path) return false;
                  const p = positions[other.path] || getDefaultPos(items.indexOf(other));
                  return (
                    e.clientX >= p.x &&
                    e.clientX <= p.x + 96 &&
                    e.clientY >= p.y &&
                    e.clientY <= p.y + 92
                  );
                });
                if (dropTargetFolder && serverId) {
                  const destPath = `${dropTargetFolder.path}/${entry.name}`;
                  void api
                    .renameFile(serverId, entry.path, destPath)
                    .then(() => {
                      onNotify(`Moved ${entry.name} into ${dropTargetFolder.name}/`);
                      void refreshUploads();
                    })
                    .catch((err) => onNotify(`Move failed: ${(err as Error).message}`));
                  setPositions((prev) => ({
                    ...prev,
                    [entry.path]: { x: drag.origX, y: drag.origY },
                  }));
                  return;
                }

                setPositions((prev) => {
                  const cur = prev[entry.path] || pos;
                  const snapped = {
                    x: Math.round(cur.x / 16) * 16,
                    y: Math.round(cur.y / 16) * 16,
                  };
                  const next = { ...prev, [entry.path]: snapped };
                  localStorage.setItem(UPLOAD_POS_KEY, JSON.stringify(next));
                  return next;
                });
              } else {
                onOpenEntry(entry);
              }
            }}
            className="fixed z-10 w-24 group flex flex-col items-center gap-1.5 p-2.5 rounded-xl hover:bg-[#367bf0]/20 border border-transparent hover:border-[#367bf0]/40 transition-colors cursor-grab active:cursor-grabbing select-none"
          >
            <div className="relative w-12 h-12 rounded-2xl bg-[#0b111e]/90 border border-slate-700/70 shadow-lg flex items-center justify-center group-hover:scale-105 group-hover:border-[#367bf0]/60 transition">
              <Icon className={`w-6 h-6 ${cls}`} />
              <span className="absolute -bottom-1 -right-1 px-1 py-0.2 rounded bg-slate-900 border border-slate-700 text-[9px] font-mono text-slate-300">
                VPS
              </span>
            </div>
            <span className="text-xs font-medium text-slate-100 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] text-center leading-tight line-clamp-2 break-all">
              {entry.name}
            </span>
          </div>
        );
      })}

      {/* Right-Click Context Menu for Uploaded Desktop Icons */}
      {ctxMenu && (
        <div
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-[9650] w-48 rounded-xl bg-[#0b111e]/95 backdrop-blur-xl border border-[#367bf0]/40 shadow-2xl py-1 text-xs"
        >
          <div className="px-3 py-1.5 text-[11px] font-semibold text-[#6ea8fe] border-b border-slate-800 truncate">
            {ctxMenu.entry.name}
          </div>
          <button
            onClick={() => {
              const target = ctxMenu.entry;
              setCtxMenu(null);
              onOpenEntry(target);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-200 hover:bg-[#367bf0]/20"
          >
            <ExternalLink className="w-3.5 h-3.5 text-sky-400" /> Open
          </button>
          <button
            onClick={() => {
              const target = ctxMenu.entry;
              setCtxMenu(null);
              handleDownload(target);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-200 hover:bg-[#367bf0]/20"
          >
            <Download className="w-3.5 h-3.5 text-emerald-400" />{' '}
            {ctxMenu.entry.isDir ? 'Download (.zip)' : 'Download'}
          </button>
          <button
            onClick={() => {
              const target = ctxMenu.entry;
              setCtxMenu(null);
              setDialogErr('');
              setDialog({ mode: 'rename', entry: target, value: target.name });
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-200 hover:bg-[#367bf0]/20"
          >
            <Pencil className="w-3.5 h-3.5 text-amber-400" /> Rename
          </button>
          <button
            onClick={() => {
              const target = ctxMenu.entry;
              setCtxMenu(null);
              setDialogErr('');
              setDialog({ mode: 'move', entry: target, value: '/srv/app' });
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-200 hover:bg-[#367bf0]/20"
          >
            <FolderInput className="w-3.5 h-3.5 text-violet-400" /> Move to...
          </button>
          <div className="my-1 border-t border-slate-800" />
          <button
            onClick={() => {
              const target = ctxMenu.entry;
              setCtxMenu(null);
              setDialogErr('');
              setDialog({ mode: 'delete', entry: target });
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-rose-300 hover:bg-rose-500/20"
          >
            <Trash2 className="w-3.5 h-3.5 text-rose-400" /> Delete
          </button>
        </div>
      )}

      {/* Rename / Move / Delete Modal */}
      {dialog && (
        <div
          onClick={() => !dialogBusy && setDialog(null)}
          className="fixed inset-0 z-[9700] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-[#0b111e] border border-[#367bf0]/50 shadow-2xl overflow-hidden text-xs"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 bg-[#070b14]">
              <span className="font-semibold text-slate-100 text-sm">
                {dialog.mode === 'rename'
                  ? `Rename ${dialog.entry.name}`
                  : dialog.mode === 'move'
                  ? `Move ${dialog.entry.name}`
                  : `Delete ${dialog.entry.name}`}
              </span>
              <button onClick={() => setDialog(null)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              {dialog.mode === 'delete' ? (
                <p className="text-slate-300 leading-relaxed">
                  Are you sure you want to permanently delete{' '}
                  <span className="font-mono text-rose-300">{dialog.entry.path}</span>
                  {dialog.entry.isDir ? ' and all of its contents' : ''} from the VPS?
                </p>
              ) : (
                <div className="space-y-1.5">
                  <label className="block text-slate-400">
                    {dialog.mode === 'rename' ? 'New name:' : 'Destination directory on VPS:'}
                  </label>
                  <input
                    autoFocus
                    value={dialog.value}
                    onChange={(e) => setDialog({ ...dialog, value: e.target.value })}
                    onKeyDown={(e) => e.key === 'Enter' && void submitDialog()}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 font-mono text-slate-100 focus:outline-none focus:border-[#367bf0]"
                  />
                  {dialog.mode === 'move' && (
                    <div className="text-[11px] text-slate-500 font-mono">
                      Target: {dialog.value.replace(/\/$/, '')}/{dialog.entry.name}
                    </div>
                  )}
                </div>
              )}

              {dialogErr && (
                <div className="p-2 rounded bg-rose-500/15 border border-rose-500/30 text-rose-300">
                  {dialogErr}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 px-4 py-3 border-t border-slate-800 bg-slate-900/60">
              <button
                disabled={dialogBusy}
                onClick={() => setDialog(null)}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
              >
                Cancel
              </button>
              <button
                disabled={dialogBusy}
                onClick={() => void submitDialog()}
                className={`px-3.5 py-1.5 rounded-lg font-semibold text-white ${
                  dialog.mode === 'delete'
                    ? 'bg-rose-600 hover:bg-rose-500'
                    : 'bg-[#367bf0] hover:bg-[#367bf0]/90'
                }`}
              >
                {dialogBusy
                  ? 'Working...'
                  : dialog.mode === 'delete'
                  ? 'Delete'
                  : dialog.mode === 'rename'
                  ? 'Rename'
                  : 'Move'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full-Screen Drag-and-Drop Overlay */}
      {dragOverlay && (
        <div className="fixed inset-0 z-[9700] bg-[#070b14]/80 backdrop-blur-md border-4 border-dashed border-[#367bf0] flex flex-col items-center justify-center pointer-events-none p-6 text-center">
          <div className="w-20 h-20 rounded-3xl bg-[#367bf0]/20 border border-[#367bf0]/50 flex items-center justify-center mb-4">
            <UploadCloud className="w-10 h-10 text-[#6ea8fe] animate-bounce" />
          </div>
          <div className="text-lg font-bold text-slate-100">
            Drop Files or Folders to Upload to VPS
          </div>
          <div className="text-xs font-mono text-[#6ea8fe] mt-1">
            Destination: {UPLOADS_DIR}/ (folder hierarchy preserved)
          </div>
        </div>
      )}

      {/* Real-Time Upload Progress HUD */}
      {hudVisible && tasks.length > 0 && (
        <div className="fixed bottom-14 right-4 z-[9750] w-96 max-w-[94vw] rounded-2xl bg-[#0b111e]/95 backdrop-blur-xl border border-[#367bf0]/40 shadow-2xl overflow-hidden text-xs">
          <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-slate-800 bg-[#070b14]">
            <div className="flex items-center gap-2">
              <UploadCloud className={`w-4 h-4 text-[#6ea8fe] ${activeUploading ? 'animate-pulse' : ''}`} />
              <span className="font-semibold text-slate-100">
                {activeUploading ? `Uploading (${overallPct}%)` : 'Uploads Complete'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {activeUploading && speedBps > 0 && (
                <span className="font-mono text-[11px] text-emerald-300">{formatSize(speedBps)}/s</span>
              )}
              <button
                onClick={() => setHudVisible(false)}
                className="text-slate-400 hover:text-white"
                title="Hide upload panel"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Overall Progress Bar */}
          <div className="px-3.5 py-2 bg-slate-900/70 border-b border-slate-800/80">
            <div className="flex justify-between font-mono text-[11px] text-slate-300 mb-1">
              <span>
                {tasks.filter((t) => t.status === 'done').length} / {tasks.length} files
              </span>
              <span>
                {formatSize(loadedBytes)} / {formatSize(totalBytes)}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-[#367bf0] transition-all duration-150"
                style={{ width: `${overallPct}%` }}
              />
            </div>
          </div>

          {/* Per-File Progress List */}
          <div className="max-h-52 overflow-y-auto divide-y divide-slate-800/60">
            {tasks.map((t) => {
              const pct = t.size > 0 ? Math.min(100, Math.round((t.loaded / t.size) * 100)) : t.status === 'done' ? 100 : 0;
              return (
                <div key={t.id} className="px-3.5 py-2 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-slate-200 truncate" title={t.remotePath}>
                      {t.relPath}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {t.status === 'done' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
                      {t.status === 'error' && (
                        <>
                          <AlertCircle className="w-3.5 h-3.5 text-rose-400" />
                          <button
                            onClick={() => retryTask(t)}
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 text-[10px]"
                          >
                            <RotateCw className="w-2.5 h-2.5" /> Retry
                          </button>
                        </>
                      )}
                      {(t.status === 'uploading' || t.status === 'queued') && (
                        <span className="font-mono text-[10px] text-sky-300">{pct}%</span>
                      )}
                    </div>
                  </div>
                  {t.status === 'uploading' && (
                    <div className="h-1 rounded-full bg-slate-800 overflow-hidden">
                      <div className="h-full bg-sky-400 transition-all duration-100" style={{ width: `${pct}%` }} />
                    </div>
                  )}
                  {t.error && <div className="text-[10px] text-rose-300 truncate">{t.error}</div>}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
