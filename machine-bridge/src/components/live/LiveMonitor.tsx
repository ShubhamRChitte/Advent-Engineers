import React, { useState, useEffect } from 'react';
import {
  Activity,
  Trash2,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  XCircle,
  Clock,
  Send,
  RefreshCw,
  Cpu,
  Smartphone,
  Wifi,
  Radio,
  Cable,
} from 'lucide-react';
import { useProfileStore } from '../../store/useProfileStore';
import { LiveReading, TARGET_FORM_LABELS } from '../../types';
import { cn } from '../../lib/utils';
import { toast } from 'sonner';

function formatTimestamp(date: Date): string {
  return new Date(date).toLocaleTimeString('en-GB', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatDate(date: Date): string {
  return new Date(date).toLocaleDateString('en-GB');
}

const StatusBadge: React.FC<{ status: LiveReading['status'] }> = ({ status }) => {
  if (status === 'dispatched')
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-green-100 text-green-700 text-[11px] font-medium rounded-full">
        <CheckCircle2 className="h-3 w-3" />
        Dispatched
      </span>
    );
  if (status === 'error')
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-red-100 text-red-700 text-[11px] font-medium rounded-full">
        <XCircle className="h-3 w-3" />
        Error
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-yellow-100 text-yellow-700 text-[11px] font-medium rounded-full">
      <Clock className="h-3 w-3" />
      Pending
    </span>
  );
};

