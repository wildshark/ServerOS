import { useState } from 'react';
import { Copy, Database, Edit3, Plus, Trash2 } from 'lucide-react';
import { api } from '../../api';
import type { DBObject } from '../../types';
import { Btn, Empty, IDENT_RE, Modal, errMsg, formatBytes, inputCls, notify, useDB } from './shared';

const OBJECT_KINDS: { kind: DBObject['kind']; label: string; template: string }[] = [
  { kind: 'view', label: 'Views', template: 'CREATE VIEW v_summary AS\nSELECT * FROM table_name LIMIT 100;' },
  { kind: 'procedure', label: 'Stored Procedures', template: 'CREATE PROCEDURE sp_task()\nLANGUAGE plpgsql AS $$\nBEGIN\n  -- procedure body\nEND;\n$$;' },
  { kind: 'function', label: 'Functions', template: 'CREATE FUNCTION fn_count() RETURNS BIGINT\nLANGUAGE sql STABLE AS $$\n  SELECT COUNT(*) FROM table_name;\n$$;' },
  { kind: 'trigger', label: 'Triggers', template: 'CREATE TRIGGER trg_audit AFTER INSERT ON table_name\nFOR EACH ROW EXECUTE FUNCTION fn_audit();' },
  { kind: 'event', label: 'Scheduled Events', template: 'CREATE EVENT ev_cleanup\nON SCHEDULE EVERY 1 DAY\nDO DELETE FROM logs WHERE created_at < NOW() - INTERVAL 30 DAY;' },
  { kind: 'index', label: 'Indexes', template: 'CREATE INDEX idx_name ON table_name (column_name);' },
];

