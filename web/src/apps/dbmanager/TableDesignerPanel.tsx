import { useEffect, useState } from 'react';
import { Copy, Edit3, KeyRound, Link2, ListTree, Plus, Save, Trash2 } from 'lucide-react';
import { api } from '../../api';
import type { DBColumnDef, DBForeignKeyDef, DBIndexDef, DBTableSchema } from '../../types';
import { Btn, Empty, IDENT_RE, errMsg, inputCls, notify, useDB } from './shared';

const TYPE_PRESETS: Record<string, string[]> = {
  postgres: ['BIGSERIAL', 'SERIAL', 'BIGINT', 'INTEGER', 'NUMERIC(10,2)', 'VARCHAR(255)', 'TEXT', 'BOOLEAN', 'DATE', 'TIMESTAMPTZ', 'JSONB', 'UUID', 'INET'],
  mysql: ['BIGINT UNSIGNED', 'INT', 'DECIMAL(10,2)', 'VARCHAR(255)', 'TEXT', 'TINYINT(1)', 'DATE', 'DATETIME', 'TIMESTAMP', 'JSON', 'CHAR(36)'],
  mariadb: ['BIGINT UNSIGNED', 'INT', 'DECIMAL(10,2)', 'VARCHAR(255)', 'TEXT', 'TINYINT(1)', 'DATE', 'DATETIME', 'TIMESTAMP', 'JSON', 'UUID'],
  sqlite: ['INTEGER', 'REAL', 'TEXT', 'BLOB', 'NUMERIC'],
};

const blankColumn = (): DBColumnDef => ({ name: '', type: 'VARCHAR(255)', nullable: true, primaryKey: false, autoIncrement: false, unique: false, defaultValue: '' });

const blankTable = (engine: string): DBTableSchema => ({
  name: 'new_table',
  rowCount: 0,
  sizeBytes: 0,
  columns: [
    { name: 'id', type: engine === 'postgres' ? 'BIGSERIAL' : engine === 'sqlite' ? 'INTEGER' : 'BIGINT UNSIGNED', nullable: false, primaryKey: true, autoIncrement: true, unique: false },
    { name: 'created_at', type: engine === 'sqlite' ? 'TEXT' : 'TIMESTAMP', nullable: false, primaryKey: false, autoIncrement: false, unique: false, defaultValue: 'CURRENT_TIMESTAMP' },
  ],
  foreignKeys: [],
  indexes: [],
  constraints: [],
});

function ddlPreview(engine: string, t: DBTableSchema): string {
  const q = (s: string) => (engine === 'mysql' || engine === 'mariadb' ? `\`${s}\`` : `"${s}"`);
  const lines = t.columns.map((c) => {
    let l = `  ${q(c.name)} ${c.type}`;
    if (!c.nullable) l += ' NOT NULL';
    if (c.autoIncrement && (engine === 'mysql' || engine === 'mariadb')) l += ' AUTO_INCREMENT';
    if (c.unique && !c.primaryKey) l += ' UNIQUE';
    if (c.defaultValue) l += ` DEFAULT ${c.defaultValue}`;
    return l;
  });
  const pks = t.columns.filter((c) => c.primaryKey).map((c) => q(c.name));
  if (pks.length) lines.push(`  PRIMARY KEY (${pks.join(', ')})`);
  t.foreignKeys.forEach((fk) =>
    lines.push(`  CONSTRAINT ${q(fk.name)} FOREIGN KEY (${q(fk.column)}) REFERENCES ${q(fk.refTable)}(${q(fk.refColumn)})${fk.onDelete ? ` ON DELETE ${fk.onDelete}` : ''}${fk.onUpdate ? ` ON UPDATE ${fk.onUpdate}` : ''}`)
  );
  (t.constraints || []).forEach((c) => c.trim() && lines.push(`  ${c}`));
  let ddl = `CREATE TABLE ${q(t.name)} (\n${lines.join(',\n')}\n);`;
  t.indexes.forEach((ix) => {
    ddl += `\nCREATE ${ix.unique ? 'UNIQUE ' : ''}INDEX ${q(ix.name)} ON ${q(t.name)} (${ix.columns.map(q).join(', ')});`;
  });
  return ddl;
}

