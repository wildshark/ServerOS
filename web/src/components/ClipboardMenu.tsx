import { Clipboard, Copy, Scissors, CheckSquare } from 'lucide-react';

let memoryClipboard = '';

if (typeof document !== 'undefined') {
  document.addEventListener('copy', () => {
    const sel = window.getSelection()?.toString();
    if (sel) memoryClipboard = sel;
  });
  document.addEventListener('cut', () => {
    const sel = window.getSelection()?.toString();
    if (sel) memoryClipboard = sel;
  });
}

export async function writeClipboardText(text: string): Promise<boolean> {
  if (!text) return false;
  memoryClipboard = text;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    }
    return true;
  } catch {
    return true;
  }
}

export async function readClipboardText(): Promise<string> {
  try {
    if (navigator.clipboard?.readText) {
      const txt = await navigator.clipboard.readText();
      if (txt) {
        memoryClipboard = txt;
        return txt;
      }
    }
  } catch {
    // fallback to internal buffer
  }
  return memoryClipboard;
}

export interface ClipboardMenuState {
  x: number;
  y: number;
  selectedText: string;
  targetEl: HTMLInputElement | HTMLTextAreaElement | null;
  isEditable: boolean;
}

function setNativeInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) {
    setter.call(el, value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

export function ClipboardContextMenu({
  state,
  onNotify,
  onClose,
}: {
  state: ClipboardMenuState;
  onNotify: (msg: string) => void;
  onClose: () => void;
}) {
  const getSelectionFromTarget = () => {
    if (state.targetEl) {
      const start = state.targetEl.selectionStart ?? 0;
      const end = state.targetEl.selectionEnd ?? 0;
      return state.targetEl.value.slice(start, end);
    }
    return state.selectedText;
  };

  const handleCopy = async () => {
    const text = getSelectionFromTarget();
    if (text) {
      await writeClipboardText(text);
      onNotify('Copied to clipboard');
    }
    onClose();
  };

  const handleCut = async () => {
    const el = state.targetEl;
    if (!el || !state.isEditable) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    const selected = el.value.slice(start, end);
    if (!selected) {
      onClose();
      return;
    }
    await writeClipboardText(selected);
    const nextVal = el.value.slice(0, start) + el.value.slice(end);
    setNativeInputValue(el, nextVal);
    el.focus();
    el.setSelectionRange(start, start);
    onNotify('Cut to clipboard');
    onClose();
  };

  const handlePaste = async () => {
    const el = state.targetEl;
    if (!el || !state.isEditable) return;
    const clip = await readClipboardText();
    if (!clip) {
      onClose();
      return;
    }
    // For xterm.js helper textarea, dispatch a synthetic paste event so xterm forwards it to the PTY
    if (el.classList.contains('xterm-helper-textarea')) {
      el.focus();
      try {
        const dt = new DataTransfer();
        dt.setData('text/plain', clip);
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      } catch {
        setNativeInputValue(el, clip);
      }
      onNotify('Pasted into terminal');
      onClose();
      return;
    }
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    const nextVal = el.value.slice(0, start) + clip + el.value.slice(end);
    setNativeInputValue(el, nextVal);
    const cursor = start + clip.length;
    el.focus();
    el.setSelectionRange(cursor, cursor);
    onNotify('Pasted from clipboard');
    onClose();
  };

  const handleSelectAll = () => {
    if (state.targetEl) {
      state.targetEl.focus();
      state.targetEl.select();
    } else {
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(document.body);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }
    onClose();
  };

  const hasSelection = Boolean(getSelectionFromTarget());

  return (
    <div
      style={{ left: state.x, top: state.y }}
      onClick={(e) => e.stopPropagation()}
      className="fixed z-[9650] w-48 rounded-xl bg-[#0b111e]/95 backdrop-blur-xl border border-[#367bf0]/40 shadow-2xl p-1.5 text-xs space-y-0.5"
    >
      <button
        disabled={!hasSelection}
        onClick={() => void handleCopy()}
        className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-[#367bf0]/20 text-left text-slate-100 disabled:opacity-40 disabled:pointer-events-none"
      >
        <span className="flex items-center gap-2">
          <Copy className="w-3.5 h-3.5 text-sky-400" /> Copy
        </span>
        <span className="text-[10px] font-mono text-slate-500">Ctrl+C</span>
      </button>

      {state.isEditable && (
        <>
          <button
            disabled={!hasSelection}
            onClick={() => void handleCut()}
            className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-[#367bf0]/20 text-left text-slate-100 disabled:opacity-40 disabled:pointer-events-none"
          >
            <span className="flex items-center gap-2">
              <Scissors className="w-3.5 h-3.5 text-amber-400" /> Cut
            </span>
            <span className="text-[10px] font-mono text-slate-500">Ctrl+X</span>
          </button>

          <button
            onClick={() => void handlePaste()}
            className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-[#367bf0]/20 text-left text-slate-100"
          >
            <span className="flex items-center gap-2">
              <Clipboard className="w-3.5 h-3.5 text-emerald-400" /> Paste
            </span>
            <span className="text-[10px] font-mono text-slate-500">Ctrl+V</span>
          </button>
        </>
      )}

      <button
        onClick={handleSelectAll}
        className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-[#367bf0]/20 text-left text-slate-100 border-t border-slate-800/80 mt-1 pt-1.5"
      >
        <span className="flex items-center gap-2">
          <CheckSquare className="w-3.5 h-3.5 text-violet-400" /> Select All
        </span>
        <span className="text-[10px] font-mono text-slate-500">Ctrl+A</span>
      </button>
    </div>
  );
}
