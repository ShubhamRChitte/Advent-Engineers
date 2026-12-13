import React from 'react';
import {
  Layers,
  PlugZap,
  Activity,
  Clock,
  CheckCircle2,
  Unplug,
  ArrowRight,
  Plus,
  Radio,
  ExternalLink,
  Sliders,
  ChevronDown,
} from 'lucide-react';
import { useProfileStore } from '../../store/useProfileStore';
import { ConnectionType, TARGET_FORM_LABELS, CONNECTION_TYPE_LABELS } from '../../types';
import { cn } from '../../lib/utils';
import { ViewType } from '../../App';

function formatTimeAgo(date: Date): string {
  const diff = Date.now() - date.getTime();
  if (diff < 60000) return 'Just now';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
  return date.toLocaleDateString();
}

const CONNECTION_BADGE_STYLE: Record<ConnectionType, string> = {
  serial: 'text-amber-800 bg-amber-50 border-amber-200',
  'file-watcher': 'text-blue-800 bg-blue-50 border-blue-200',
  'modbus-tcp': 'text-purple-800 bg-purple-50 border-purple-200',
  'tcp-stream': 'text-teal-800 bg-teal-50 border-teal-200',
  manual: 'text-slate-700 bg-slate-100 border-slate-200',
};

interface DashboardProps {
  onNavigate: (view: ViewType) => void;
}

