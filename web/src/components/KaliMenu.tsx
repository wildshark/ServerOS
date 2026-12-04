import { useState } from 'react';
import { ChevronRight, Info, Search } from 'lucide-react';
import { APP_MAP } from './AppRegistry';
import type { AppId, HelpTopic } from '../types';

export function KaliDragonLogo({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
      <path
        d="M52 14c-6-4-14-3-20 1-5 3-9 8-12 13-3-3-7-4-11-3 4 3 6 7 5 11-2 2-5 3-8 3 5 4 11 4 16 1 2 4 6 7 11 8-2 3-6 5-10 5 7 4 16 3 22-3 5-5 7-12 5-19 2-2 5-3 8-3-3-4-4-9-6-14z"
        fill="currentColor"
        fillOpacity="0.9"
      />
      <path
        d="M27 25c3-4 8-7 13-7-2 3-2 6 0 9-4 0-9 2-12 5-1-2-1-5-1-7z"
        fill="#070b14"
      />
    </svg>
  );
}

const KALI_CATEGORIES: { id: string; label: string; apps: AppId[] }[] = [
  { id: '01', label: '01 · Shell & Files', apps: ['terminal', 'wsl', 'files', 'notepad', 'packages'] },
  { id: '02', label: '02 · Services & Docker', apps: ['services', 'docker', 'cron'] },
  { id: '03', label: '03 · Network & Web', apps: ['ports', 'traffic', 'browser', 'nginx'] },
  { id: '04', label: '04 · Security & Forensics', apps: ['security', 'sshkeys', 'logs'] },
  { id: '05', label: '05 · System & Dev', apps: ['servers', 'tasks', 'vscode', 'vscodeweb', 'dbmanager', 'disk', 's3', 'git'] },
  { id: '06', label: '06 · MCP & AI CLIs', apps: ['mcp', 'dockersandbox'] },
];

const HELP_ENTRY = {
  id: 'about' as HelpTopic,
  label: 'Help & Settings',
  description: 'About Zuno, Shortcut Keys, Check for Updates & Settings',
  searchTerms: 'help about shortcut keys check update settings version preferences',
  icon: Info,
  color: 'text-sky-400',
};

export function KaliApplicationsMenu({
  onLaunch,
  onOpenHelp,
  onClose,
}: {
  onLaunch: (id: AppId) => void;
  onOpenHelp: (topic: HelpTopic) => void;
  onClose: () => void;
}) {
  const [activeCat, setActiveCat] = useState<string>('01');
  const [query, setQuery] = useState('');

  const q = query.trim().toLowerCase();
  const filteredApps = q
    ? Object.values(APP_MAP).filter(
        (a) => a.title.toLowerCase().includes(q) || a.description.toLowerCase().includes(q)
      )
    : null;
  const showFilteredHelp = Boolean(
    q && (HELP_ENTRY.label.toLowerCase().includes(q) || HELP_ENTRY.searchTerms.includes(q))
  );

  const isHelpCat = activeCat === 'help';
  const currentCat = KALI_CATEGORIES.find((c) => c.id === activeCat) || KALI_CATEGORIES[0];

  return (
    <div
      className="fixed inset-0 z-[9500]"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="fixed top-10 left-2 w-[460px] max-w-[95vw] rounded-xl bg-[#0b111e]/95 backdrop-blur-xl border border-[#367bf0]/40 shadow-2xl shadow-black/80 overflow-hidden text-xs"
      >
        <div className="flex items-center gap-2 px-3 py-2.5 border-b border-slate-800/90 bg-[#070b14]/90">
          <KaliDragonLogo className="w-4 h-4 text-[#367bf0]" />
          <Search className="w-3.5 h-3.5 text-slate-400" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Zuno tools..."
            className="flex-1 bg-transparent text-slate-100 focus:outline-none placeholder:text-slate-500"
          />
        </div>

        {filteredApps ? (
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-800/50 p-1.5">
            {filteredApps.map((app) => {
              const Icon = app.icon;
              return (
                <button
                  key={app.id}
                  onClick={() => {
                    onLaunch(app.id);
                    onClose();
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-[#367bf0]/20 text-left"
                >
                  <Icon className={`w-4 h-4 ${app.color}`} />
                  <div>
                    <div className="font-medium text-slate-100">{app.title}</div>
                    <div className="text-[11px] text-slate-400">{app.description}</div>
                  </div>
                </button>
              );
            })}
            {showFilteredHelp && (
              <button
                onClick={() => {
                  onOpenHelp(HELP_ENTRY.id);
                  onClose();
                }}
                className="w-full flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-[#367bf0]/20 text-left"
              >
                <Info className={`w-4 h-4 ${HELP_ENTRY.color}`} />
                <div>
                  <div className="font-medium text-slate-100">{HELP_ENTRY.label}</div>
                  <div className="text-[11px] text-slate-400">{HELP_ENTRY.description}</div>
                </div>
              </button>
            )}
            {filteredApps.length === 0 && !showFilteredHelp && (
              <div className="p-4 text-slate-500 text-center">No matching tools</div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-12 min-h-[260px]">
            <div className="col-span-5 border-r border-slate-800/80 bg-[#080d18] p-1.5 space-y-0.5">
              {KALI_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  onMouseEnter={() => setActiveCat(cat.id)}
                  onClick={() => setActiveCat(cat.id)}
                  className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-left transition ${
                    activeCat === cat.id
                      ? 'bg-[#367bf0]/25 text-[#6ea8fe] border border-[#367bf0]/40'
                      : 'text-slate-300 hover:bg-slate-800/60'
                  }`}
                >
                  <span className="font-medium truncate">{cat.label}</span>
                  <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-60" />
                </button>
              ))}
              <div className="pt-1 mt-1 border-t border-slate-800/80">
                <button
                  onMouseEnter={() => setActiveCat('help')}
                  onClick={() => {
                    onOpenHelp(HELP_ENTRY.id);
                    onClose();
                  }}
                  className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-left transition ${
                    isHelpCat
                      ? 'bg-[#367bf0]/25 text-[#6ea8fe] border border-[#367bf0]/40'
                      : 'text-slate-300 hover:bg-slate-800/60'
                  }`}
                >
                  <span className="font-medium truncate">Help &amp; Settings</span>
                  <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-60" />
                </button>
              </div>
            </div>
            <div className="col-span-7 p-2 space-y-1">
              {isHelpCat
                ? (
                    <button
                      onClick={() => {
                        onOpenHelp(HELP_ENTRY.id);
                        onClose();
                      }}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2.5 rounded-lg hover:bg-[#367bf0]/20 text-left transition"
                    >
                      <Info className={`w-4 h-4 ${HELP_ENTRY.color} shrink-0`} />
                      <div className="min-w-0">
                        <div className="font-medium text-slate-100">{HELP_ENTRY.label}</div>
                        <div className="text-[11px] text-slate-400">{HELP_ENTRY.description}</div>
                      </div>
                    </button>
                  )
                : currentCat.apps.map((appId) => {
                    const app = APP_MAP[appId];
                    const Icon = app.icon;
                    return (
                      <button
                        key={app.id}
                        onClick={() => {
                          onLaunch(app.id);
                          onClose();
                        }}
                        className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-[#367bf0]/20 text-left transition"
                      >
                        <Icon className={`w-4 h-4 ${app.color} shrink-0`} />
                        <div className="min-w-0">
                          <div className="font-medium text-slate-100">{app.title}</div>
                          <div className="text-[11px] text-slate-400 truncate">{app.description}</div>
                        </div>
                      </button>
                    );
                  })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