const LiveMonitor: React.FC = () => {
  const { liveReadings, clearLiveReadings, profiles } = useProfileStore();
  const [expandedRow, setExpandedRow] = useState<string | null>(null);
  const [deviceInfo, setDeviceInfo] = useState<{
    comPorts: Array<{ path: string; manufacturer: string }>;
    usbDevices?: Array<{ name: string; manufacturer: string; type: string }>;
    localIps: Array<{ iface: string; address: string }>;
    connectedClients: Array<{ ip: string; isLocal: boolean; type: string }>;
    wsPort: number;
    httpEndpoint: string;
  } | null>(null);

  const fetchDevices = async () => {
    const ipc = (window as any).electronAPI;
    if (ipc?.invoke) {
      try {
        const res = await ipc.invoke('ipc:get-connected-devices');
        if (res?.success) setDeviceInfo(res);
      } catch (err) {
        // quiet fallback
      }
    }
  };

  useEffect(() => {
    fetchDevices();
    const interval = setInterval(fetchDevices, 4000);
    return () => clearInterval(interval);
  }, []);

  const activeProfiles = profiles.filter((p) => p.isActive);

  const sendLiveTestPacket = (formType: 'CORE_TESTING' | 'SECONDARY_TESTING') => {
    const ipc = (window as any).electronAPI;
    const testPayload =
      formType === 'CORE_TESTING'
        ? {
            profileId: 'live-test',
            profileName: 'Hardware Test Generator',
            targetForm: 'CORE_TESTING',
            mappedFields: {
              value1000: '12.45',
              value3000: '28.30',
              value5000: '38.15',
              value7000: '49.80',
              singleValue: '48.3',
              '1': '48.3',
              '1.5': '48.3',
              iex: '48.3',
            },
            timestamp: new Date().toISOString(),
            dataSource: 'manual',
          }
        : {
            profileId: 'live-test',
            profileName: 'Hardware Test Generator',
            targetForm: 'SECONDARY_TESTING',
            mappedFields: {
              ratioError100: '-0.12',
              phaseError: '2.8',
              resistance: '0.345',
              alf: '10',
              excitationCurrent: '8.4',
              r100: '-0.12',
              p100: '2.8',
              r25: '-0.08',
              p25: '3.1',
            },
            timestamp: new Date().toISOString(),
            dataSource: 'manual',
          };

    if (ipc?.invoke) {
      ipc.invoke('ipc:dispatch-reading', testPayload);
      toast.success(`Test packet sent! Check your active Advent testing form.`);
    } else {
      toast.info('Test packet dispatched locally (simulation mode).');
    }
  };

  const dispatchManually = async (reading: LiveReading) => {
    // In a real Electron context, this would call ipcRenderer.invoke('ipc:dispatch-reading', ...)
    const ipc = (window as any).electronAPI;
    if (ipc) {
      const result = await ipc.invoke('ipc:dispatch-reading', {
        rawData: reading.rawData,
        readingId: reading.id,
        metadata: (reading as any).metadata,
        profileId: reading.profileId,
        profileName: reading.profileName,
        targetForm: reading.targetForm,
        mappedFields: reading.mappedFields,
        timestamp: new Date(reading.timestamp).toISOString(),
        dataSource: 'machine_auto',
      });
      if (!result.sentCount) { toast.info('No testing panel is connected. The reading remains pending.'); return; }
    }
    toast.success(`Reading dispatched to Advent Testing Panel`);
  };

  return (
    <div className="w-full max-w-7xl mx-auto space-y-6">
      {/* Connected Hardware & Network Sockets Panel */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <Radio className="h-4 w-4 text-[#003a70]" />
            <span className="text-sm font-bold text-slate-800">Connected Hardware & Socket Inspector</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-500 font-medium">Quick Test Injections:</span>
            <button
              onClick={() => sendLiveTestPacket('CORE_TESTING')}
              className="px-2.5 py-1 text-xs font-semibold bg-blue-50 text-[#003a70] border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors"
            >
              Test Core Fill
            </button>
            <button
              onClick={() => sendLiveTestPacket('SECONDARY_TESTING')}
              className="px-2.5 py-1 text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg hover:bg-emerald-100 transition-colors"
            >
              Test Secondary Fill
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* COM / Serial Ports */}
          <div className="p-3.5 bg-slate-50/80 rounded-lg border border-slate-200/80 space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
              <Cable className="h-4 w-4 text-blue-600" />
              <span>Physical & Virtual COM Ports</span>
            </div>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {deviceInfo?.comPorts && deviceInfo.comPorts.length > 0 ? (
                deviceInfo.comPorts.slice(0, 6).map((port) => (
                  <span
                    key={port.path}
                    className="inline-flex items-center gap-1 px-2 py-0.5 bg-white border border-slate-200 text-slate-800 rounded font-mono text-[11px] font-semibold shadow-2xs"
                    title={port.manufacturer}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    {port.path}
                  </span>
                ))
              ) : (
                <span className="text-xs text-slate-400">Scanning COM ports...</span>
              )}
            </div>
            <div className="text-[11px] text-slate-500 pt-1">
              Plug in USB-to-RS232 adapters, CT test sets, or multimeters.
            </div>
          </div>

          {/* Wi-Fi & Phone Socket Endpoint */}
          <div className="p-3.5 bg-slate-50/80 rounded-lg border border-slate-200/80 space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-slate-700">
              <div className="flex items-center gap-2">
                <Smartphone className="h-4 w-4 text-purple-600" />
                <span>Mobile Phone / USB Devices</span>
              </div>
              {deviceInfo?.usbDevices && deviceInfo.usbDevices.length > 0 && (
                <span className="font-mono text-[10px] px-1.5 py-0.5 bg-purple-100 text-purple-800 rounded font-bold">
                  USB Connected
                </span>
              )}
            </div>

            {/* Detected Phone chip if plugged in via USB */}
            {deviceInfo?.usbDevices && deviceInfo.usbDevices.length > 0 ? (
              <div className="p-2 bg-white rounded border border-purple-200 text-[11px] text-purple-950 font-medium flex items-center justify-between">
                <div className="truncate">
                  <span className="font-bold">{deviceInfo.usbDevices[0].name}</span>
                  <span className="text-purple-600 ml-1 font-normal">({deviceInfo.usbDevices[0].manufacturer})</span>
                </div>
                <span className="text-[10px] px-1 bg-purple-50 text-purple-700 rounded border border-purple-200 shrink-0">Type-C</span>
              </div>
            ) : null}

            <div className="text-xs font-mono font-bold text-slate-800 bg-white px-2.5 py-1 rounded border border-slate-200 select-all">
              {deviceInfo?.httpEndpoint?.replace('/api/reading', '') || 'http://localhost:9876'}
            </div>
            <div className="text-[11px] text-slate-500 leading-tight">
              Local access is the default. Phone connections require authenticated LAN access.
            </div>
          </div>

          {/* Active Socket Clients */}
          <div className="p-3.5 bg-slate-50/80 rounded-lg border border-slate-200/80 space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
              <Wifi className="h-4 w-4 text-emerald-600" />
              <span>Active Connected Sockets</span>
              <span className="ml-auto font-mono text-[10px] px-1.5 py-0.5 bg-emerald-100 text-emerald-800 rounded-full font-bold">
                {deviceInfo?.connectedClients?.length || 0} Connected
              </span>
            </div>
            <div className="space-y-1 max-h-16 overflow-y-auto">
              {deviceInfo?.connectedClients && deviceInfo.connectedClients.length > 0 ? (
                deviceInfo.connectedClients.map((client, idx) => (
                  <div key={idx} className="flex items-center justify-between text-[11px] text-slate-700 bg-white px-2 py-1 rounded border border-slate-200">
                    <span className="font-medium truncate">{client.type}</span>
                    <span className="font-mono text-[10px] text-slate-400">{client.ip}</span>
                  </div>
                ))
              ) : (
                <div className="text-[11px] text-slate-400 italic">
                  Awaiting Advent Testing Panel or external socket connection...
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs px-6 py-4.5 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-lg bg-blue-50 text-[#003a70]">
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-bold text-slate-900">Live Reading Stream</div>
            <div className="text-xs text-slate-500 font-medium">
              {activeProfiles.length > 0
                ? `Active sources: ${activeProfiles.map((p) => p.profileName).join(', ')}`
                : 'No active machine profiles — activate a profile to begin monitoring'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {activeProfiles.length > 0 && (
            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 font-semibold">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              Auto-Sync Ready
            </div>
          )}
          <button
            onClick={() => clearLiveReadings()}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear Log
          </button>
        </div>
      </div>

      {/* Reading log */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        {liveReadings.length === 0 ? (
          <div className="py-16 text-center">
            <div className="w-14 h-14 rounded-full bg-[#f5f7fa] flex items-center justify-center mx-auto mb-4">
              <Activity className="h-6 w-6 text-[#64748b]" />
            </div>
            <p className="text-sm font-semibold text-[#1a1a1a]">No readings yet</p>
            <p className="text-xs text-[#64748b] mt-1">
              Activate a machine profile and trigger a test to see readings here
            </p>
          </div>
        ) : (
          <>
            {/* Table header */}
            <div className="grid grid-cols-12 gap-2 px-5 py-3 bg-[#f5f7fa] border-b border-gray-200 text-[11px] font-semibold text-[#64748b] uppercase tracking-wide">
              <div className="col-span-2">Timestamp</div>
              <div className="col-span-3">Profile</div>
              <div className="col-span-3">Form Target</div>
              <div className="col-span-2">Fields</div>
              <div className="col-span-2">Status</div>
            </div>

            {/* Reading rows */}
            <div className="divide-y divide-gray-100">
              {liveReadings.map((reading) => {
                const isExpanded = expandedRow === reading.id;
                const fieldCount = Object.keys(reading.mappedFields).length;

                return (
                  <div key={reading.id}>
                    <div
                      className="grid grid-cols-12 gap-2 px-5 py-3.5 items-center hover:bg-[#f5f7fa]/60 cursor-pointer transition-colors"
                      onClick={() => setExpandedRow(isExpanded ? null : reading.id)}
                    >
                      <div className="col-span-2">
                        <div className="text-xs font-mono text-[#1a1a1a]">
                          {formatTimestamp(new Date(reading.timestamp))}
                        </div>
                        <div className="text-[11px] text-[#64748b]">
                          {formatDate(new Date(reading.timestamp))}
                        </div>
                      </div>
                      <div className="col-span-3 text-xs font-medium text-[#1a1a1a] truncate">
                        {reading.profileName}
                      </div>
                      <div className="col-span-3">
                        <span className="inline-flex px-2 py-0.5 bg-[#003a70]/10 text-[#003a70] text-[11px] font-medium rounded-md">
                          {TARGET_FORM_LABELS[reading.targetForm]}
                        </span>
                      </div>
                      <div className="col-span-2 text-xs text-[#64748b]">
                        {fieldCount} field{fieldCount !== 1 ? 's' : ''}
                      </div>
                      <div className="col-span-2 flex items-center justify-between">
                        <StatusBadge status={reading.status} />
                        {isExpanded ? (
                          <ChevronDown className="h-4 w-4 text-[#64748b]" />
                        ) : (
                          <ChevronRight className="h-4 w-4 text-[#64748b]" />
                        )}
                      </div>
                    </div>

                    {/* Expanded detail */}
                    {isExpanded && (
                      <div className="px-5 pb-4 bg-[#f5f7fa]/40 border-t border-gray-100">
                        <div className="grid grid-cols-2 gap-4 pt-4">
                          {/* Raw data */}
                          <div>
                            <div className="text-[11px] font-semibold text-[#64748b] uppercase tracking-wide mb-2">
                              Raw Data
                            </div>
                            <pre className="bg-gray-900 text-green-400 font-mono text-xs p-3 rounded-lg overflow-auto max-h-32 whitespace-pre-wrap leading-relaxed">
                              {reading.rawData || '(no raw data)'}
                            </pre>
                          </div>

                          {/* Mapped fields */}
                          <div>
                            <div className="text-[11px] font-semibold text-[#64748b] uppercase tracking-wide mb-2">
                              Mapped Fields
                            </div>
                            <div className="space-y-1.5">
                              {Object.entries(reading.mappedFields).map(([key, val]) => (
                                <div
                                  key={key}
                                  className="flex items-center justify-between bg-white rounded-lg px-3 py-1.5 border border-gray-200"
                                >
                                  <span className="text-xs font-mono text-[#64748b]">{key}</span>
                                  <span className="text-xs font-semibold text-[#003a70]">{val}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>

                        {/* Error message */}
                        {reading.error && (
                          <div className="mt-3 flex items-center gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                            <XCircle className="h-3.5 w-3.5 flex-shrink-0" />
                            {reading.error}
                          </div>
                        )}

                        {/* Actions */}
                        <div className="flex items-center gap-2 mt-3">
                          {reading.status === 'pending' && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                dispatchManually(reading);
                              }}
                              className="flex items-center gap-1.5 px-3 py-1.5 bg-[#003a70] text-white text-xs font-medium rounded-lg hover:bg-[#003a70]/90 transition-colors"
                            >
                              <Send className="h-3.5 w-3.5" />
                              Dispatch Manually
                            </button>
                          )}
                          {reading.status === 'error' && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                dispatchManually(reading);
                              }}
                              className="flex items-center gap-1.5 px-3 py-1.5 bg-orange-500 text-white text-xs font-medium rounded-lg hover:bg-orange-600 transition-colors"
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                              Retry Dispatch
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default LiveMonitor;
