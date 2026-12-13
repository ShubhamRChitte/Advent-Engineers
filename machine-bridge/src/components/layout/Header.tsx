import React, { useEffect, useState } from 'react';
import { Radio, Layers, Activity } from 'lucide-react';
import { cn } from '../../lib/utils';
import { ViewType } from '../../App';
import { useProfileStore } from '../../store/useProfileStore';

interface HeaderProps {
  activeView: ViewType;
}

const viewMeta: Record<ViewType, { title: string; subtitle: string }> = {
  dashboard: {
    title: 'Dashboard',
    subtitle: 'Manage test bench connections and monitor incoming transformer readings',
  },
  profiles: {
    title: 'Machine Profiles',
    subtitle: 'Configure, calibrate, and map test bench parameters to Advent forms',
  },
  'live-monitor': {
    title: 'Live Telemetry Monitor',
    subtitle: 'Stream of raw hardware data packets and auto-injection logs',
  },
  settings: {
    title: 'Bridge Settings',
    subtitle: 'Local WebSocket port, auto-dispatch triggers, and Windows service settings',
  },
};

const Header: React.FC<HeaderProps> = ({ activeView }) => {
  const { profiles, wsPort, liveReadings } = useProfileStore();
  const [wsListening, setWsListening] = useState(false);
  const meta = viewMeta[activeView];

  const activeProfiles = profiles.filter((p) => p.isActive);

  useEffect(() => {
    const ipc = (window as any).electronAPI;
    if (ipc) {
      ipc.on('ws:status', (_: unknown, status: { listening: boolean }) => {
        setWsListening(status.listening);
      });
      ipc.send('ws:get-status', {});
    }
    return () => {
      if (ipc) ipc.removeAllListeners?.('ws:status');
    };
  }, []);

  return (
    <header className="bg-white border-b border-slate-200 px-8 py-4 flex items-center justify-between flex-shrink-0 shadow-2xs">
      {/* Title & subtitle */}
      <div>
        <h1 className="text-xl font-bold text-[#003a70] tracking-tight">
          {meta.title}
        </h1>
        <p className="text-xs text-slate-500 mt-0.5 font-medium">
          {meta.subtitle}
        </p>
      </div>

      {/* Status pills */}
      <div className="flex items-center gap-3">
        {/* Active Profiles pill */}
        <div className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700">
          <Layers className="h-3.5 w-3.5 text-[#003a70]" />
          <span>{activeProfiles.length} Active {activeProfiles.length === 1 ? 'Bench' : 'Benches'}</span>
        </div>

        {/* Bridge Online indicator */}
        <div
          className={cn(
            'flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors',
            wsListening
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-slate-100 border-slate-200 text-slate-600'
          )}
        >
          {wsListening ? (
            <>
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
              </span>
              <Radio className="h-3.5 w-3.5 text-emerald-600" />
              <span>Bridge Ready (:{wsPort})</span>
            </>
          ) : (
            <>
              <Radio className="h-3.5 w-3.5 text-slate-400" />
              <span>Bridge Inactive</span>
            </>
          )}
        </div>
      </div>
    </header>
  );
};

export default Header;
