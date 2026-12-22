import { MACHINE_BRIDGE_ENABLED } from '@/utils/useMachineBridge';
import { formatTime } from '@/utils/formatDate';
import React from 'react';
import { Radio, Unplug, CheckCircle2, Zap } from 'lucide-react';
import { Switch } from '../ui/switch';
import { Badge } from '../ui/badge';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '../ui/tooltip';

interface MachineBridgeStatusProps {
  isConnected: boolean;
  activeProfile?: string | null;
  autoFillEnabled: boolean;
  onToggleAutoFill: (val: boolean) => void;
  lastReadingTime?: Date | null;
  compact?: boolean;
}

export function MachineBridgeStatus({
  isConnected,
  activeProfile,
  autoFillEnabled,
  onToggleAutoFill,
  lastReadingTime,
  compact = false,
}: MachineBridgeStatusProps) {
  if (!MACHINE_BRIDGE_ENABLED) return <span className="text-xs text-slate-500">Manual entry</span>;
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>
          <div
            className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-md border text-xs transition-colors ${
              isConnected
                ? 'bg-emerald-50/80 border-emerald-200 text-emerald-900'
                : 'bg-slate-50 border-slate-200 text-slate-500'
            }`}
          >
            {isConnected ? (
              <>
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                </span>
                <Radio className="w-3.5 h-3.5 text-emerald-600" />
                <span className="font-semibold text-emerald-800">
                  {activeProfile ? `Bench: ${activeProfile}` : 'Machine Link Active'}
                </span>
                {!compact && (
                  <div className="flex items-center gap-1.5 ml-1 pl-1.5 border-l border-emerald-200">
                    <span className="text-[11px] text-emerald-700">Auto-Fill</span>
                    <Switch
                      checked={autoFillEnabled}
                      onCheckedChange={onToggleAutoFill}
                      className="scale-75 data-[state=checked]:bg-emerald-600"
                    />
                  </div>
                )}
              </>
            ) : (
              <>
                <Unplug className="w-3.5 h-3.5 text-slate-400" />
                <span>Machine Link: Offline</span>
                <span className="text-[10px] bg-slate-200/70 text-slate-600 px-1.5 py-0.2 rounded font-normal">
                  Manual Entry
                </span>
              </>
            )}
          </div>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="text-xs max-w-xs">
          {isConnected ? (
            <div className="space-y-1">
              <p className="font-semibold text-emerald-400 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                Connected to Advent Machine Link Studio
              </p>
              <p className="text-slate-300">
                Incoming machine readings will automatically populate the active testing row.
              </p>
              {lastReadingTime && (
                <p className="text-[10px] text-slate-400 pt-1 border-t border-slate-700">
                  Last reading: {formatTime(lastReadingTime)}
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-1">
              <p className="font-semibold text-slate-200">Machine Link Studio not detected</p>
              <p className="text-slate-300">
                You can continue entering readings manually using keyboard shortcuts. To auto-fetch readings, start Advent Machine Link Studio on this PC.
              </p>
            </div>
          )}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

