import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ClipboardCopy,
  ClipboardPaste,
  Download,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../../api';
import type { DBTableDataResult } from '../../types';
import { Btn, Empty, Modal, Spinner, cellText, errMsg, inputCls, notify, useDB } from './shared';

const PAGE_SIZES = [25, 50, 100, 250];
const EXPORT_FORMATS = ['csv', 'xlsx', 'json', 'xml', 'sql', 'pdf'];
const IMPORT_FORMATS = ['csv', 'xlsx', 'json', 'xml', 'sql'];

export function DataGridPanel() {
  const { profile, db, selectedTable, canWrite, refreshSchema } = useDB();
  const [data, setData] = useState<DBTableDataResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [filterCol, setFilterCol] = useState('');
  const [filterVal, setFilterVal] = useState('');
  const [sortBy, setSortBy] = useState('');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('ASC');
  const [limit, setLimit] = useState(50);
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<{ row: number; col: string; value: string } | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [newRow, setNewRow] = useState<Record<string, string>>({});
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [importFmt, setImportFmt] = useState('csv');
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (!selectedTable) return;
    setLoading(true);
    try {
      const res = await api.dbRows(profile.id, {
        db,
        table: selectedTable,
        search,
        filterCol,
        filterVal,
        sortBy,
        sortDir,
        limit,
        offset,
      });
      setData(res);
      setSelected(new Set());
    } catch (e) {
      notify(`Load rows failed: ${errMsg(e)}`, 'error');
    } finally {
      setLoading(false);
    }
  }, [profile.id, db, selectedTable, search, filterCol, filterVal, sortBy, sortDir, limit, offset]);

  useEffect(() => {
    setOffset(0);
    setSortBy('');
    setFilterCol('');
    setFilterVal('');
    setSearch('');
  }, [selectedTable, db, profile.id]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 200);
    return () => clearTimeout(t);
  }, [load]);

  const pk = data?.primaryKey || 'id';
  const columns = useMemo(() => data?.columns.map((c) => c.name) || [], [data]);

  if (!selectedTable) return <Empty>Select a table in the Explorer to open the Data Grid.</Empty>;

  const toggleSort = (col: string) => {
    if (sortBy === col) setSortDir((d) => (d === 'ASC' ? 'DESC' : 'ASC'));
    else {
      setSortBy(col);
      setSortDir('ASC');
    }
  };

  const commitEdit = async () => {
    if (!editing || !data) return;
    const row = data.rows[editing.row];
    if (cellText(row[editing.col]) === editing.value) {
      setEditing(null);
      return;
    }
    try {
      await api.dbRowAction(profile.id, {
        action: 'update',
        db,
        table: selectedTable,
        pkCol: pk,
        pkVal: row[pk],
        values: { [editing.col]: editing.value === '' ? null : editing.value },
      });
      notify(`Updated ${selectedTable}.${editing.col}`, 'success');
      setEditing(null);
      void load();
    } catch (e) {
      notify(`Update failed: ${errMsg(e)}`, 'error');
    }
  };

  const deleteSelected = async () => {
    if (!selected.size) return;
    if (!window.confirm(`Delete ${selected.size} record(s) from ${selectedTable}? This cannot be undone.`)) return;
    try {
      const pkVals = data!.rows.filter((r) => selected.has(cellText(r[pk]))).map((r) => r[pk]);
      const res = await api.dbRowAction(profile.id, { action: 'delete', db, table: selectedTable, pkCol: pk, pkVals });
      notify(`Deleted ${res.deleted ?? 0} record(s)`, 'success');
      void load();
      void refreshSchema();
    } catch (e) {
      notify(`Delete failed: ${errMsg(e)}`, 'error');
    }
  };

  const insertRow = async () => {
    const clean: Record<string, unknown> = {};
    Object.entries(newRow).forEach(([k, v]) => {
      if (v !== '') clean[k] = v;
    });
    try {
      await api.dbRowAction(profile.id, { action: 'insert', db, table: selectedTable, rows: [clean] });
      notify('Record inserted', 'success');
      setAddOpen(false);
      setNewRow({});
      void load();
      void refreshSchema();
    } catch (e) {
      notify(`Insert failed: ${errMsg(e)}`, 'error');
    }
  };

  const copyRows = async () => {
    if (!data) return;
    const rows = selected.size ? data.rows.filter((r) => selected.has(cellText(r[pk]))) : data.rows;
    const tsv = [columns.join('\t'), ...rows.map((r) => columns.map((c) => cellText(r[c]).replace(/\t|\n/g, ' ')).join('\t'))].join('\n');
    try {
      await navigator.clipboard.writeText(tsv);
      notify(`Copied ${rows.length} row(s) as TSV`, 'success');
    } catch {
      notify('Clipboard access denied by browser', 'error');
    }
  };

  const pasteRows = async () => {
    const lines = pasteText.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) {
      notify('Paste a header row plus at least one data row (TSV or CSV)', 'error');
      return;
    }
    const sep = lines[0].includes('\t') ? '\t' : ',';
    const headers = lines[0].split(sep).map((h) => h.trim());
    const rows = lines.slice(1).map((l) => {
      const vals = l.split(sep);
      const rec: Record<string, unknown> = {};
      headers.forEach((h, i) => {
        const autoInc = data?.columns.find((c) => c.name === h)?.autoIncrement;
        if (h && !(autoInc && !vals[i])) rec[h] = vals[i] ?? '';
      });
      return rec;
    });
    try {
      const res = await api.dbRowAction(profile.id, { action: 'insert', db, table: selectedTable, rows });
      notify(`Pasted ${res.inserted ?? 0} row(s)`, 'success');
      setPasteOpen(false);
      setPasteText('');
      void load();
      void refreshSchema();
    } catch (e) {
      notify(`Paste failed: ${errMsg(e)}`, 'error');
    }
  };

  const onImportFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const res = await api.dbImport(profile.id, db, selectedTable, importFmt, file);
      notify(`Imported ${res.imported} record(s)/statement(s) from ${file.name}`, 'success');
      void load();
      void refreshSchema();
    } catch (e) {
      notify(`Import failed: ${errMsg(e)}`, 'error');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const total = data?.totalCount || 0;
  const page = Math.floor(offset / limit) + 1;
  const pages = Math.max(1, Math.ceil(total / limit));
  const allChecked = !!data && data.rows.length > 0 && data.rows.every((r) => selected.has(cellText(r[pk])));

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-1.5 p-2 border-b border-[var(--db-border)] bg-[var(--db-panel)]">
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2 top-1.5 text-[var(--db-muted)]" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setOffset(0);
            }}
            placeholder="Search all columns…"
            aria-label="Search records"
            className={`${inputCls} pl-7 w-48`}
          />
        </div>
        <select value={filterCol} onChange={(e) => setFilterCol(e.target.value)} className={`${inputCls} w-32`} aria-label="Filter column">
          <option value="">Filter column…</option>
          {columns.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <input
          value={filterVal}
          onChange={(e) => {
            setFilterVal(e.target.value);
            setOffset(0);
          }}
          placeholder="contains…"
          disabled={!filterCol}
          aria-label="Filter value"
          className={`${inputCls} w-28`}
        />
        <div className="h-5 w-px bg-[var(--db-border)] mx-1" />
        <Btn onClick={() => void load()} title="Refresh">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </Btn>
        <Btn onClick={() => { setNewRow({}); setAddOpen(true); }} disabled={!canWrite} variant="primary">
          <Plus className="w-3.5 h-3.5" /> Add Row
        </Btn>
        <Btn onClick={() => void deleteSelected()} disabled={!canWrite || !selected.size} variant="danger">
          <Trash2 className="w-3.5 h-3.5" /> Delete ({selected.size})
        </Btn>
        <Btn onClick={() => void copyRows()} title="Copy selected (or all visible) rows as TSV">
          <ClipboardCopy className="w-3.5 h-3.5" /> Copy
        </Btn>
        <Btn onClick={() => setPasteOpen(true)} disabled={!canWrite} title="Paste TSV/CSV rows">
          <ClipboardPaste className="w-3.5 h-3.5" /> Paste
        </Btn>
        <div className="h-5 w-px bg-[var(--db-border)] mx-1" />
        <select value={importFmt} onChange={(e) => setImportFmt(e.target.value)} className={`${inputCls} w-20`} aria-label="Import format">
          {IMPORT_FORMATS.map((f) => (
            <option key={f} value={f}>
              {f.toUpperCase()}
            </option>
          ))}
        </select>
        <Btn onClick={() => fileRef.current?.click()} disabled={!canWrite}>
          <Upload className="w-3.5 h-3.5" /> Import
        </Btn>
        <input
          ref={fileRef}
          type="file"
          className="hidden"
          accept=".csv,.xlsx,.json,.xml,.sql"
          onChange={(e) => void onImportFile(e.target.files?.[0])}
        />
        <div className="flex items-center gap-1">
          <Download className="w-3.5 h-3.5 text-[var(--db-muted)]" />
          {EXPORT_FORMATS.map((f) => (
            <a
              key={f}
              href={api.dbExportUrl(profile.id, db, selectedTable, f)}
              className="px-1.5 py-0.5 rounded border border-[var(--db-border)] text-[10px] font-mono hover:border-[var(--db-accent)] hover:text-[var(--db-accent)]"
              download
            >
              {f.toUpperCase()}
            </a>
          ))}
        </div>
      </div>

      {/* Grid */}
      <div className="flex-1 min-h-0 overflow-auto bg-[var(--db-bg)]">
        {loading && !data ? (
          <Spinner label="Loading records…" />
        ) : !data || !data.rows.length ? (
          <Empty>No records match the current filters.</Empty>
        ) : (
          <table className="min-w-full text-[11px] font-mono border-collapse">
            <thead className="sticky top-0 z-10 bg-[var(--db-panel2)]">
              <tr>
                <th className="w-8 px-2 border-b border-r border-[var(--db-border)]">
                  <input
                    type="checkbox"
                    aria-label="Select all rows"
                    checked={allChecked}
                    onChange={() =>
                      setSelected(allChecked ? new Set() : new Set(data.rows.map((r) => cellText(r[pk]))))
                    }
                  />
                </th>
                {data.columns.map((c) => (
                  <th
                    key={c.name}
                    onClick={() => toggleSort(c.name)}
                    className="px-2 py-1 text-left border-b border-r border-[var(--db-border)] cursor-pointer select-none whitespace-nowrap hover:text-[var(--db-accent)]"
                    title={`${c.type}${c.primaryKey ? ' · PRIMARY KEY' : ''}${c.nullable ? ' · NULL' : ' · NOT NULL'}`}
                  >
                    <span className="inline-flex items-center gap-1">
                      {c.primaryKey && <span className="text-amber-500">🔑</span>}
                      {c.name}
                      <span className="text-[9px] text-[var(--db-muted)] font-normal">{c.type}</span>
                      {sortBy === c.name && (sortDir === 'ASC' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r, ri) => {
                const key = cellText(r[pk]);
                const isSel = selected.has(key);
                return (
                  <tr key={`${key}-${ri}`} className={isSel ? 'bg-[var(--db-accent)]/15' : 'hover:bg-[var(--db-hover)]'}>
                    <td className="px-2 border-b border-r border-[var(--db-border)] text-center">
                      <input
                        type="checkbox"
                        aria-label={`Select row ${key}`}
                        checked={isSel}
                        onChange={() =>
                          setSelected((prev) => {
                            const n = new Set(prev);
                            if (n.has(key)) n.delete(key);
                            else n.add(key);
                            return n;
                          })
                        }
                      />
                    </td>
                    {data.columns.map((c) => {
                      const isEdit = editing?.row === ri && editing.col === c.name;
                      return (
                        <td
                          key={c.name}
                          onDoubleClick={() => canWrite && !c.primaryKey && setEditing({ row: ri, col: c.name, value: cellText(r[c.name]) })}
                          className="px-2 py-0.5 border-b border-r border-[var(--db-border)] whitespace-nowrap max-w-[280px] truncate"
                          title={canWrite && !c.primaryKey ? 'Double-click to edit' : cellText(r[c.name])}
                        >
                          {isEdit ? (
                            <input
                              autoFocus
                              value={editing.value}
                              onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                              onBlur={() => void commitEdit()}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void commitEdit();
                                if (e.key === 'Escape') setEditing(null);
                              }}
                              className="w-full bg-[var(--db-input)] border border-[var(--db-accent)] rounded px-1 outline-none"
                              aria-label={`Edit ${c.name}`}
                            />
                          ) : r[c.name] === null || r[c.name] === undefined ? (
                            <span className="italic text-[var(--db-muted)]">NULL</span>
                          ) : (
                            cellText(r[c.name])
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination */}
      <div className="flex items-center justify-between px-3 py-1.5 border-t border-[var(--db-border)] bg-[var(--db-panel)] text-[11px] text-[var(--db-muted)]">
        <span>
          {total} record(s) · {selectedTable}
        </span>
        <div className="flex items-center gap-2">
          <select
            value={limit}
            onChange={(e) => {
              setLimit(Number(e.target.value));
              setOffset(0);
            }}
            className={`${inputCls} w-20 py-0.5`}
            aria-label="Rows per page"
          >
            {PAGE_SIZES.map((s) => (
              <option key={s} value={s}>
                {s} / page
              </option>
            ))}
          </select>
          <Btn disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))}>
            ‹ Prev
          </Btn>
          <span>
            Page {page} / {pages}
          </span>
          <Btn disabled={offset + limit >= total} onClick={() => setOffset(offset + limit)}>
            Next ›
          </Btn>
        </div>
      </div>

      {addOpen && data && (
        <Modal title={`Add record to ${selectedTable}`} onClose={() => setAddOpen(false)}>
          <div className="grid grid-cols-2 gap-3">
            {data.columns.map((c) => (
              <label key={c.name} className="flex flex-col gap-1 text-[11px] text-[var(--db-muted)]">
                <span>
                  {c.name} <span className="font-mono text-[10px]">{c.type}</span>
                  {c.autoIncrement && <span className="ml-1 text-emerald-500">auto</span>}
                </span>
                <input
                  value={newRow[c.name] || ''}
                  onChange={(e) => setNewRow({ ...newRow, [c.name]: e.target.value })}
                  placeholder={c.autoIncrement ? '(auto increment)' : c.defaultValue ? `default ${c.defaultValue}` : c.nullable ? 'NULL' : ''}
                  className={inputCls}
                />
              </label>
            ))}
          </div>
          <div className="flex justify-end gap-2 mt-4">
            <Btn onClick={() => setAddOpen(false)}>Cancel</Btn>
            <Btn variant="primary" onClick={() => void insertRow()}>
              Insert Record
            </Btn>
          </div>
        </Modal>
      )}

      {pasteOpen && (
        <Modal title={`Paste rows into ${selectedTable}`} onClose={() => setPasteOpen(false)} wide>
          <p className="text-[11px] text-[var(--db-muted)] mb-2">
            Paste TSV (from a spreadsheet) or CSV. The first line must contain column names. Columns: <span className="font-mono">{columns.join(', ')}</span>
          </p>
          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            rows={10}
            className={`${inputCls} font-mono`}
            aria-label="Pasted rows"
          />
          <div className="flex justify-end gap-2 mt-3">
            <Btn onClick={() => setPasteOpen(false)}>Cancel</Btn>
            <Btn variant="primary" onClick={() => void pasteRows()}>
              Bulk Insert
            </Btn>
          </div>
        </Modal>
      )}
    </div>
  );
}
