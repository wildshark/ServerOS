import { createContext, useContext, useState, type ReactNode } from 'react';
import { Loader2, ShieldAlert, X } from 'lucide-react';
import type { DBConnectionProfile, DBSchemaSnapshot } from '../../types';

/** Zuno-wide notification bus (rendered as a top-right pop-up and logged in Notification Center). */
export function notify(message: string, level: 'success' | 'error' | 'warning' | 'info' = 'info') {
  window.dispatchEvent(
    new CustomEvent('zuno:notify', {
      detail: { title: 'Zuno DB Manager', message, level, category: 'database' },
    })
  );
}

export function formatBytes(n: number): string {
  if (!n || n < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function cellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export const IDENT_RE = /^[a-zA-Z_][a-zA-Z0-9_$]{0,127}$/;

/** Shared context for every DB Manager panel. */
export interface DBCtx {
  profile: DBConnectionProfile;
  db: string;
  schema: DBSchemaSnapshot | null;
  refreshSchema: () => Promise<void>;
  selectedTable: string | null;
  setSelectedTable: (t: string | null) => void;
  openInQueryStudio: (sql: string) => void;
  requestMFA: () => Promise<string | null>;
  canWrite: boolean;
  isAdmin: boolean;
}

export const DBContext = createContext<DBCtx | null>(null);

export function useDB(): DBCtx {
  const ctx = useContext(DBContext);
  if (!ctx) throw new Error('useDB must be used inside DBContext');
  return ctx;
}

/* ---------- Small themed UI primitives (CSS-variable driven for dark/light) ---------- */

export function Btn({
  children,
  onClick,
  variant = 'default',
  disabled,
  title,
  type = 'button',
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: 'default' | 'primary' | 'danger' | 'ghost';
  disabled?: boolean;
  title?: string;
  type?: 'button' | 'submit';
}) {
  const styles: Record<string, string> = {
    default: 'bg-[var(--db-panel2)] border-[var(--db-border)] text-[var(--db-text)] hover:border-[var(--db-accent)]',
    primary: 'bg-[var(--db-accent)] border-[var(--db-accent)] text-white hover:brightness-110',
    danger: 'bg-rose-600/15 border-rose-500/40 text-rose-500 hover:bg-rose-600/25',
    ghost: 'bg-transparent border-transparent text-[var(--db-muted)] hover:text-[var(--db-text)] hover:bg-[var(--db-panel2)]',
  };
  return (
    <button
      type={type}
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-[11px] font-medium transition disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--db-accent)] ${styles[variant]}`}
    >
      {children}
    </button>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-[11px] text-[var(--db-muted)]">
      <span>{label}</span>
      {children}
    </label>
  );
}

export const inputCls =
  'w-full bg-[var(--db-input)] border border-[var(--db-border)] rounded px-2 py-1 text-[12px] text-[var(--db-text)] focus:outline-none focus:border-[var(--db-accent)]';

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 text-[11px] text-[var(--db-muted)] p-3" role="status">
      <Loader2 className="w-4 h-4 animate-spin" /> {label || 'Loading…'}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="p-6 text-center text-[12px] text-[var(--db-muted)]">{children}</div>;
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-[9700] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div
        className={`w-full ${wide ? 'max-w-3xl' : 'max-w-lg'} max-h-[88vh] overflow-auto rounded-lg border border-[var(--db-border)] bg-[var(--db-panel)] text-[var(--db-text)] shadow-2xl`}
      >
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[var(--db-border)]">
          <h3 className="text-[13px] font-semibold">{title}</h3>
          <button onClick={onClose} aria-label="Close dialog" className="p-1 rounded hover:bg-[var(--db-panel2)]">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

/** MFA verification prompt used before destructive operations on protected connections. */
export function MFAPrompt({ onSubmit, onCancel }: { onSubmit: (code: string) => void; onCancel: () => void }) {
  const [code, setCode] = useState('');
  return (
    <Modal title="Multi-Factor Verification Required" onClose={onCancel}>
      <div className="flex gap-3 items-start mb-3">
        <ShieldAlert className="w-6 h-6 text-amber-500 shrink-0" />
        <p className="text-[12px] text-[var(--db-muted)]">
          This connection is MFA-protected. Enter your 6-digit verification code to authorize this destructive / administrative operation.
        </p>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (code.trim()) onSubmit(code.trim());
        }}
      >
        <input
          autoFocus
          inputMode="numeric"
          maxLength={8}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          className={`${inputCls} text-center tracking-[0.5em] text-lg font-mono`}
          placeholder="••••••"
          aria-label="MFA code"
        />
        <div className="flex justify-end gap-2 mt-4">
          <Btn onClick={onCancel}>Cancel</Btn>
          <Btn type="submit" variant="primary" disabled={!code.trim()}>
            Verify &amp; Continue
          </Btn>
        </div>
      </form>
    </Modal>
  );
}

/** Spreadsheet-like result table (read-only). */
export function ResultTable({ columns, rows, maxHeight = 'max-h-full' }: { columns: string[]; rows: Record<string, unknown>[]; maxHeight?: string }) {
  if (!columns.length) return <Empty>No columns returned.</Empty>;
  return (
    <div className={`overflow-auto ${maxHeight}`}>
      <table className="min-w-full text-[11px] font-mono border-collapse">
        <thead className="sticky top-0 bg-[var(--db-panel2)] z-10">
          <tr>
            <th className="px-2 py-1 text-left text-[var(--db-muted)] border-b border-r border-[var(--db-border)] w-10">#</th>
            {columns.map((c) => (
              <th key={c} className="px-2 py-1 text-left font-semibold border-b border-r border-[var(--db-border)] whitespace-nowrap">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="hover:bg-[var(--db-hover)]">
              <td className="px-2 py-0.5 text-[var(--db-muted)] border-b border-r border-[var(--db-border)]">{i + 1}</td>
              {columns.map((c) => (
                <td key={c} className="px-2 py-0.5 border-b border-r border-[var(--db-border)] whitespace-nowrap max-w-[320px] truncate" title={cellText(r[c])}>
                  {r[c] === null ? <span className="text-[var(--db-muted)] italic">NULL</span> : cellText(r[c])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function downloadBlob(content: BlobPart, fileName: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
