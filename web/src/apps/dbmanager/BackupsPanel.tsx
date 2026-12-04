import { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, Calendar, Download, Play, Plus, RefreshCw, RotateCcw, Trash2, Upload } from 'lucide-react';
import { api } from '../../api';
import type { DBBackupRecord, DBBackupSchedule } from '../../types';
import { Btn, Empty, Modal, errMsg, formatBytes, inputCls, notify, useDB } from './shared';

export function BackupsPanel() {
  const { profile, db, schema, canWrite, requestMFA, refreshSchema } = useDB();
  const [backups, setBackups] = useState<DBBackupRecord[]>([]);
  const [schedules, setSchedules] = useState<DBBackupSchedule[]>([]);
  const [kind, setKind] = useState<'full' | 'incremental'>('full');
  const [compressed, setCompressed] = useState(true);
  const [schedOpen, setSchedOpen] = useState(false);
  const [cronExpr, setCronExpr] = useState('0 2 * * *');
  const [restoreTarget, setRestoreTarget] = useState<{ backup: DBBackupRecord; targetDB: string } | null>(null);
  const [importTable, setImportTable] = useState('');
  const [importFormat, setImportFormat] = useState('sql');
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const [b, s] = await Promise.all([api.dbBackups(profile.id), api.dbSchedules(profile.id)]);
      setBackups(b || []);
      setSchedules(s || []);
    } catch (e) {
      notify(errMsg(e), 'error');
    }
  }, [profile.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const triggerBackup = async () => {
    try {
      const rec = await api.dbBackupAction(profile.id, { action: 'create', db, kind, compressed });
      notify(`Queued ${kind} backup ${rec.fileName}`, 'success');
      setTimeout(() => void load(), 350);
    } catch (e) {
      notify(errMsg(e), 'error');
    }
  };

  const runRestore = async () => {
    if (!restoreTarget) return;
    const exec = (mfaCode = '') =>
      api.dbBackupAction(profile.id, { action: 'restore', backupId: restoreTarget.backup.id, targetDb: restoreTarget.targetDB, mfaCode });
    try {
      let res: { restoredStatements?: number };
      try {
        res = await exec();
      } catch (e) {
        if (!errMsg(e).includes('MFA')) throw e;
        const code = await requestMFA();
        if (!code) return;
        res = await exec(code);
      }
      notify(`Restored ${res.restoredStatements ?? 0} statement(s) into ${restoreTarget.targetDB}`, 'success');
      setRestoreTarget(null);
      await refreshSchema();
    } catch (e) {
      notify(errMsg(e), 'error');
    }
  };

  const saveSchedule = async () => {
    try {
      await api.dbScheduleAction(profile.id, {
        action: 'save',
        schedule: { database: db, cronExpr, kind, compressed, enabled: true },
      });
      notify('Backup schedule saved', 'success');
      setSchedOpen(false);
      void load();
    } catch (e) {
      notify(errMsg(e), 'error');
    }
  };

  const onImport = async (file: File | undefined) => {
    if (!file) return;
    const targetTbl = importTable || schema?.tables[0]?.name || '';
    try {
      const res = await api.dbImport(profile.id, db, targetTbl, importFormat, file);
      notify(`Imported ${res.imported} item(s) from ${file.name}`, 'success');
      await refreshSchema();
    } catch (e) {
      notify(errMsg(e), 'error');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0 overflow-auto p-3 space-y-4 bg-[var(--db-bg)]">
      {/* Backup Queue Controls */}
      <section className="p-3 rounded border border-[var(--db-border)] bg-[var(--db-panel)] space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Archive className="w-4 h-4 text-[var(--db-accent)]" />
          <h3 className="text-[12px] font-semibold">Backup Manager &amp; Worker Queue ({db})</h3>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <select value={kind} onChange={(e) => setKind(e.target.value as 'full' | 'incremental')} className={`${inputCls} w-32`} aria-label="Backup kind">
              <option value="full">Full Backup</option>
              <option value="incremental">Incremental</option>
            </select>
            <label className="flex items-center gap-1 text-[11px]">
              <input type="checkbox" checked={compressed} onChange={(e) => setCompressed(e.target.checked)} /> Gzip (.sql.gz)
            </label>
            <Btn variant="primary" disabled={!canWrite} onClick={() => void triggerBackup()}>
              <Play className="w-3.5 h-3.5" /> Run Backup Now
            </Btn>
            <Btn disabled={!canWrite} onClick={() => setSchedOpen(true)}>
              <Calendar className="w-3.5 h-3.5" /> Schedule
            </Btn>
            <Btn onClick={() => void load()}>
              <RefreshCw className="w-3.5 h-3.5" />
            </Btn>
          </div>
        </div>

        {!backups.length ? (
          <Empty>No backups created yet for this connection.</Empty>
        ) : (
          <table className="w-full text-[11px] font-mono border-collapse">
            <thead className="text-left text-[var(--db-muted)] border-b border-[var(--db-border)]">
              <tr>
                <th className="py-1">File</th>
                <th className="py-1">Database</th>
                <th className="py-1">Kind</th>
                <th className="py-1">Size</th>
                <th className="py-1">Status</th>
                <th className="py-1">Created</th>
                <th className="py-1 text-right">Restore</th>
              </tr>
            </thead>
            <tbody>
              {backups.map((b) => (
                <tr key={b.id} className="border-b border-[var(--db-border)]">
                  <td className="py-1.5">{b.fileName}</td>
                  <td>{b.database}</td>
                  <td>
                    {b.kind}
                    {b.compressed ? ' · gz' : ''}
                  </td>
                  <td>{formatBytes(b.sizeBytes)}</td>
                  <td>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] ${
                        b.status === 'completed'
                          ? 'bg-emerald-500/15 text-emerald-500'
                          : b.status === 'failed'
                          ? 'bg-rose-500/15 text-rose-500'
                          : 'bg-amber-500/15 text-amber-500'
                      }`}
                    >
                      {b.status}
                    </span>
                  </td>
                  <td className="text-[var(--db-muted)]">{new Date(b.createdAt).toLocaleString()}</td>
                  <td className="text-right">
                    <Btn
                      disabled={!canWrite || b.status !== 'completed'}
                      onClick={() => setRestoreTarget({ backup: b, targetDB: `${b.database}_restored` })}
                    >
                      <RotateCcw className="w-3 h-3" /> Restore Wizard
                    </Btn>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* Scheduled Backups */}
      <section className="p-3 rounded border border-[var(--db-border)] bg-[var(--db-panel)] space-y-2">
        <div className="flex items-center gap-2">
          <Calendar className="w-4 h-4 text-[var(--db-accent)]" />
          <h3 className="text-[12px] font-semibold">Automated Backup Schedules</h3>
        </div>
        {!schedules.length ? (
          <Empty>No scheduled backups configured.</Empty>
        ) : (
          <div className="grid sm:grid-cols-2 gap-2">
            {schedules.map((s) => (
              <div key={s.id} className="flex items-center justify-between p-2 rounded border border-[var(--db-border)] bg-[var(--db-panel2)] text-[11px]">
                <div>
                  <div className="font-mono font-semibold">
                    {s.database} · <span className="text-[var(--db-accent)]">{s.cronExpr}</span>
                  </div>
                  <div className="text-[var(--db-muted)]">
                    {s.kind} {s.compressed ? '(gzip)' : ''} · {s.enabled ? 'Enabled' : 'Paused'}
                  </div>
                </div>
                <button
                  aria-label="Delete schedule"
                  onClick={() => void api.dbScheduleAction(profile.id, { action: 'delete', id: s.id }).then(load)}
                  className="p-1 text-rose-500"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Bulk Import & Export Center */}
      <section className="p-3 rounded border border-[var(--db-border)] bg-[var(--db-panel)] space-y-2">
        <h3 className="text-[12px] font-semibold">Import &amp; Export Center (SQL · CSV · Excel .xlsx · JSON · XML · PDF)</h3>
        <div className="flex flex-wrap items-center gap-2">
          <select value={importFormat} onChange={(e) => setImportFormat(e.target.value)} className={`${inputCls} w-28`} aria-label="Import file format">
            <option value="sql">SQL Script</option>
            <option value="csv">CSV</option>
            <option value="xlsx">Excel (.xlsx)</option>
            <option value="json">JSON</option>
            <option value="xml">XML</option>
          </select>
          {importFormat !== 'sql' && (
            <select value={importTable} onChange={(e) => setImportTable(e.target.value)} className={`${inputCls} w-44`} aria-label="Target table">
              <option value="">Target table…</option>
              {schema?.tables.map((t) => (
                <option key={t.name}>{t.name}</option>
              ))}
            </select>
          )}
          <Btn variant="primary" disabled={!canWrite} onClick={() => fileRef.current?.click()}>
            <Upload className="w-3.5 h-3.5" /> Choose File &amp; Import
          </Btn>
          <input ref={fileRef} type="file" className="hidden" accept=".sql,.csv,.xlsx,.json,.xml" onChange={(e) => void onImport(e.target.files?.[0])} />

          {schema?.tables[0] && (
            <div className="ml-auto flex items-center gap-1.5">
              <Download className="w-3.5 h-3.5 text-[var(--db-muted)]" />
              <span className="text-[11px] text-[var(--db-muted)]">Export {importTable || schema.tables[0].name}:</span>
              {['sql', 'csv', 'xlsx', 'json', 'xml', 'pdf'].map((f) => (
                <a
                  key={f}
                  href={api.dbExportUrl(profile.id, db, importTable || schema.tables[0].name, f)}
                  className="px-2 py-0.5 rounded border border-[var(--db-border)] text-[10px] font-mono hover:border-[var(--db-accent)]"
                  download
                >
                  {f.toUpperCase()}
                </a>
              ))}
            </div>
          )}
        </div>
      </section>

      {schedOpen && (
        <Modal title="Schedule Automated Backup" onClose={() => setSchedOpen(false)}>
          <div className="space-y-3">
            <label className="block text-[11px] text-[var(--db-muted)]">
              Cron Expression (UTC)
              <input value={cronExpr} onChange={(e) => setCronExpr(e.target.value)} className={`${inputCls} mt-1 font-mono`} />
            </label>
            <div className="flex justify-end gap-2">
              <Btn onClick={() => setSchedOpen(false)}>Cancel</Btn>
              <Btn variant="primary" onClick={() => void saveSchedule()}>
                <Plus className="w-3.5 h-3.5" /> Save Schedule
              </Btn>
            </div>
          </div>
        </Modal>
      )}

      {restoreTarget && (
        <Modal title="Restore Backup Wizard" onClose={() => setRestoreTarget(null)}>
          <div className="space-y-3">
            <p className="text-[12px] text-[var(--db-muted)]">
              Restore <span className="font-mono text-[var(--db-text)]">{restoreTarget.backup.fileName}</span> into target database:
            </p>
            <input
              value={restoreTarget.targetDB}
              onChange={(e) => setRestoreTarget({ ...restoreTarget, targetDB: e.target.value })}
              className={`${inputCls} font-mono`}
              aria-label="Target database name"
            />
            <div className="flex justify-end gap-2">
              <Btn onClick={() => setRestoreTarget(null)}>Cancel</Btn>
              <Btn variant="primary" onClick={() => void runRestore()}>
                <RotateCcw className="w-3.5 h-3.5" /> Restore Now
              </Btn>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
