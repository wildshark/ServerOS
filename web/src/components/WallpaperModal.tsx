import { useState } from 'react';
import { Image, RotateCcw, Upload, X } from 'lucide-react';

export interface WallpaperConfig {
  preset: 'kali-blue' | 'kali-crimson' | 'matrix' | 'aurora' | 'obsidian' | 'custom';
  customUrl: string;
  showDragon: boolean;
  dimOpacity: number; // 0..80
}

export type TaskbarPosition = 'bottom' | 'left' | 'right';

export interface TaskbarConfig {
  position: TaskbarPosition;
  autoHide: boolean;
}

export const DEFAULT_TASKBAR: TaskbarConfig = {
  position: 'bottom',
  autoHide: false,
};

export const DEFAULT_WALLPAPER: WallpaperConfig = {
  preset: 'custom',
  customUrl: '/wallpaper2.jpg',
  showDragon: false,
  dimOpacity: 20,
};

export const WALLPAPER_PRESETS: {
  id: WallpaperConfig['preset'];
  label: string;
  previewClass: string;
}[] = [
  { id: 'kali-blue', label: 'Kali Blue Grid', previewClass: 'bg-gradient-to-br from-[#070b14] via-[#0c1a36] to-[#070b14]' },
  { id: 'kali-crimson', label: 'Kali Crimson', previewClass: 'bg-gradient-to-br from-[#0d070c] via-[#310b1c] to-[#08070b]' },
  { id: 'matrix', label: 'Matrix Emerald', previewClass: 'bg-gradient-to-br from-[#040d08] via-[#072919] to-[#040a07]' },
  { id: 'aurora', label: 'Midnight Aurora', previewClass: 'bg-gradient-to-br from-[#090d1f] via-[#132a4a] to-[#0b1f2e]' },
  { id: 'obsidian', label: 'Matte Obsidian', previewClass: 'bg-[#0b0f17]' },
];

export function WallpaperModal({
  config,
  taskbar,
  onChange,
  onChangeTaskbar,
  onResetIcons,
  onClose,
}: {
  config: WallpaperConfig;
  taskbar: TaskbarConfig;
  onChange: (next: WallpaperConfig) => void;
  onChangeTaskbar: (next: TaskbarConfig) => void;
  onResetIcons: () => void;
  onClose: () => void;
}) {
  const [urlInput, setUrlInput] = useState(config.customUrl);
  const [err, setErr] = useState('');

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      setErr('Image must be under 4 MB for local storage persistence.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setErr('');
        setUrlInput(reader.result);
        onChange({ ...config, preset: 'custom', customUrl: reader.result });
      }
    };
    reader.readAsDataURL(file);
  };

  const applyCustomUrl = () => {
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    if (!trimmed.startsWith('https://') && !trimmed.startsWith('http://') && !trimmed.startsWith('data:image/') && !trimmed.startsWith('/')) {
      setErr('URL must start with https://, http://, data:image/, or /');
      return;
    }
    setErr('');
    onChange({ ...config, preset: 'custom', customUrl: trimmed });
  };

  return (
    <div className="fixed inset-0 z-[9600] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl bg-[#0b111e] border border-[#367bf0]/40 shadow-2xl overflow-hidden text-xs"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 bg-[#070b14]">
          <div className="flex items-center gap-2 font-semibold text-[#6ea8fe]">
            <Image className="w-4 h-4" />
            <span>Desktop Wallpaper &amp; Layout</span>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div>
            <div className="text-slate-300 font-medium mb-2">Built-in Kali Presets</div>
            <div className="grid grid-cols-5 gap-2">
              {WALLPAPER_PRESETS.map((p) => (
                <button
                  key={p.id}
                  onClick={() => onChange({ ...config, preset: p.id })}
                  className={`flex flex-col items-center gap-1.5 p-1.5 rounded-lg border transition ${
                    config.preset === p.id
                      ? 'border-[#367bf0] bg-[#367bf0]/15'
                      : 'border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className={`w-full h-10 rounded ${p.previewClass} border border-slate-700/60`} />
                  <span className="text-[10px] text-slate-300 truncate w-full text-center">{p.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-800">
            <div className="text-slate-300 font-medium">Custom Wallpaper Image</div>
            <div className="flex gap-2">
              <input
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://example.com/wallpaper.jpg"
                className="flex-1 bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 font-mono text-slate-200 focus:outline-none focus:border-[#367bf0]"
              />
              <button
                onClick={applyCustomUrl}
                className="px-3 py-1.5 rounded bg-[#367bf0] text-white font-medium hover:bg-[#2563eb]"
              >
                Apply URL
              </button>
              <label className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer flex items-center gap-1">
                <Upload className="w-3.5 h-3.5" /> Upload
                <input type="file" accept="image/*" className="hidden" onChange={handleFileUpload} />
              </label>
            </div>
            {err && <div className="text-rose-400">{err}</div>}
          </div>

          <div className="grid grid-cols-2 gap-4 pt-2 border-t border-slate-800 items-center">
            <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={config.showDragon}
                onChange={(e) => onChange({ ...config, showDragon: e.target.checked })}
              />
              Show Kali Dragon Watermark
            </label>

            <div>
              <div className="flex justify-between text-slate-400 mb-1">
                <span>Background Dim</span>
                <span>{config.dimOpacity}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={80}
                value={config.dimOpacity}
                onChange={(e) => onChange({ ...config, dimOpacity: Number(e.target.value) })}
                className="w-full accent-[#367bf0]"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-slate-800 space-y-2.5">
            <div className="text-slate-300 font-medium">Taskbar / Dock Position &amp; Auto-Hide</div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                {(['bottom', 'left', 'right'] as TaskbarPosition[]).map((pos) => (
                  <button
                    key={pos}
                    type="button"
                    onClick={() => onChangeTaskbar({ ...taskbar, position: pos })}
                    className={`px-3 py-1.5 rounded-lg capitalize border transition ${
                      taskbar.position === pos
                        ? 'bg-[#367bf0]/25 border-[#367bf0] text-[#6ea8fe] font-semibold'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {pos}
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={taskbar.autoHide}
                  onChange={(e) => onChangeTaskbar({ ...taskbar, autoHide: e.target.checked })}
                />
                Auto-hide Taskbar
              </label>
            </div>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-800">
            <button
              onClick={onResetIcons}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset Desktop Icon Positions
            </button>
            <button
              onClick={onClose}
              className="px-4 py-1.5 rounded bg-[#367bf0] text-white font-semibold hover:bg-[#2563eb]"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
