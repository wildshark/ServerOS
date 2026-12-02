import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileText,
  FolderOpen,
  Plus,
  Save,
  Search,
  Trash2,
  Upload,
  WrapText,
  X,
} from 'lucide-react';
import { api } from '../api';

interface NoteItem {
  id: string;
  title: string;
  content: string;
  remotePath?: string;
  updatedAt: string;
}

const STORAGE_KEY = 'zuno_notepad_notes_v1';

function loadNotes(): NoteItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as NoteItem[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return [
    {
      id: 'note-welcome',
      title: 'Untitled.txt',
      content: 'Welcome to Zuno Notepad.\n\n- Notes are saved automatically in your browser.\n- Connect to an SSH server to open or save remote files over SFTP.\n',
      updatedAt: new Date().toISOString(),
    },
  ];
}

export function NotepadApp({ serverId }: { serverId: string | null }) {
  const [notes, setNotes] = useState<NoteItem[]>(loadNotes);
  const [activeId, setActiveId] = useState<string>(() => loadNotes()[0]?.id || '');
  const [wordWrap, setWordWrap] = useState(true);
  const [fontSize, setFontSize] = useState<12 | 14 | 16>(14);
  const [showFind, setShowFind] = useState(false);
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [sftpPathInput, setSftpPathInput] = useState('');
  const [showSftpPrompt, setShowSftpPrompt] = useState<'open' | 'save' | null>(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [cursorPos, setCursorPos] = useState({ line: 1, col: 1 });

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(notes));
    } catch {
      // ignore storage quota errors
    }
  }, [notes]);

  const activeNote = useMemo(
    () => notes.find((n) => n.id === activeId) || notes[0] || null,
    [notes, activeId]
  );

  const updateActive = (patch: Partial<NoteItem>) => {
    if (!activeNote) return;
    setNotes((prev) =>
      prev.map((n) =>
        n.id === activeNote.id ? { ...n, ...patch, updatedAt: new Date().toISOString() } : n
      )
    );
  };

  const createNote = () => {
    const id = `note-${Date.now()}`;
    const nextNum = notes.length + 1;
    const item: NoteItem = {
      id,
      title: `Note ${nextNum}.txt`,
      content: '',
      updatedAt: new Date().toISOString(),
    };
    setNotes((prev) => [...prev, item]);
    setActiveId(id);
    setStatusMsg('Created new note');
  };

  const deleteNote = (id: string) => {
    setNotes((prev) => {
      const next = prev.filter((n) => n.id !== id);
      if (next.length === 0) {
        const fallback: NoteItem = {
          id: `note-${Date.now()}`,
          title: 'Untitled.txt',
          content: '',
          updatedAt: new Date().toISOString(),
        };
        setActiveId(fallback.id);
        return [fallback];
      }
      if (activeId === id) {
        setActiveId(next[0].id);
      }
      return next;
    });
  };

  const updateCursor = (el: HTMLTextAreaElement) => {
    const pos = el.selectionStart || 0;
    const before = el.value.slice(0, pos);
    const lines = before.split('\n');
    setCursorPos({ line: lines.length, col: (lines[lines.length - 1]?.length || 0) + 1 });
  };

  const handleOpenRemote = async () => {
    if (!serverId) return;
    const p = sftpPathInput.trim();
    if (!p) return;
    try {
      const res = await api.readFile(serverId, p);
      const name = p.split('/').pop() || 'remote.txt';
      const id = `note-${Date.now()}`;
      setNotes((prev) => [
        ...prev,
        { id, title: name, content: res.content, remotePath: p, updatedAt: new Date().toISOString() },
      ]);
      setActiveId(id);
      setShowSftpPrompt(null);
      setStatusMsg(`Opened ${p}`);
    } catch (e) {
      setStatusMsg((e as Error).message);
    }
  };

  const handleSaveRemote = async () => {
    if (!serverId || !activeNote) return;
    const p = (sftpPathInput || activeNote.remotePath || '').trim();
    if (!p) return;
    try {
      await api.writeFile(serverId, p, activeNote.content);
      updateActive({ remotePath: p, title: p.split('/').pop() || activeNote.title });
      setShowSftpPrompt(null);
      setStatusMsg(`Saved to ${p}`);
    } catch (e) {
      setStatusMsg((e as Error).message);
    }
  };

  const handleDownload = () => {
    if (!activeNote) return;
    const blob = new Blob([activeNote.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeNote.title || 'note.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleUploadLocal = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const id = `note-${Date.now()}`;
        setNotes((prev) => [
          ...prev,
          { id, title: file.name, content: reader.result as string, updatedAt: new Date().toISOString() },
        ]);
        setActiveId(id);
        setStatusMsg(`Loaded ${file.name}`);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const replaceAll = () => {
    if (!activeNote || !findText) return;
    const count = activeNote.content.split(findText).length - 1;
    if (count === 0) {
      setStatusMsg('No matches found');
      return;
    }
    updateActive({ content: activeNote.content.split(findText).join(replaceText) });
    setStatusMsg(`Replaced ${count} occurrence(s)`);
  };

  const wordCount = useMemo(() => {
    if (!activeNote?.content.trim()) return 0;
    return activeNote.content.trim().split(/\s+/).length;
  }, [activeNote?.content]);

  return (
    <div className="flex flex-col h-full bg-slate-950 text-slate-200 text-xs">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 py-1.5 border-b border-slate-800 bg-slate-900/90">
        <div className="flex items-center gap-1">
          <button
            onClick={createNote}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#367bf0] hover:bg-[#367bf0]/90 text-white font-medium"
            title="New Note"
          >
            <Plus className="w-3.5 h-3.5" /> New
          </button>
          <button
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
            title="Open local file"
          >
            <Upload className="w-3.5 h-3.5" /> Import
          </button>
          <input ref={fileInputRef} type="file" accept=".txt,.md,.json,.yaml,.yml,.conf,.log,.sh,.ts,.js,.go,.py" className="hidden" onChange={handleUploadLocal} />
          <button
            onClick={handleDownload}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
            title="Download note"
          >
            <Download className="w-3.5 h-3.5" /> Export
          </button>
          {serverId && (
            <>
              <button
                onClick={() => {
                  setSftpPathInput(activeNote?.remotePath || '/srv/app/README.md');
                  setShowSftpPrompt('open');
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-amber-300"
                title="Open remote file via SFTP"
              >
                <FolderOpen className="w-3.5 h-3.5" /> SFTP Open
              </button>
              <button
                onClick={() => {
                  if (activeNote?.remotePath) {
                    setSftpPathInput(activeNote.remotePath);
                    void handleSaveRemote();
                  } else {
                    setSftpPathInput('/tmp/note.txt');
                    setShowSftpPrompt('save');
                  }
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300"
                title="Save to remote server via SFTP"
              >
                <Save className="w-3.5 h-3.5" /> SFTP Save
              </button>
            </>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={() => setShowFind((v) => !v)}
            className={`p-1.5 rounded ${showFind ? 'bg-[#367bf0]/25 text-[#6ea8fe]' : 'bg-slate-800 hover:bg-slate-700 text-slate-300'}`}
            title="Find & Replace"
          >
            <Search className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setWordWrap((v) => !v)}
            className={`p-1.5 rounded ${wordWrap ? 'bg-[#367bf0]/25 text-[#6ea8fe]' : 'bg-slate-800 hover:bg-slate-700 text-slate-300'}`}
            title="Toggle Word Wrap"
          >
            <WrapText className="w-3.5 h-3.5" />
          </button>
          <select
            aria-label="Font size"
            value={fontSize}
            onChange={(e) => setFontSize(Number(e.target.value) as 12 | 14 | 16)}
            className="bg-slate-950 border border-slate-800 rounded px-1.5 py-1 text-slate-300 focus:outline-none"
          >
            <option value={12}>12px</option>
            <option value={14}>14px</option>
            <option value={16}>16px</option>
          </select>
        </div>
      </div>

      {/* SFTP Path Prompt */}
      {showSftpPrompt && (
        <div className="flex items-center gap-2 px-3 py-1.5 bg-slate-900 border-b border-slate-800">
          <span className="text-amber-300 font-medium">
            {showSftpPrompt === 'open' ? 'Open SFTP Path:' : 'Save SFTP Path:'}
          </span>
          <input
            autoFocus
            value={sftpPathInput}
            onChange={(e) => setSftpPathInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void (showSftpPrompt === 'open' ? handleOpenRemote() : handleSaveRemote());
              if (e.key === 'Escape') setShowSftpPrompt(null);
            }}
            className="flex-1 bg-slate-950 border border-slate-700 rounded px-2 py-1 font-mono text-slate-100 focus:outline-none focus:border-[#367bf0]"
          />
          <button
            onClick={() => void (showSftpPrompt === 'open' ? handleOpenRemote() : handleSaveRemote())}
            className="px-2.5 py-1 rounded bg-[#367bf0] text-white font-medium"
          >
            {showSftpPrompt === 'open' ? 'Open' : 'Save'}
          </button>
          <button onClick={() => setShowSftpPrompt(null)} className="text-slate-400 hover:text-white">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Find & Replace Bar */}
      {showFind && (
        <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 bg-slate-900 border-b border-slate-800">
          <input
            value={findText}
            onChange={(e) => setFindText(e.target.value)}
            placeholder="Find..."
            className="w-40 bg-slate-950 border border-slate-700 rounded px-2 py-1 text-slate-100 focus:outline-none focus:border-[#367bf0]"
          />
          <input
            value={replaceText}
            onChange={(e) => setReplaceText(e.target.value)}
            placeholder="Replace with..."
            className="w-40 bg-slate-950 border border-slate-700 rounded px-2 py-1 text-slate-100 focus:outline-none focus:border-[#367bf0]"
          />
          <button
            onClick={replaceAll}
            className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
          >
            Replace All
          </button>
          <button onClick={() => setShowFind(false)} className="ml-auto text-slate-400 hover:text-white">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Note Tabs */}
      <div className="flex items-center gap-1 px-2 py-1 border-b border-slate-800/80 bg-slate-900/50 overflow-x-auto">
        {notes.map((note) => {
          const isAct = activeNote?.id === note.id;
          return (
            <div
              key={note.id}
              onClick={() => setActiveId(note.id)}
              className={`group flex items-center gap-1.5 px-2.5 py-1 rounded-md cursor-pointer shrink-0 transition ${
                isAct
                  ? 'bg-slate-800 text-slate-100 border border-[#367bf0]/40'
                  : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'
              }`}
            >
              <FileText className="w-3 h-3 text-sky-400" />
              {isAct ? (
                <input
                  value={note.title}
                  onChange={(e) => updateActive({ title: e.target.value })}
                  onClick={(e) => e.stopPropagation()}
                  className="bg-transparent w-28 text-slate-100 focus:outline-none focus:border-b focus:border-[#367bf0]"
                />
              ) : (
                <span className="truncate max-w-[110px]">{note.title}</span>
              )}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  deleteNote(note.id);
                }}
                className="opacity-60 hover:opacity-100 hover:text-rose-400"
                title="Close note"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          );
        })}
      </div>

      {/* Editor Textarea */}
      {activeNote && (
        <textarea
          ref={textareaRef}
          value={activeNote.content}
          onChange={(e) => {
            updateActive({ content: e.target.value });
            updateCursor(e.currentTarget);
          }}
          onClick={(e) => updateCursor(e.currentTarget)}
          onKeyUp={(e) => updateCursor(e.currentTarget)}
          wrap={wordWrap ? 'soft' : 'off'}
          style={{ fontSize }}
          placeholder="Start typing..."
          className="flex-1 w-full p-3 bg-slate-950 text-slate-100 font-mono leading-relaxed resize-none focus:outline-none"
        />
      )}

      {/* Status Bar */}
      <div className="flex items-center justify-between px-3 py-1 border-t border-slate-800 bg-slate-900/90 text-[11px] text-slate-400 font-mono">
        <div className="flex items-center gap-3 min-w-0">
          <span>Ln {cursorPos.line}, Col {cursorPos.col}</span>
          <span>{wordCount} words</span>
          <span>{activeNote?.content.length || 0} chars</span>
          {activeNote?.remotePath && <span className="text-amber-300 truncate">{activeNote.remotePath}</span>}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {statusMsg && <span className="text-emerald-300">{statusMsg}</span>}
          <span>Auto-saved locally</span>
        </div>
      </div>
    </div>
  );
}
