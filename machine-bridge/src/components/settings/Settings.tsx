import React, { useState } from 'react';
import { Settings as SettingsIcon, Radio, RotateCcw, Monitor, Info, Server } from 'lucide-react';
import { useProfileStore } from '../../store/useProfileStore';
import { cn } from '../../lib/utils';
import { toast } from 'sonner';

const Settings: React.FC = () => {
  const {
    wsPort,
    autoDispatch,
    targetRowBehavior,
    startWithWindows,
    setWsPort,
    setAutoDispatch,
    setTargetRowBehavior,
    setStartWithWindows,
  } = useProfileStore();

  const [portInput, setPortInput] = useState(String(wsPort));

  const handleSavePort = () => {
    const p = parseInt(portInput);
    if (isNaN(p) || p < 1024 || p > 65535) {
      toast.error('Port must be between 1024 and 65535');
      return;
    }
    setWsPort(p);
    toast.success('WebSocket port updated. Restart the server to apply.');
  };

  const handleRestartServer = () => {
    const ipc = (window as any).electronAPI;
    if (ipc) {
      ipc.invoke('ws:restart', { port: wsPort });
      toast.success(`WebSocket server restarting on port ${wsPort}`);
    } else {
      toast.info('Running in browser mode — WebSocket server not available');
    }
  };

  const toggleStartWithWindows = (val: boolean) => {
    setStartWithWindows(val);
    const ipc = (window as any).electronAPI;
    if (ipc) {
      ipc.invoke('app:set-startup', { enabled: val });
    }
    toast.success(val ? 'App will start with Windows' : 'Startup disabled');
  };

  return (
    <div className="w-full max-w-4xl mx-auto space-y-6">
      {/* WebSocket Server */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs">
        <div className="px-6 py-4.5 border-b border-slate-200 flex items-center gap-3 bg-slate-50/50">
          <div className="p-2.5 bg-blue-50 text-[#003a70] rounded-lg">
            <Server className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">WebSocket Server Configuration</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Local server that injects readings into the Advent Testing Panel
            </p>
          </div>
        </div>

        <div className="px-5 py-5 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#1a1a1a] mb-1">
              Server Port
            </label>
            <p className="text-xs text-[#64748b] mb-2">
              The Advent Testing Panel connects to <code className="bg-gray-100 px-1 rounded">ws://localhost:{wsPort}</code>
            </p>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1024}
                max={65535}
                value={portInput}
                onChange={(e) => setPortInput(e.target.value)}
                className="w-32 px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#003a70]/20 focus:border-[#003a70]/50"
              />
              <button
                onClick={handleSavePort}
                className="px-4 py-2 text-sm font-medium text-[#003a70] border border-[#003a70]/20 rounded-lg hover:bg-[#003a70]/5 transition-colors"
              >
                Save Port
              </button>
              <button
                onClick={handleRestartServer}
                className="flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-[#003a70] text-white rounded-lg hover:bg-[#003a70]/90 transition-colors"
              >
                <RotateCcw className="h-4 w-4" />
                Restart Server
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Dispatch Behavior */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm">
        <div className="px-5 py-4 border-b border-gray-200 flex items-center gap-3">
          <div className="p-2 bg-[#003a70]/5 rounded-lg">
            <Radio className="h-4 w-4 text-[#003a70]" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[#1a1a1a]">Dispatch Behavior</h2>
            <p className="text-xs text-[#64748b] mt-0.5">
              How readings are sent to the Advent Testing Panel
            </p>
          </div>
        </div>

        <div className="px-5 py-5 space-y-5">
          {/* Auto-dispatch toggle */}
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm font-medium text-[#1a1a1a]">Auto-dispatch readings</div>
              <div className="text-xs text-[#64748b] mt-0.5">
                Automatically inject readings into the active Advent form when received
              </div>
            </div>
            <button
              onClick={() => setAutoDispatch(!autoDispatch)}
              className={cn(
                'relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none',
                autoDispatch ? 'bg-[#003a70]' : 'bg-gray-200'
              )}
            >
              <span
                className={cn(
                  'pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow transform transition-transform duration-200 ease-in-out',
                  autoDispatch ? 'translate-x-5' : 'translate-x-0'
                )}
              />
            </button>
          </div>

          {/* Target row behavior */}
          <div>
            <div className="text-sm font-medium text-[#1a1a1a] mb-1">Target Row</div>
            <div className="text-xs text-[#64748b] mb-3">
              Which row in the form to populate when dispatching
            </div>
            <div className="flex gap-3">
              {[
                { value: 'active' as const, label: 'Active / Selected Row', desc: 'Fill the currently highlighted row' },
                { value: 'next-empty' as const, label: 'Next Empty Row', desc: 'Find the first blank row and fill it' },
              ].map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => setTargetRowBehavior(opt.value)}
                  className={cn(
                    'flex-1 text-left px-4 py-3 rounded-xl border-2 transition-all',
                    targetRowBehavior === opt.value
                      ? 'border-[#003a70] bg-[#003a70]/5'
                      : 'border-gray-200 hover:border-[#003a70]/30'
                  )}
                >
                  <div
                    className={cn(
                      'text-xs font-semibold',
                      targetRowBehavior === opt.value ? 'text-[#003a70]' : 'text-[#1a1a1a]'
                    )}
                  >
                    {opt.label}
                  </div>
                  <div className="text-[11px] text-[#64748b] mt-0.5">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Startup behavior */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm">
        <div className="px-5 py-4 border-b border-gray-200 flex items-center gap-3">
          <div className="p-2 bg-[#003a70]/5 rounded-lg">
            <Monitor className="h-4 w-4 text-[#003a70]" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[#1a1a1a]">Startup</h2>
            <p className="text-xs text-[#64748b] mt-0.5">System startup and launch options</p>
          </div>
        </div>

        <div className="px-5 py-5">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm font-medium text-[#1a1a1a]">Start with Windows</div>
              <div className="text-xs text-[#64748b] mt-0.5">
                Launch Machine Link Studio automatically when Windows starts
              </div>
            </div>
            <button
              onClick={() => toggleStartWithWindows(!startWithWindows)}
              className={cn(
                'relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none',
                startWithWindows ? 'bg-[#003a70]' : 'bg-gray-200'
              )}
            >
              <span
                className={cn(
                  'pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow transform transition-transform duration-200 ease-in-out',
                  startWithWindows ? 'translate-x-5' : 'translate-x-0'
                )}
              />
            </button>
          </div>
        </div>
      </div>

      {/* About */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm">
        <div className="px-5 py-4 border-b border-gray-200 flex items-center gap-3">
          <div className="p-2 bg-[#003a70]/5 rounded-lg">
            <Info className="h-4 w-4 text-[#003a70]" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[#1a1a1a]">About</h2>
          </div>
        </div>

        <div className="px-5 py-5 space-y-3">
          <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
            <div className="text-[#64748b]">Application</div>
            <div className="font-medium text-[#1a1a1a]">Advent Machine Link Studio</div>
            <div className="text-[#64748b]">Version</div>
            <div className="font-medium text-[#1a1a1a]">1.0.0</div>
            <div className="text-[#64748b]">Publisher</div>
            <div className="font-medium text-[#1a1a1a]">Advent Engineers</div>
            <div className="text-[#64748b]">WebSocket Protocol</div>
            <div className="font-mono text-xs text-[#1a1a1a] bg-gray-100 px-2 py-0.5 rounded w-fit">
              ws://localhost:{wsPort}
            </div>
          </div>
          <div className="pt-2 border-t border-gray-100 text-xs text-[#64748b] leading-relaxed">
            Universal transformer testing machine integration bridge. Captures readings from physical
            compatible testing hardware via Serial COM, File Watcher, or ASCII TCP Stream, then
            auto-injects readings into the active Advent Testing Panel form.
          </div>
        </div>
      </div>
    </div>
  );
};

export default Settings;