export function DatabasesObjectsPanel({ onSwitchDB }: { onSwitchDB: (name: string) => void }) {
  const { profile, db, schema, refreshSchema, canWrite, isAdmin, requestMFA, openInQueryStudio } = useDB();
  const [sub, setSub] = useState<'databases' | 'objects'>('databases');
  const [kind, setKind] = useState<DBObject['kind']>('view');
  const [createDBOpen, setCreateDBOpen] = useState(false);
  const [newDBName, setNewDBName] = useState('');
  const [charset, setCharset] = useState(profile.engine === 'postgres' ? 'UTF8' : 'utf8mb4');
  const [objOpen, setObjOpen] = useState(false);
  const [objDraft, setObjDraft] = useState<DBObject>({ name: '', kind: 'view', table: '', definition: OBJECT_KINDS[0].template });

  const withMFA = async (fn: (mfaCode: string) => Promise<unknown>) => {
    try {
      await fn('');
    } catch (e) {
      if (!errMsg(e).includes('MFA')) throw e;
      const code = await requestMFA();
      if (!code) throw new Error('MFA cancelled');
      await fn(code);
    }
  };

  const createDB = async () => {
    if (!IDENT_RE.test(newDBName)) {
      notify('Invalid database name', 'error');
      return;
    }
    try {
      await api.dbDatabaseAction(profile.id, { action: 'create', name: newDBName, charset });
      notify(`Created database ${newDBName}`, 'success');
      setCreateDBOpen(false);
      setNewDBName('');
      await refreshSchema();
      onSwitchDB(newDBName);
    } catch (e) {
      notify(errMsg(e), 'error');
    }
  };

  const dbAction = async (action: 'rename' | 'clone' | 'drop', name: string) => {
    if (action === 'drop') {
      if (!window.confirm(`Permanently DROP DATABASE "${name}"?`)) return;
      try {
        await withMFA((mfaCode) => api.dbDatabaseAction(profile.id, { action: 'drop', name, mfaCode }));
        notify(`Dropped database ${name}`, 'success');
        await refreshSchema();
      } catch (e) {
        notify(errMsg(e), 'error');
      }
      return;
    }
    const target = window.prompt(action === 'clone' ? `Clone "${name}" to new database:` : `Rename "${name}" to:`, `${name}_copy`);
    if (!target || !IDENT_RE.test(target)) return;
    try {
      await withMFA((mfaCode) => api.dbDatabaseAction(profile.id, { action, name, newName: target, mfaCode }));
      notify(`${action === 'clone' ? 'Cloned' : 'Renamed'} ${name} → ${target}`, 'success');
      await refreshSchema();
      onSwitchDB(target);
    } catch (e) {
      notify(errMsg(e), 'error');
    }
  };

  const objectsOfKind = (): DBObject[] => {
    if (!schema) return [];
    switch (kind) {
      case 'view': return schema.views;
      case 'procedure': return schema.procedures;
      case 'function': return schema.functions;
      case 'trigger': return schema.triggers;
      case 'event': return schema.events;
      case 'index': return schema.indexes;
    }
  };

  const saveObject = async () => {
    if (!IDENT_RE.test(objDraft.name)) {
      notify('Invalid object name', 'error');
      return;
    }
    try {
      await api.dbObjectAction(profile.id, { action: 'upsert', db, object: { ...objDraft, kind } });
      notify(`Saved ${kind} ${objDraft.name}`, 'success');
      setObjOpen(false);
      await refreshSchema();
    } catch (e) {
      notify(errMsg(e), 'error');
    }
  };

  const dropObject = async (o: DBObject) => {
    if (!window.confirm(`Drop ${o.kind} "${o.name}"?`)) return;
    try {
      await api.dbObjectAction(profile.id, { action: 'drop', db, kind: o.kind, name: o.name });
      notify(`Dropped ${o.kind} ${o.name}`, 'success');
      await refreshSchema();
    } catch (e) {
      notify(errMsg(e), 'error');
    }
  };

  const list = objectsOfKind();

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center gap-2 p-2 border-b border-[var(--db-border)] bg-[var(--db-panel)]">
        <Btn variant={sub === 'databases' ? 'primary' : 'default'} onClick={() => setSub('databases')}>
          <Database className="w-3.5 h-3.5" /> Databases ({schema?.databases.length || 0})
        </Btn>
        <Btn variant={sub === 'objects' ? 'primary' : 'default'} onClick={() => setSub('objects')}>
          Database Objects
        </Btn>
        <div className="ml-auto">
          {sub === 'databases' ? (
            <Btn variant="primary" disabled={!canWrite} onClick={() => setCreateDBOpen(true)}>
              <Plus className="w-3.5 h-3.5" /> Create Database
            </Btn>
          ) : (
            <Btn
              variant="primary"
              disabled={!canWrite}
              onClick={() => {
                const tpl = OBJECT_KINDS.find((k) => k.kind === kind)?.template || '';
                setObjDraft({ name: '', kind, table: schema?.tables[0]?.name || '', definition: tpl });
                setObjOpen(true);
              }}
            >
              <Plus className="w-3.5 h-3.5" /> New {kind}
            </Btn>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-auto p-3 bg-[var(--db-bg)]">
        {sub === 'databases' ? (
          <table className="w-full text-[12px] border-collapse">
            <thead className="text-left text-[var(--db-muted)] border-b border-[var(--db-border)]">
              <tr>
                <th className="py-1.5">Database</th>
                <th className="py-1.5">Tables</th>
                <th className="py-1.5">Views</th>
                <th className="py-1.5">Charset</th>
                <th className="py-1.5">Size</th>
                <th className="py-1.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(schema?.databases || []).map((d) => (
                <tr key={d.name} className="border-b border-[var(--db-border)] hover:bg-[var(--db-hover)]">
                  <td className="py-2 font-mono font-semibold">
                    <button onClick={() => onSwitchDB(d.name)} className="hover:text-[var(--db-accent)]">
                      {d.name} {d.name === db && <span className="ml-1 text-[10px] px-1.5 py-0.5 rounded bg-[var(--db-accent)]/20 text-[var(--db-accent)]">active</span>}
                    </button>
                  </td>
                  <td>{d.tablesCount}</td>
                  <td>{d.viewsCount}</td>
                  <td className="font-mono text-[11px]">{d.charset || 'UTF8'}</td>
                  <td className="font-mono text-[11px]">{formatBytes(d.sizeBytes)}</td>
                  <td className="text-right space-x-1">
                    <Btn onClick={() => void dbAction('clone', d.name)} disabled={!canWrite}>
                      <Copy className="w-3 h-3" /> Clone
                    </Btn>
                    <Btn onClick={() => void dbAction('rename', d.name)} disabled={!canWrite}>
                      <Edit3 className="w-3 h-3" /> Rename
                    </Btn>
                    <Btn onClick={() => void dbAction('drop', d.name)} disabled={!isAdmin} variant="danger">
                      <Trash2 className="w-3 h-3" /> Drop
                    </Btn>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {OBJECT_KINDS.map((k) => (
                <Btn key={k.kind} variant={kind === k.kind ? 'primary' : 'default'} onClick={() => setKind(k.kind)}>
                  {k.label}
                </Btn>
              ))}
            </div>
            {!list.length ? (
              <Empty>No {kind}s defined in {db}.</Empty>
            ) : (
              <div className="space-y-2">
                {list.map((o) => (
                  <div key={`${o.kind}-${o.name}`} className="p-3 rounded border border-[var(--db-border)] bg-[var(--db-panel)]">
                    <div className="flex items-center gap-2 mb-2">
                      <span className="font-mono font-semibold text-[12px]">{o.name}</span>
                      {o.table && <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--db-panel2)]">on {o.table}</span>}
                      {o.createdAt && <span className="text-[10px] text-[var(--db-muted)]">{o.createdAt}</span>}
                      <div className="ml-auto flex gap-1.5">
                        <Btn onClick={() => openInQueryStudio(o.definition)}>Open in Studio</Btn>
                        <Btn
                          onClick={() => {
                            setObjDraft(o);
                            setObjOpen(true);
                          }}
                          disabled={!canWrite}
                        >
                          Edit
                        </Btn>
                        <Btn onClick={() => void dropObject(o)} disabled={!canWrite} variant="danger">
                          <Trash2 className="w-3 h-3" />
                        </Btn>
                      </div>
                    </div>
                    <pre className="text-[11px] font-mono text-[var(--db-muted)] whitespace-pre-wrap overflow-x-auto">{o.definition}</pre>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {createDBOpen && (
        <Modal title="Create Database" onClose={() => setCreateDBOpen(false)}>
          <div className="space-y-3">
            <label className="block text-[11px] text-[var(--db-muted)]">
              Database Name
              <input value={newDBName} onChange={(e) => setNewDBName(e.target.value)} className={`${inputCls} mt-1 font-mono`} placeholder="analytics_prod" />
            </label>
            <label className="block text-[11px] text-[var(--db-muted)]">
              Charset / Encoding
              <input value={charset} onChange={(e) => setCharset(e.target.value)} className={`${inputCls} mt-1 font-mono`} />
            </label>
            <div className="flex justify-end gap-2">
              <Btn onClick={() => setCreateDBOpen(false)}>Cancel</Btn>
              <Btn variant="primary" onClick={() => void createDB()}>
                Create
              </Btn>
            </div>
          </div>
        </Modal>
      )}

      {objOpen && (
        <Modal title={`Save ${kind}`} onClose={() => setObjOpen(false)} wide>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[11px] text-[var(--db-muted)]">
                Name
                <input value={objDraft.name} onChange={(e) => setObjDraft({ ...objDraft, name: e.target.value })} className={`${inputCls} mt-1 font-mono`} />
              </label>
              <label className="text-[11px] text-[var(--db-muted)]">
                Target Table (optional)
                <input value={objDraft.table || ''} onChange={(e) => setObjDraft({ ...objDraft, table: e.target.value })} className={`${inputCls} mt-1 font-mono`} />
              </label>
            </div>
            <label className="block text-[11px] text-[var(--db-muted)]">
              SQL Definition
              <textarea value={objDraft.definition} onChange={(e) => setObjDraft({ ...objDraft, definition: e.target.value })} rows={8} className={`${inputCls} mt-1 font-mono`} />
            </label>
            <div className="flex justify-end gap-2">
              <Btn onClick={() => setObjOpen(false)}>Cancel</Btn>
              <Btn variant="primary" onClick={() => void saveObject()}>
                Save Object
              </Btn>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