export function TableDesignerPanel() {
  const { profile, db, schema, selectedTable, setSelectedTable, refreshSchema, canWrite, requestMFA, openInQueryStudio } = useDB();
  const [draft, setDraft] = useState<DBTableSchema>(() => blankTable(profile.engine));
  const [isNew, setIsNew] = useState(true);
  const [section, setSection] = useState<'columns' | 'fks' | 'indexes' | 'constraints' | 'ddl'>('columns');

  useEffect(() => {
    const existing = schema?.tables.find((t) => t.name === selectedTable);
    if (existing) {
      setDraft(JSON.parse(JSON.stringify({ ...existing, foreignKeys: existing.foreignKeys || [], indexes: existing.indexes || [], constraints: existing.constraints || [] })));
      setIsNew(false);
    }
  }, [selectedTable, schema]);

  const types = TYPE_PRESETS[profile.engine] || TYPE_PRESETS.postgres;
  const otherTables = schema?.tables.filter((t) => t.name !== draft.name) || [];

  const setCol = (i: number, patch: Partial<DBColumnDef>) =>
    setDraft((d) => ({ ...d, columns: d.columns.map((c, idx) => (idx === i ? { ...c, ...patch } : c)) }));
  const setFK = (i: number, patch: Partial<DBForeignKeyDef>) =>
    setDraft((d) => ({ ...d, foreignKeys: d.foreignKeys.map((f, idx) => (idx === i ? { ...f, ...patch } : f)) }));
  const setIdx = (i: number, patch: Partial<DBIndexDef>) =>
    setDraft((d) => ({ ...d, indexes: d.indexes.map((x, idx) => (idx === i ? { ...x, ...patch } : x)) }));

  const validate = (): string | null => {
    if (!IDENT_RE.test(draft.name)) return `Invalid table name "${draft.name}"`;
    if (!draft.columns.length) return 'At least one column is required';
    const seen = new Set<string>();
    for (const c of draft.columns) {
      if (!IDENT_RE.test(c.name)) return `Invalid column name "${c.name}"`;
      if (seen.has(c.name)) return `Duplicate column "${c.name}"`;
      seen.add(c.name);
    }
    for (const fk of draft.foreignKeys) {
      if (!fk.column || !fk.refTable || !fk.refColumn) return 'Foreign keys require column, referenced table and referenced column';
    }
    return null;
  };

  const save = async () => {
    const err = validate();
    if (err) {
      notify(err, 'error');
      return;
    }
    try {
      await api.dbTableAction(profile.id, { action: isNew ? 'create' : 'alter', db, schema: draft });
      notify(`Table ${draft.name} ${isNew ? 'created' : 'altered'}`, 'success');
      setIsNew(false);
      await refreshSchema();
      setSelectedTable(draft.name);
    } catch (e) {
      notify(`Save failed: ${errMsg(e)}`, 'error');
    }
  };

  const rename = async () => {
    const newName = window.prompt(`Rename table ${draft.name} to:`, `${draft.name}_v2`);
    if (!newName || !IDENT_RE.test(newName)) return;
    try {
      await api.dbTableAction(profile.id, { action: 'rename', db, oldName: draft.name, newName });
      notify(`Renamed to ${newName}`, 'success');
      await refreshSchema();
      setSelectedTable(newName);
    } catch (e) {
      notify(errMsg(e), 'error');
    }
  };

  const duplicate = async () => {
    const newName = window.prompt(`Duplicate ${draft.name} as:`, `${draft.name}_copy`);
    if (!newName || !IDENT_RE.test(newName)) return;
    const copyData = window.confirm('Copy table data as well? (Cancel = structure only)');
    try {
      await api.dbTableAction(profile.id, { action: 'duplicate', db, oldName: draft.name, newName, copyData });
      notify(`Duplicated ${draft.name} → ${newName}`, 'success');
      await refreshSchema();
      setSelectedTable(newName);
    } catch (e) {
      notify(errMsg(e), 'error');
    }
  };

  const drop = async () => {
    if (!window.confirm(`DROP TABLE ${draft.name}? All data will be permanently lost.`)) return;
    const run = (mfaCode = '') => api.dbTableAction(profile.id, { action: 'drop', db, oldName: draft.name, mfaCode });
    try {
      try {
        await run();
      } catch (e) {
        if (!errMsg(e).includes('MFA')) throw e;
        const code = await requestMFA();
        if (!code) return;
        await run(code);
      }
      notify(`Dropped table ${draft.name}`, 'success');
      setSelectedTable(null);
      setDraft(blankTable(profile.engine));
      setIsNew(true);
      await refreshSchema();
    } catch (e) {
      notify(errMsg(e), 'error');
    }
  };

  const sectionBtn = (id: typeof section, label: string, Icon: typeof KeyRound, count?: number) => (
    <button
      onClick={() => setSection(id)}
      className={`flex items-center gap-1.5 px-3 py-1.5 text-[11px] border-b-2 ${section === id ? 'border-[var(--db-accent)] text-[var(--db-accent)]' : 'border-transparent text-[var(--db-muted)] hover:text-[var(--db-text)]'}`}
    >
      <Icon className="w-3.5 h-3.5" /> {label}
      {count !== undefined && <span className="text-[9px] px-1 rounded bg-[var(--db-panel2)]">{count}</span>}
    </button>
  );

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex flex-wrap items-center gap-2 p-2 border-b border-[var(--db-border)] bg-[var(--db-panel)]">
        <label className="text-[11px] text-[var(--db-muted)]">Table</label>
        <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} disabled={!isNew} className={`${inputCls} w-48 font-mono`} aria-label="Table name" />
        <span className={`text-[10px] px-1.5 py-0.5 rounded ${isNew ? 'bg-emerald-500/15 text-emerald-500' : 'bg-sky-500/15 text-sky-500'}`}>{isNew ? 'NEW' : 'EXISTING'}</span>
        <div className="ml-auto flex gap-1.5">
          <Btn
            onClick={() => {
              setDraft(blankTable(profile.engine));
              setIsNew(true);
              setSelectedTable(null);
            }}
          >
            <Plus className="w-3.5 h-3.5" /> New Table
          </Btn>
          {!isNew && (
            <>
              <Btn onClick={() => void rename()} disabled={!canWrite}>
                <Edit3 className="w-3.5 h-3.5" /> Rename
              </Btn>
              <Btn onClick={() => void duplicate()} disabled={!canWrite}>
                <Copy className="w-3.5 h-3.5" /> Duplicate
              </Btn>
              <Btn onClick={() => void drop()} disabled={!canWrite} variant="danger">
                <Trash2 className="w-3.5 h-3.5" /> Drop
              </Btn>
            </>
          )}
          <Btn onClick={() => void save()} disabled={!canWrite} variant="primary">
            <Save className="w-3.5 h-3.5" /> {isNew ? 'Create Table' : 'Save Changes'}
          </Btn>
        </div>
      </div>

      <div className="flex border-b border-[var(--db-border)] bg-[var(--db-panel)]">
        {sectionBtn('columns', 'Columns', ListTree, draft.columns.length)}
        {sectionBtn('fks', 'Foreign Keys', Link2, draft.foreignKeys.length)}
        {sectionBtn('indexes', 'Indexes', KeyRound, draft.indexes.length)}
        {sectionBtn('constraints', 'Constraints', KeyRound, draft.constraints?.length || 0)}
        {sectionBtn('ddl', 'DDL Preview', Edit3)}
      </div>

      <div className="flex-1 min-h-0 overflow-auto p-3 bg-[var(--db-bg)]">
        {section === 'columns' && (
          <table className="w-full text-[11px]">
            <thead className="text-[var(--db-muted)] text-left">
              <tr>
                <th className="pb-1">Name</th>
                <th className="pb-1">Type</th>
                <th className="pb-1">Default</th>
                <th className="pb-1 text-center" title="Primary Key">PK</th>
                <th className="pb-1 text-center" title="Auto Increment">AI</th>
                <th className="pb-1 text-center">Unique</th>
                <th className="pb-1 text-center">Nullable</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {draft.columns.map((c, i) => (
                <tr key={i} className="border-t border-[var(--db-border)]">
                  <td className="py-1 pr-2">
                    <input value={c.name} onChange={(e) => setCol(i, { name: e.target.value })} className={`${inputCls} font-mono ${c.name && !IDENT_RE.test(c.name) ? 'border-rose-500' : ''}`} aria-label="Column name" />
                  </td>
                  <td className="py-1 pr-2">
                    <input list="db-type-presets" value={c.type} onChange={(e) => setCol(i, { type: e.target.value.toUpperCase() })} className={`${inputCls} font-mono`} aria-label="Column type" />
                  </td>
                  <td className="py-1 pr-2">
                    <input value={c.defaultValue || ''} onChange={(e) => setCol(i, { defaultValue: e.target.value })} className={`${inputCls} font-mono`} placeholder="—" aria-label="Default value" />
                  </td>
                  {(['primaryKey', 'autoIncrement', 'unique', 'nullable'] as const).map((k) => (
                    <td key={k} className="text-center">
                      <input type="checkbox" checked={c[k]} onChange={(e) => setCol(i, { [k]: e.target.checked, ...(k === 'primaryKey' && e.target.checked ? { nullable: false } : {}) })} aria-label={k} />
                    </td>
                  ))}
                  <td className="text-right">
                    <button onClick={() => setDraft((d) => ({ ...d, columns: d.columns.filter((_, idx) => idx !== i) }))} aria-label="Remove column" className="p-1 text-rose-500 hover:bg-rose-500/10 rounded">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {section === 'columns' && (
          <div className="mt-2">
            <Btn onClick={() => setDraft((d) => ({ ...d, columns: [...d.columns, blankColumn()] }))}>
              <Plus className="w-3.5 h-3.5" /> Add Column
            </Btn>
          </div>
        )}

        {section === 'fks' && (
          <div className="space-y-2">
            {!draft.foreignKeys.length && <Empty>No foreign keys. Relationships appear in the Visual ERD Designer.</Empty>}
            {draft.foreignKeys.map((fk, i) => {
              const ref = schema?.tables.find((t) => t.name === fk.refTable);
              return (
                <div key={i} className="grid grid-cols-[1fr_1fr_1fr_1fr_110px_110px_32px] gap-2 items-center">
                  <input value={fk.name} onChange={(e) => setFK(i, { name: e.target.value })} className={`${inputCls} font-mono`} placeholder="fk_name" aria-label="FK name" />
                  <select value={fk.column} onChange={(e) => setFK(i, { column: e.target.value })} className={inputCls} aria-label="FK column">
                    <option value="">column…</option>
                    {draft.columns.map((c) => (
                      <option key={c.name}>{c.name}</option>
                    ))}
                  </select>
                  <select value={fk.refTable} onChange={(e) => setFK(i, { refTable: e.target.value, refColumn: '' })} className={inputCls} aria-label="Referenced table">
                    <option value="">→ table…</option>
                    {otherTables.map((t) => (
                      <option key={t.name}>{t.name}</option>
                    ))}
                  </select>
                  <select value={fk.refColumn} onChange={(e) => setFK(i, { refColumn: e.target.value })} className={inputCls} aria-label="Referenced column">
                    <option value="">column…</option>
                    {ref?.columns.map((c) => (
                      <option key={c.name}>{c.name}</option>
                    ))}
                  </select>
                  {(['onDelete', 'onUpdate'] as const).map((k) => (
                    <select key={k} value={fk[k] || ''} onChange={(e) => setFK(i, { [k]: e.target.value })} className={inputCls} aria-label={k}>
                      <option value="">{k === 'onDelete' ? 'ON DELETE' : 'ON UPDATE'}…</option>
                      {['CASCADE', 'RESTRICT', 'SET NULL', 'NO ACTION'].map((a) => (
                        <option key={a}>{a}</option>
                      ))}
                    </select>
                  ))}
                  <button onClick={() => setDraft((d) => ({ ...d, foreignKeys: d.foreignKeys.filter((_, idx) => idx !== i) }))} aria-label="Remove FK" className="p-1 text-rose-500">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
            <Btn onClick={() => setDraft((d) => ({ ...d, foreignKeys: [...d.foreignKeys, { name: `fk_${d.name}_${d.foreignKeys.length + 1}`, column: '', refTable: '', refColumn: 'id' }] }))}>
              <Plus className="w-3.5 h-3.5" /> Add Foreign Key
            </Btn>
          </div>
        )}

        {section === 'indexes' && (
          <div className="space-y-2">
            {draft.indexes.map((ix, i) => (
              <div key={i} className="grid grid-cols-[1fr_2fr_90px_80px_32px] gap-2 items-center">
                <input value={ix.name} onChange={(e) => setIdx(i, { name: e.target.value })} className={`${inputCls} font-mono`} aria-label="Index name" />
                <select
                  multiple
                  value={ix.columns}
                  onChange={(e) => setIdx(i, { columns: Array.from(e.target.selectedOptions).map((o) => o.value) })}
                  className={`${inputCls} h-16`}
                  aria-label="Index columns"
                >
                  {draft.columns.map((c) => (
                    <option key={c.name}>{c.name}</option>
                  ))}
                </select>
                <select value={ix.method || 'btree'} onChange={(e) => setIdx(i, { method: e.target.value })} className={inputCls} aria-label="Index method">
                  {['btree', 'hash', 'gin', 'gist', 'fulltext'].map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
                <label className="flex items-center gap-1 text-[11px]">
                  <input type="checkbox" checked={ix.unique} onChange={(e) => setIdx(i, { unique: e.target.checked })} /> Unique
                </label>
                <button onClick={() => setDraft((d) => ({ ...d, indexes: d.indexes.filter((_, idx) => idx !== i) }))} aria-label="Remove index" className="p-1 text-rose-500">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            <Btn onClick={() => setDraft((d) => ({ ...d, indexes: [...d.indexes, { name: `idx_${d.name}_${d.indexes.length + 1}`, columns: [], unique: false, method: 'btree' }] }))}>
              <Plus className="w-3.5 h-3.5" /> Add Index
            </Btn>
          </div>
        )}

        {section === 'constraints' && (
          <div className="space-y-2">
            {(draft.constraints || []).map((c, i) => (
              <div key={i} className="flex gap-2">
                <input
                  value={c}
                  onChange={(e) => setDraft((d) => ({ ...d, constraints: (d.constraints || []).map((x, idx) => (idx === i ? e.target.value : x)) }))}
                  className={`${inputCls} font-mono`}
                  placeholder="CHECK (price >= 0)"
                  aria-label="Constraint"
                />
                <button onClick={() => setDraft((d) => ({ ...d, constraints: (d.constraints || []).filter((_, idx) => idx !== i) }))} aria-label="Remove constraint" className="p-1 text-rose-500">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            <Btn onClick={() => setDraft((d) => ({ ...d, constraints: [...(d.constraints || []), 'CHECK ()'] }))}>
              <Plus className="w-3.5 h-3.5" /> Add Constraint
            </Btn>
          </div>
        )}

        {section === 'ddl' && (
          <div>
            <pre className="p-3 rounded border border-[var(--db-border)] bg-[var(--db-panel)] text-[12px] font-mono whitespace-pre-wrap">{ddlPreview(profile.engine, draft)}</pre>
            <div className="mt-2">
              <Btn onClick={() => openInQueryStudio(ddlPreview(profile.engine, draft))}>Open in SQL Query Studio</Btn>
            </div>
          </div>
        )}
      </div>
      <datalist id="db-type-presets">
        {types.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
    </div>
  );
}
