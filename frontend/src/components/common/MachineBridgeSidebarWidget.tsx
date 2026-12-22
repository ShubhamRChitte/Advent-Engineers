import { formatTime } from '@/utils/formatDate';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger } from '../ui/dialog';
import React from 'react';
import { useMachineBridge, MACHINE_BRIDGE_ENABLED } from '@/utils/useMachineBridge';
import { Radio, CheckCircle2, RefreshCw } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';

export function MachineBridgeSidebarWidget() {
  const { isConnected, activeProfile, lastReadingTime, autoFillEnabled, setAutoFillEnabled, reconnect } = useMachineBridge({
    targetForm: 'ALL',
  });

  if (!MACHINE_BRIDGE_ENABLED) return null;
  return (
    <TooltipProvider>
      <Tooltip delayDuration={300}>
        <TooltipTrigger asChild>
          <div
            className={`w-full p-3 rounded-xl border transition-all text-xs select-none ${
              isConnected
                ? 'bg-emerald-50/90 border-emerald-300 text-emerald-950 shadow-xs'
                : 'bg-slate-50 border-slate-200 text-slate-600'
            }`}
          >
            {/* Top row: Status dot + Title + Port */}
            <div className="flex items-center justify-between gap-1.5 mb-1.5">
              <div className="flex items-center gap-2 min-w-0">
                <span className="relative flex h-2.5 w-2.5 shrink-0">
                  {isConnected && (
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  )}
                  <span
                    className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                      isConnected ? 'bg-emerald-500' : 'bg-slate-400'
                    }`}
                  />
                </span>
                <span className="font-bold text-slate-900 truncate tracking-tight">
                  {isConnected ? 'Bridge Online' : 'Bridge Offline'}
                </span>
              </div>
              <Dialog>
                <DialogTrigger asChild><button type="button" className="text-xs underline" aria-label="Connection settings">Settings</button></DialogTrigger>
                <DialogContent>
                  <DialogHeader><DialogTitle>Connection settings</DialogTitle><DialogDescription>Machine reading capture on this computer.</DialogDescription></DialogHeader>
                  <p>{isConnected ? 'Connected to Machine Link Studio.' : 'Manual entry is active. Start Advent Machine Link Studio to capture machine readings.'}</p>
                  <p>Local bridge endpoint: <code>http://127.0.0.1:9876</code></p>
                  <p>Keep Machine Link Studio running and check the selected serial port or import source there.</p>
                  <button type="button" onClick={reconnect} className="text-blue-700 underline">Retry connection</button>
                </DialogContent>
              </Dialog>
            </div>

            {/* Bottom row: Profile/Subtext + Toggle */}
            <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/60">
              <span
                className="text-[11px] text-slate-600 truncate font-medium flex-1"
                title={isConnected ? (activeProfile || 'Ready for test readings') : 'Manual keyboard entry active'}
              >
                {isConnected
                  ? activeProfile ? activeProfile : 'Ready for readings'
                  : 'Manual entry active'}
              </span>
              {isConnected ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setAutoFillEnabled(!autoFillEnabled);
                  }}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 transition-colors ${
                    autoFillEnabled
                      ? 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-2xs'
                      : 'bg-amber-100 text-amber-800 hover:bg-amber-200'
                  }`}
                  title={autoFillEnabled ? 'Auto-injection active' : 'Auto-injection paused'}
                >
                  {autoFillEnabled ? 'AUTO ON' : 'PAUSED'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    reconnect();
                  }}
                  className="px-2 py-0.5 rounded text-[10px] font-bold shrink-0 transition-colors bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 hover:border-slate-400 flex items-center gap-1 shadow-2xs"
                  title="Check if Machine Link Studio is started on port 9876"
                >
                  <RefreshCw className="w-2.5 h-2.5 text-slate-500" />
                  Retry
                </button>
              )}
            </div>
          </div>
        </TooltipTrigger>
        <TooltipContent side="right" className="max-w-xs text-xs">
          <p className="font-semibold text-slate-900">
            {isConnected ? 'Hardware Bridge Connected' : 'Hardware Bridge Offline'}
          </p>
          <p className="text-slate-600 mt-0.5">
            {isConnected
              ? 'Compatible serial, CSV/TXT exports, and ASCII TCP streams send readings into test forms.'
              : 'Launch "Advent Machine Link Studio" on this PC to enable automated machine reading capture. Manual keyboard entry is fully available.'}
          </p>
          {lastReadingTime && (
            <p className="text-[10px] text-slate-400 mt-1">
              Last reading received: {formatTime(lastReadingTime)}
            </p>
          )}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
