import { useCallback, useEffect, useState } from 'react';
import { Plus, RefreshCw, Shield, Trash2, Users } from 'lucide-react';
import { api } from '../../api';
import type { DBPrivilegeRule, DBUser } from '../../types';
import { Btn, Empty, IDENT_RE, Modal, Spinner, errMsg, inputCls, notify, useDB } from './shared';

const PRIV_OPTIONS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'ALTER', 'DROP', 'INDEX', 'EXECUTE', 'ALL PRIVILEGES'];

const emptyUser = (): DBUser => ({
  username: '',
  host: '%',
  role: 'readwrite',
  superuser: false,
  privileges: [{ level: 'database', database: '', privileges: ['SELECT'] }],
});

export function UsersPanel() {
  const { profile, db, schema, isAdmin, requestMFA } = useDB();
  const [users, setUsers] = useState<DBUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [draft, setDraft] = useState<DBUser>(emptyUser);
  const [password, setPassword] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setUsers(await api.dbUsers(profile.id));
    } catch (e) {
      notify(errMsg(e), 'error');
    } finally {
      setLoading(false);
    }
  }, [profile.id]);

  useEffect(() => {
    void load();
  }, [load]);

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

  const saveUser = async () => {
    if (!IDENT_RE.test(draft.username)) {
      notify('Invalid username', 'error');
      return;
    }
    try {
      await withMFA((mfaCode) => api.dbUserAction(profile.id, { action: 'upsert', user: draft, password, mfaCode }));
      notify(`Saved user ${draft.username}`, 'success');
      setModalOpen(false);
      setPassword('');
      void load();
    } catch (e) {
      notify(errMsg(e), 'error');
    }
  };

  const deleteUser = async (username: string) => {
    if (!window.confirm(`Delete database user "${username}"?`)) return;
    try {
      await withMFA((mfaCode) => api.dbUserAction(profile.id, { action: 'delete', username, mfaCode }));
      notify(`Deleted user ${username}`, 'success');
      void load();
    } catch (e) {
      notify(errMsg(e), 'error');
    }
  };

  const setRule = (i: number, patch: Partial<DBPrivilegeRule>) =>
    setDraft((u) => ({ ...u, privileges: u.privileges.map((r, idx) => (idx === i ? { ...r, ...patch } : r)) }));

  const togglePriv = (i: number, p: string) => {
    const cur = draft.privileges[i].privileges || [];
    const next = cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p];
    setRule(i, { privileges: next });
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center gap-2 p-2 border-b border-[var(--db-border)] bg-[var(--db-panel)]">
        <Users className="w-4 h-4 text-[var(--db-accent)]" />
        <span className="text-[12px] font-semibold">Users, Roles &amp; Granular Privileges</span>
        <div className="ml-auto flex gap-1.5">
          <Btn onClick={() => void load()}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </Btn>
          <Btn
            variant="primary"
            disabled={!isAdmin}
            onClick={() => {
              setDraft({ ...emptyUser(), privileges: [{ level: 'database', database: db, privileges: ['SELECT'] }] });
              setPassword('');
              setModalOpen(true);
            }}
          >
            <Plus className="w-3.5 h-3.5" /> Add User / Role
          </Btn>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-auto p-3 bg-[var(--db-bg)] space-y-2">
        {loading && !users.length ? (
          <Spinner label="Loading database users…" />
        ) : !users.length ? (
          <Empty>No database users configured.</Empty>
        ) : (
          users.map((u) => (
            <div key={u.username} className="p-3 rounded border border-[var(--db-border)] bg-[var(--db-panel)]">
              <div className="flex items-center gap-2">
                <span className="font-mono font-semibold text-[13px]">{u.username}</span>
                {u.host && <span className="text-[11px] text-[var(--db-muted)] font-mono">@{u.host}</span>}
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--db-panel2)]">{u.role}</span>
                {u.superuser && (
                  <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-500">
                    <Shield className="w-3 h-3" /> Superuser
                  </span>
                )}
                <div className="ml-auto flex gap-1.5">
                  <Btn
                    disabled={!isAdmin}
                    onClick={() => {
                      setDraft(JSON.parse(JSON.stringify(u)));
                      setPassword('');
                      setModalOpen(true);
                    }}
                  >
                    Edit Privileges
                  </Btn>
                  <Btn disabled={!isAdmin} variant="danger" onClick={() => void deleteUser(u.username)}>
                    <Trash2 className="w-3.5 h-3.5" />
                  </Btn>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {u.privileges.map((r, idx) => (
                  <div key={idx} className="text-[10px] font-mono px-2 py-1 rounded border border-[var(--db-border)] bg-[var(--db-panel2)]">
                    <span className="uppercase text-[var(--db-accent)] mr-1">{r.level}</span>
                    <span>{[r.database, r.table, r.column].filter(Boolean).join('.') || '*'}</span>
                    <span className="text-[var(--db-muted)]"> → {r.privileges.join(', ')}</span>
                  </div>
                ))}
              </div>
            </div>
          ))
        )}
      </div>

      {modalOpen && (
        <Modal title="User &amp; Permission Grants (Global / Database / Table / Column)" onClose={() => setModalOpen(false)} wide>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3">
            <label className="text-[11px] text-[var(--db-muted)]">
              Username
              <input value={draft.username} onChange={(e) => setDraft({ ...draft, username: e.target.value })} className={`${inputCls} mt-1 font-mono`} />
            </label>
            <label className="text-[11px] text-[var(--db-muted)]">
              Host / CIDR
              <input value={draft.host || '%'} onChange={(e) => setDraft({ ...draft, host: e.target.value })} className={`${inputCls} mt-1 font-mono`} />
            </label>
            <label className="text-[11px] text-[var(--db-muted)]">
              Role
              <input value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value })} className={`${inputCls} mt-1`} />
            </label>
            <label className="text-[11px] text-[var(--db-muted)]">
              Password (optional)
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} className={`${inputCls} mt-1`} placeholder="••••••••" />
            </label>
          </div>
          <label className="flex items-center gap-2 text-[11px] mb-3">
            <input type="checkbox" checked={draft.superuser} onChange={(e) => setDraft({ ...draft, superuser: e.target.checked })} /> Superuser / DBA Role
          </label>

          <div className="space-y-2">
            <div className="text-[11px] font-semibold">Privilege Grants</div>
            {draft.privileges.map((r, i) => (
              <div key={i} className="p-2.5 rounded border border-[var(--db-border)] bg-[var(--db-panel2)] space-y-2">
                <div className="grid grid-cols-4 gap-2">
                  <select value={r.level} onChange={(e) => setRule(i, { level: e.target.value as DBPrivilegeRule['level'] })} className={inputCls} aria-label="Privilege level">
                    <option value="global">Global</option>
                    <option value="database">Database</option>
                    <option value="table">Table</option>
                    <option value="column">Column</option>
                  </select>
                  {r.level !== 'global' && (
                    <input value={r.database || ''} onChange={(e) => setRule(i, { database: e.target.value })} className={inputCls} placeholder="database" />
                  )}
                  {(r.level === 'table' || r.level === 'column') && (
                    <select value={r.table || ''} onChange={(e) => setRule(i, { table: e.target.value })} className={inputCls}>
                      <option value="">table…</option>
                      {schema?.tables.map((t) => (
                        <option key={t.name}>{t.name}</option>
                      ))}
                    </select>
                  )}
                  {r.level === 'column' && (
                    <input value={r.column || ''} onChange={(e) => setRule(i, { column: e.target.value })} className={inputCls} placeholder="column" />
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {PRIV_OPTIONS.map((p) => {
                    const active = (r.privileges || []).includes(p);
                    return (
                      <button
                        type="button"
                        key={p}
                        onClick={() => togglePriv(i, p)}
                        className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                          active ? 'bg-[var(--db-accent)] border-[var(--db-accent)] text-white' : 'border-[var(--db-border)] text-[var(--db-muted)]'
                        }`}
                      >
                        {p}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <Btn onClick={() => setDraft((u) => ({ ...u, privileges: [...u.privileges, { level: 'table', database: db, privileges: ['SELECT'] }] }))}>
              <Plus className="w-3.5 h-3.5" /> Add Privilege Rule
            </Btn>
          </div>
          <div className="flex justify-end gap-2 mt-4">
            <Btn onClick={() => setModalOpen(false)}>Cancel</Btn>
            <Btn variant="primary" onClick={() => void saveUser()}>
              Save User &amp; Grants
            </Btn>
          </div>
        </Modal>
      )}
    </div>
  );
}
