import { useEffect, useState } from 'react';
import {
  ArrowUp,
  CheckCircle2,
  Database,
  FileText,
  Folder,
  Plus,
  RefreshCw,
  Save,
  Settings,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../api';
import type { S3Object, S3Profile } from '../types';

const PROVIDER_DEFAULTS: Record<string, { endpoint: string; region: string; usePathStyle: boolean }> = {
  aws: { endpoint: 'https://s3.us-east-1.amazonaws.com', region: 'us-east-1', usePathStyle: false },
  minio: { endpoint: 'http://127.0.0.1:9000', region: 'us-east-1', usePathStyle: true },
  r2: { endpoint: 'https://<account-id>.r2.cloudflarestorage.com', region: 'auto', usePathStyle: true },
  spaces: { endpoint: 'https://nyc3.digitaloceanspaces.com', region: 'nyc3', usePathStyle: false },
  custom: { endpoint: 'https://s3.example.com', region: 'us-east-1', usePathStyle: true },
};

export function S3App() {
  const [profiles, setProfiles] = useState<S3Profile[]>([]);
  const [activeId, setActiveId] = useState<string>('');
  const [prefix, setPrefix] = useState('');
  const [objects, setObjects] = useState<S3Object[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [content, setContent] = useState('');
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState('');
  const [showConfig, setShowConfig] = useState(false);

  // Config form state
  const [formId, setFormId] = useState('');
  const [name, setName] = useState('');
  const [provider, setProvider] = useState<S3Profile['provider']>('aws');
  const [endpoint, setEndpoint] = useState(PROVIDER_DEFAULTS.aws.endpoint);
  const [region, setRegion] = useState('us-east-1');
  const [bucket, setBucket] = useState('');
  const [accessKeyId, setAccessKeyId] = useState('');
  const [secretAccessKey, setSecretAccessKey] = useState('');
  const [usePathStyle, setUsePathStyle] = useState(false);

  const loadProfiles = async () => {
    const list = await api.listS3Profiles();
    setProfiles(list || []);
    if (list.length > 0 && !activeId) {
      setActiveId(list[0].id);
    }
  };

  useEffect(() => {
    void loadProfiles();
  }, []);

  const loadObjects = async (id: string, pfx: string) => {
    if (!id) return;
    setMsg('');
    try {
      const list = await api.listS3Objects(id, pfx);
      setObjects(list || []);
      setPrefix(pfx);
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  useEffect(() => {
    if (activeId) {
      setSelectedKey(null);
      setContent('');
      void loadObjects(activeId, '');
    }
  }, [activeId]);

  const openObject = async (obj: S3Object) => {
    if (obj.isDir) {
      void loadObjects(activeId, obj.key);
      return;
    }
    try {
      const res = await api.getS3Object(activeId, obj.key);
      setSelectedKey(obj.key);
      setContent(res.content);
      setDirty(false);
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  const saveObject = async () => {
    if (!selectedKey) return;
    await api.putS3Object(activeId, selectedKey, content);
    setDirty(false);
    setMsg(`Uploaded ${selectedKey}`);
    void loadObjects(activeId, prefix);
  };

  const uploadLocalFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeId) return;
    const text = await file.text();
    const key = prefix + file.name;
    await api.putS3Object(activeId, key, text);
    setMsg(`Uploaded ${key}`);
    void loadObjects(activeId, prefix);
  };

  const createNewObject = async () => {
    const fname = window.prompt('Object name (e.g. notes.txt):');
    if (!fname || !activeId) return;
    const key = prefix + fname.replace(/^\/+/, '');
    await api.putS3Object(activeId, key, '');
    setSelectedKey(key);
    setContent('');
    setDirty(false);
    void loadObjects(activeId, prefix);
  };

  const deleteObj = async (key: string) => {
    if (!window.confirm(`Delete s3 object ${key}?`)) return;
    await api.deleteS3Object(activeId, key);
    if (selectedKey === key) {
      setSelectedKey(null);
      setContent('');
    }
    void loadObjects(activeId, prefix);
  };

  const openConfigNew = () => {
    setFormId('');
    setName('');
    setProvider('aws');
    setEndpoint(PROVIDER_DEFAULTS.aws.endpoint);
    setRegion('us-east-1');
    setBucket('');
    setAccessKeyId('');
    setSecretAccessKey('');
    setUsePathStyle(false);
    setShowConfig(true);
  };

  const openConfigEdit = () => {
    const p = profiles.find((x) => x.id === activeId);
    if (!p) return;
    setFormId(p.id);
    setName(p.name);
    setProvider(p.provider);
    setEndpoint(p.endpoint);
    setRegion(p.region);
    setBucket(p.bucket);
    setAccessKeyId(p.accessKeyId);
    setSecretAccessKey('');
    setUsePathStyle(p.usePathStyle);
    setShowConfig(true);
  };

  const saveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const saved = await api.saveS3Profile({
        id: formId || undefined,
        name: name.trim(),
        provider,
        endpoint: endpoint.trim(),
        region: region.trim(),
        bucket: bucket.trim(),
        accessKeyId: accessKeyId.trim(),
        secretAccessKey: secretAccessKey || undefined,
        usePathStyle,
      });
      setShowConfig(false);
      await loadProfiles();
      setActiveId(saved.id);
      setMsg(`Saved S3 profile "${saved.name}" (encrypted at rest)`);
    } catch (err) {
      setMsg((err as Error).message);
    }
  };

  const testConn = async () => {
    if (!activeId) return;
    try {
      await api.testS3Profile(activeId);
      setMsg('S3 connection verified');
    } catch (err) {
      setMsg((err as Error).message);
    }
  };

  const goUp = () => {
    if (!prefix) return;
    const trimmed = prefix.replace(/\/+$/, '');
    const idx = trimmed.lastIndexOf('/');
    void loadObjects(activeId, idx >= 0 ? trimmed.slice(0, idx + 1) : '');
  };

  return (
    <div className="flex flex-col h-full text-xs">
      {/* Top S3 Toolbar */}
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-slate-800 bg-[#070b14]">
        <Database className="w-4 h-4 text-[#00d4ff]" />
        <select
          value={activeId}
          onChange={(e) => setActiveId(e.target.value)}
          className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-slate-100 focus:outline-none focus:border-[#367bf0]"
        >
          {profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.bucket})
            </option>
          ))}
        </select>

        <button onClick={openConfigNew} className="px-2 py-1 rounded bg-[#367bf0]/20 text-[#6ea8fe] hover:bg-[#367bf0]/30 flex items-center gap-1">
          <Plus className="w-3.5 h-3.5" /> New Bucket
        </button>
        <button onClick={openConfigEdit} className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200" title="Configure S3">
          <Settings className="w-3.5 h-3.5" />
        </button>
        <button onClick={() => void testConn()} className="px-2 py-1 rounded bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 flex items-center gap-1">
          <CheckCircle2 className="w-3.5 h-3.5" /> Test
        </button>

        <div className="flex-1" />

        <label className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer flex items-center gap-1">
          <Upload className="w-3.5 h-3.5" /> Upload
          <input type="file" className="hidden" onChange={(e) => void uploadLocalFile(e)} />
        </label>
        <button onClick={() => void createNewObject()} className="px-2.5 py-1 rounded bg-[#367bf0] text-white hover:bg-[#2563eb]">
          + Object
        </button>
      </div>

      {/* Prefix Breadcrumb */}
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-slate-800 bg-slate-900/50">
        <button onClick={goUp} className="p-1 rounded hover:bg-slate-800 text-slate-300" title="Parent Prefix">
          <ArrowUp className="w-3.5 h-3.5" />
        </button>
        <span className="font-mono text-slate-400">s3://{profiles.find((p) => p.id === activeId)?.bucket || '...'}/</span>
        <span className="font-mono text-[#6ea8fe] flex-1 truncate">{prefix}</span>
        <button onClick={() => void loadObjects(activeId, prefix)} className="p-1 rounded hover:bg-slate-800 text-slate-300">
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
      </div>

      {msg && <div className="px-3 py-1 bg-[#367bf0]/15 text-[#6ea8fe] border-b border-[#367bf0]/30">{msg}</div>}

      {showConfig ? (
        <form onSubmit={(e) => void saveConfig(e)} className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#0b111e]">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#6ea8fe]">{formId ? 'Edit S3 Configuration' : 'Add S3-Compatible Storage'}</h3>
            <button type="button" onClick={() => setShowConfig(false)} className="text-slate-400 hover:text-white">Cancel</button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-400 mb-1">Profile Name</label>
              <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="prod-backups" className="w-full bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 text-slate-100" />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Provider</label>
              <select
                value={provider}
                onChange={(e) => {
                  const p = e.target.value as S3Profile['provider'];
                  setProvider(p);
                  if (PROVIDER_DEFAULTS[p]) {
                    setEndpoint(PROVIDER_DEFAULTS[p].endpoint);
                    setRegion(PROVIDER_DEFAULTS[p].region);
                    setUsePathStyle(PROVIDER_DEFAULTS[p].usePathStyle);
                  }
                }}
                className="w-full bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 text-slate-100"
              >
                <option value="aws">Amazon S3</option>
                <option value="minio">MinIO</option>
                <option value="r2">Cloudflare R2</option>
                <option value="spaces">DigitalOcean Spaces</option>
                <option value="custom">Custom S3-Compatible</option>
              </select>
            </div>
            <div className="col-span-2">
              <label className="block text-slate-400 mb-1">Endpoint URL</label>
              <input required value={endpoint} onChange={(e) => setEndpoint(e.target.value)} className="w-full bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 font-mono text-slate-100" />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Bucket</label>
              <input required value={bucket} onChange={(e) => setBucket(e.target.value)} placeholder="my-server-backups" className="w-full bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 font-mono text-slate-100" />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Region</label>
              <input required value={region} onChange={(e) => setRegion(e.target.value)} className="w-full bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 font-mono text-slate-100" />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Access Key ID</label>
              <input required value={accessKeyId} onChange={(e) => setAccessKeyId(e.target.value)} className="w-full bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 font-mono text-slate-100" />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Secret Access Key {formId && '(leave blank to keep)'}</label>
              <input type="password" required={!formId} value={secretAccessKey} onChange={(e) => setSecretAccessKey(e.target.value)} className="w-full bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 font-mono text-slate-100" />
            </div>
          </div>
          <label className="flex items-center gap-2 text-slate-300">
            <input type="checkbox" checked={usePathStyle} onChange={(e) => setUsePathStyle(e.target.checked)} />
            Use Path-Style Addressing (required for MinIO / R2 / local S3)
          </label>
          <div className="flex justify-end gap-2 pt-2">
            {formId && (
              <button
                type="button"
                onClick={() => {
                  void api.deleteS3Profile(formId).then(() => {
                    setShowConfig(false);
                    setActiveId('');
                    void loadProfiles();
                  });
                }}
                className="px-3 py-1.5 rounded bg-rose-500/20 text-rose-300 hover:bg-rose-500/30"
              >
                Delete Profile
              </button>
            )}
            <button type="submit" className="px-4 py-1.5 rounded bg-[#367bf0] text-white font-semibold hover:bg-[#2563eb]">
              Save Encrypted Profile
            </button>
          </div>
        </form>
      ) : (
        <div className="flex-1 grid grid-cols-12 min-h-0">
          <div className="col-span-5 border-r border-slate-800 overflow-y-auto divide-y divide-slate-800/50">
            {objects.map((obj) => (
              <div
                key={obj.key}
                onClick={() => void openObject(obj)}
                className={`flex items-center justify-between px-3 py-2 cursor-pointer hover:bg-slate-800/60 ${
                  selectedKey === obj.key ? 'bg-[#367bf0]/15 text-[#6ea8fe]' : ''
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {obj.isDir ? <Folder className="w-4 h-4 text-amber-400 shrink-0" /> : <FileText className="w-4 h-4 text-[#00d4ff] shrink-0" />}
                  <span className="truncate font-mono">{obj.name}</span>
                </div>
                {!obj.isDir && (
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11px] text-slate-500 font-mono">{obj.size}B</span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void deleteObj(obj.key);
                      }}
                      className="p-1 text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            ))}
            {objects.length === 0 && <div className="p-4 text-slate-500">No objects under this prefix</div>}
          </div>

          <div className="col-span-7 flex flex-col min-h-0 bg-slate-950/70">
            {selectedKey ? (
              <>
                <div className="flex items-center justify-between px-3 py-1.5 border-b border-slate-800 bg-slate-900/40">
                  <span className="font-mono text-slate-300 truncate">{selectedKey}</span>
                  <button
                    onClick={() => void saveObject()}
                    disabled={!dirty}
                    className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#367bf0] text-white font-medium hover:bg-[#2563eb] disabled:opacity-40"
                  >
                    <Save className="w-3.5 h-3.5" /> Save to S3
                  </button>
                </div>
                <textarea
                  value={content}
                  onChange={(e) => {
                    setContent(e.target.value);
                    setDirty(true);
                  }}
                  spellCheck={false}
                  className="flex-1 p-3 bg-transparent font-mono text-slate-200 focus:outline-none resize-none"
                />
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center text-slate-500">
                Select an S3 object to inspect or edit
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