const Dashboard: React.FC<DashboardProps> = ({ onNavigate }) => {
  const { profiles, liveReadings, connectionStatuses, autoDispatch, setAutoDispatch } =
    useProfileStore();

  const activeProfiles = profiles.filter((p) => p.isActive);
  const connectedCount = Object.values(connectionStatuses).filter((s) => s.connected).length;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const readingsToday = liveReadings.filter(
    (r) => new Date(r.timestamp).getTime() >= today.getTime()
  ).length;
  const lastReading = liveReadings[0];

  return (
    <div className="w-full max-w-6xl mx-auto space-y-6">
      {/* Unified Telemetry Bar */}
      <div className="bg-white rounded-xl border border-slate-200/90 shadow-xs px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-8 divide-x divide-slate-100">
          {/* Stat 1: Configured Benches */}
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-50 text-[#003a70] flex items-center justify-center flex-shrink-0">
              <Layers className="h-5 w-5" />
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                Active Benches
              </div>
              <div className="text-xl font-extrabold text-slate-900 leading-tight">
                {activeProfiles.length}{' '}
                <span className="text-xs font-normal text-slate-400">
                  / {profiles.length} total
                </span>
              </div>
            </div>
          </div>

          {/* Stat 2: Connected Hardware */}
          <div className="flex items-center gap-3 pl-8">
            <div
              className={cn(
                'w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0',
                connectedCount > 0
                  ? 'bg-emerald-50 text-emerald-600'
                  : 'bg-slate-100 text-slate-400'
              )}
            >
              <PlugZap className="h-5 w-5" />
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                Hardware Link
              </div>
              <div className="text-xl font-extrabold text-slate-900 leading-tight">
                {connectedCount > 0 ? (
                  <span className="text-emerald-700">Online</span>
                ) : (
                  <span className="text-slate-600">Standby</span>
                )}
              </div>
            </div>
          </div>

          {/* Stat 3: Readings Dispatched */}
          <div className="flex items-center gap-3 pl-8">
            <div className="w-10 h-10 rounded-xl bg-slate-50 text-slate-600 flex items-center justify-center flex-shrink-0">
              <Activity className="h-5 w-5 text-blue-600" />
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                Captures Today
              </div>
              <div className="text-xl font-extrabold text-slate-900 leading-tight">
                {readingsToday}{' '}
                <span className="text-xs font-normal text-slate-400">
                  dispatched
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Quick action button */}
        <div className="flex items-center gap-3">
          <button
            onClick={() => onNavigate('profiles')}
            className="h-10 px-4 bg-[#003a70] hover:bg-[#002a50] text-white text-xs font-semibold rounded-lg shadow-xs inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Connect New Machine
          </button>
        </div>
      </div>

      {/* Main Workspace Card: Machine Profiles */}
      <div className="bg-white rounded-xl border border-slate-200/90 shadow-xs overflow-hidden">
        {/* Card header */}
        <div className="px-6 py-4 border-b border-slate-200/80 bg-slate-50/40 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Connected Testing Benches
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Machines listening and streaming readings to Advent Testing forms
            </p>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={() => onNavigate('profiles')}
              className="text-xs font-semibold text-[#003a70] hover:text-[#002a50] inline-flex items-center gap-1.5 transition-colors"
            >
              All Profiles
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Card body: Profiles list or Empty State */}
        {activeProfiles.length === 0 ? (
          <div className="py-16 px-6 flex flex-col items-center justify-center text-center">
            <div className="w-14 h-14 rounded-2xl bg-slate-100 border border-slate-200/80 flex items-center justify-center mb-4 text-slate-400 shadow-2xs">
              <Unplug className="h-7 w-7 text-slate-400" />
            </div>
            <h3 className="text-base font-bold text-slate-900">
              No Active Machine Profiles
            </h3>
            <p className="text-xs text-slate-500 max-w-md mt-1.5 mb-6 leading-relaxed">
              Connect a transformer testing machine (RS-232, USB Virtual COM,
              CSV folder watcher, or ASCII TCP stream) to start streaming readings
              directly into your Advent Testing forms.
            </p>
            <button
              onClick={() => onNavigate('profiles')}
              className="h-10 px-5 bg-[#003a70] hover:bg-[#002a50] text-white text-xs font-semibold rounded-lg shadow-sm inline-flex items-center justify-center gap-2 transition-all"
            >
              <Plus className="h-4 w-4" />
              Configure Machine Profile
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {activeProfiles.map((profile) => {
              const status = connectionStatuses[profile.id];
              const isConnected = status?.connected ?? false;
              const badgeStyle =
                CONNECTION_BADGE_STYLE[profile.connection.type] ??
                'text-slate-700 bg-slate-100 border-slate-200';

              return (
                <div
                  key={profile.id}
                  className="px-6 py-4.5 flex items-center justify-between gap-4 hover:bg-slate-50/60 transition-colors"
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <div
                      className={cn(
                        'w-3 h-3 rounded-full flex-shrink-0',
                        isConnected
                          ? 'bg-emerald-500 shadow-xs'
                          : 'bg-slate-300'
                      )}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-slate-900 truncate">
                          {profile.profileName}
                        </span>
                        <span className="text-xs text-slate-400">
                          • {profile.machineType}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                        <span
                          className={cn(
                            'inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold border',
                            badgeStyle
                          )}
                        >
                          {CONNECTION_TYPE_LABELS[profile.connection.type]}
                        </span>
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-blue-50 text-[#003a70] border border-blue-200">
                          {TARGET_FORM_LABELS[profile.targetForm]}
                        </span>
                        <span className="text-xs text-slate-400">
                          {profile.mappings.length} parameters mapped
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-4 flex-shrink-0">
                    <span
                      className={cn(
                        'text-xs font-semibold flex items-center gap-1.5',
                        isConnected ? 'text-emerald-700' : 'text-slate-500'
                      )}
                    >
                      {isConnected ? (
                        <>
                          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                          Streaming
                        </>
                      ) : (
                        <>
                          <Radio className="h-4 w-4 text-slate-400" />
                          Listening
                        </>
                      )}
                    </span>
                    <button
                      onClick={() => onNavigate('live-monitor')}
                      className="h-8 px-3 text-xs font-semibold text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
                    >
                      View Live Log
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Quick Diagnostic Card */}
      <div className="bg-white rounded-xl border border-slate-200/90 shadow-xs p-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center text-slate-600 flex-shrink-0">
            <Radio className="h-4 w-4" />
          </div>
          <div>
            <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
              Diagnostic & Hardware Sniffer
            </h4>
            <p className="text-xs text-slate-500 mt-0.5">
              Verify your physical COM ports, baud rates, and live incoming machine bytes before saving profiles.
            </p>
          </div>
        </div>

        <button
          onClick={() => onNavigate('live-monitor')}
          className="h-8 px-3 text-xs font-semibold text-[#003a70] bg-blue-50/80 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors flex-shrink-0 inline-flex items-center gap-1.5"
        >
          Open Monitor
          <ArrowRight className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
};

export default Dashboard;
