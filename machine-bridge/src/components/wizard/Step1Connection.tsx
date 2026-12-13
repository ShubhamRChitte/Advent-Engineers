import React from 'react';
import { Usb, FolderOpen, Network, Cable, Hand, Sparkles, Cpu, CheckCircle2 } from 'lucide-react';
import { ConnectionType, TargetForm, TARGET_FORM_LABELS } from '../../types';
import { MACHINE_PRESETS } from '../../data/machinePresets';
import { WizardState } from './MachineWizard';
import { cn } from '../../lib/utils';
import { toast } from 'sonner';

interface Step1Props {
  state: WizardState;
  dispatch: React.Dispatch<any>;
}

const CONNECTION_TILES: {
  type: ConnectionType;
  label: string;
  description: string;
  icon: React.ReactNode;
}[] = [
  {
    type: 'serial',
    label: 'Serial / COM Port',
    description: 'Read ASCII serial output (not Modbus RTU)',
    icon: <Usb className="h-6 w-6" />,
  },
  {
    type: 'file-watcher',
    label: 'File Watcher',
    description: 'Watch a folder for new output files',
    icon: <FolderOpen className="h-6 w-6" />,
  },
  {
    type: 'modbus-tcp',
    label: 'Modbus TCP (unavailable)',
    description: 'Requires a register reader implementation',
    icon: <Network className="h-6 w-6" />,
  },
  {
    type: 'tcp-stream',
    label: 'TCP Stream',
    description: 'Connect to a raw TCP socket stream',
    icon: <Cable className="h-6 w-6" />,
  },
  {
    type: 'manual',
    label: 'Manual / No Machine',
    description: 'Overlay helper only — no hardware',
    icon: <Hand className="h-6 w-6" />,
  },
];

const BAUD_RATES = [300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200];
const PARITIES = ['none', 'odd', 'even', 'mark', 'space'];
const TARGET_FORMS: TargetForm[] = [
  'CORE_TESTING',
  'SECONDARY_TESTING',
  'PRIMARY_TESTING',
  'FINAL_TESTING',
  'PT_PRETEST',
  'PT_TESTING',
];

const InputField: React.FC<{
  label: string;
  children: React.ReactNode;
}> = ({ label, children }) => (
  <div>
    <label className="block text-xs font-medium text-[#1a1a1a] mb-1">{label}</label>
    {children}
  </div>
);

const inputCls =
  'w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#003a70]/20 focus:border-[#003a70]/50';

const Step1Connection: React.FC<Step1Props> = ({ state, dispatch }) => {
  const { connectionType, targetForm, connectionConfig } = state;

  const setConfig = (updates: Partial<typeof connectionConfig>) =>
    dispatch({ type: 'SET_CONNECTION_CONFIG', payload: updates });

  return (
    <div className="p-6 space-y-6">
      {/* Quick Machine Presets Library */}
      <div className="bg-gradient-to-r from-blue-50/70 to-indigo-50/50 border border-blue-200/80 rounded-2xl p-4">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2">
            <span className="p-1.5 rounded-lg bg-[#003a70] text-white">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-[#003a70]">Machine Presets Library</h3>
              <p className="text-xs text-slate-600">
                Presets are unverified templates. Check the actual machine output and units before use.
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 mt-3">
          {MACHINE_PRESETS.map((preset) => {
            const isMatched = state.machineType === preset.profile.machineType;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  dispatch({ type: 'LOAD_PRESET', payload: preset });
                  toast.success(`Preset loaded: ${preset.presetName}`);
                }}
                className={cn(
                  'text-left p-3 rounded-xl border transition-all flex flex-col justify-between group',
                  isMatched
                    ? 'bg-white border-[#003a70] shadow-sm ring-2 ring-[#003a70]/10'
                    : 'bg-white/80 border-slate-200 hover:border-blue-400 hover:bg-white shadow-xs'
                )}
              >
                <div>
                  <div className="flex items-start justify-between gap-1 mb-1">
                    <span className="text-[11px] font-bold text-slate-800 line-clamp-1 group-hover:text-[#003a70]">
                      {preset.presetName}
                    </span>
                    {isMatched && (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                    )}
                  </div>
                  <div className="text-[10px] text-slate-500 font-medium">
                    {preset.manufacturer} &middot; <span className="text-blue-700">{TARGET_FORM_LABELS[preset.targetForm]}</span>
                  </div>
                  <p className="text-[11px] text-slate-600 mt-1.5 line-clamp-2 leading-relaxed">
                    {preset.description}
                  </p>
                </div>
                <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between text-[10px]">
                  <span className="font-semibold text-slate-500 capitalize">{preset.profile.connection.type}</span>
                  <span className="text-blue-600 font-bold group-hover:underline">Click to Apply &rarr;</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Target form selection */}
      <div>
        <h3 className="text-sm font-semibold text-[#1a1a1a] mb-1">Target Test Form</h3>
        <p className="text-xs text-[#64748b] mb-3">Which Advent testing form will receive the readings?</p>
        <div className="flex flex-wrap gap-2">
          {TARGET_FORMS.map((form) => (
            <button
              key={form}
              onClick={() => dispatch({ type: 'SET_TARGET_FORM', payload: form })}
              className={cn(
                'px-3 py-1.5 rounded-lg text-xs font-medium border transition-all',
                targetForm === form
                  ? 'bg-[#003a70] text-white border-[#003a70]'
                  : 'bg-white text-[#64748b] border-gray-200 hover:border-[#003a70]/50 hover:text-[#003a70]'
              )}
            >
              {TARGET_FORM_LABELS[form]}
            </button>
          ))}
        </div>
      </div>

      <div className="border-t border-gray-100" />

      {/* Connection type tiles */}
      <div>
        <h3 className="text-sm font-semibold text-[#1a1a1a] mb-1">Connection Interface</h3>
        <p className="text-xs text-[#64748b] mb-3">How does the machine transmit its output?</p>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {CONNECTION_TILES.map((tile) => {
            const isSelected = connectionType === tile.type;
            return (
              <button
                key={tile.type}
                disabled={tile.type === 'modbus-tcp'}
                onClick={() => dispatch({ type: 'SET_CONNECTION_TYPE', payload: tile.type })}
                className={cn(
                  'flex flex-col items-center gap-2 p-4 rounded-xl border-2 text-center transition-all duration-150',
                  isSelected
                    ? 'border-[#003a70] bg-[#003a70]/5 shadow-sm'
                    : 'border-gray-200 hover:border-[#003a70]/50 hover:bg-gray-50'
                )}
              >
                <span className={isSelected ? 'text-[#003a70]' : 'text-[#64748b]'}>
                  {tile.icon}
                </span>
                <div>
                  <div
                    className={cn(
                      'text-xs font-semibold leading-tight',
                      isSelected ? 'text-[#003a70]' : 'text-[#1a1a1a]'
                    )}
                  >
                    {tile.label}
                  </div>
                  <div className="text-[11px] text-[#64748b] mt-0.5 leading-tight">
                    {tile.description}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {(connectionType === 'serial' || connectionType === 'tcp-stream') && (
        <InputField label="End-of-test marker (optional, for multiline reports)">
          <input className={inputCls} placeholder="e.g. TEST COMPLETE" value={connectionConfig.recordDelimiter ?? ''}
            onChange={event => setConfig({ recordDelimiter: event.target.value })} />
        </InputField>
      )}

      {/* Connection config fields */}
      {connectionType !== 'manual' && (
        <div className="border border-gray-200 rounded-xl p-4 bg-[#f5f7fa]/50">
          <h4 className="text-xs font-semibold text-[#1a1a1a] mb-4 uppercase tracking-wide">
            Connection Settings
          </h4>

          {/* Serial */}
          {connectionType === 'serial' && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              <InputField label="COM Port">
                <select
                  className={inputCls}
                  value={connectionConfig.port ?? 'COM1'}
                  onChange={(e) => setConfig({ port: e.target.value })}
                >
                  {Array.from({ length: 20 }, (_, i) => `COM${i + 1}`).map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </InputField>
              <InputField label="Baud Rate">
                <select
                  className={inputCls}
                  value={connectionConfig.baudRate ?? 9600}
                  onChange={(e) => setConfig({ baudRate: parseInt(e.target.value) })}
                >
                  {BAUD_RATES.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </InputField>
              <InputField label="Data Bits">
                <select
                  className={inputCls}
                  value={connectionConfig.dataBits ?? 8}
                  onChange={(e) => setConfig({ dataBits: parseInt(e.target.value) })}
                >
                  {[5, 6, 7, 8].map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
              </InputField>
              <InputField label="Stop Bits">
                <select
                  className={inputCls}
                  value={connectionConfig.stopBits ?? 1}
                  onChange={(e) => setConfig({ stopBits: parseFloat(e.target.value) })}
                >
                  {[1, 1.5, 2].map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
              </InputField>
              <InputField label="Parity">
                <select
                  className={inputCls}
                  value={connectionConfig.parity ?? 'none'}
                  onChange={(e) => setConfig({ parity: e.target.value })}
                >
                  {PARITIES.map((p) => (
                    <option key={p} value={p}>
                      {p.charAt(0).toUpperCase() + p.slice(1)}
                    </option>
                  ))}
                </select>
              </InputField>
              <InputField label="Line Delimiter">
                <input
                  className={inputCls}
                  placeholder="\n"
                  value={connectionConfig.lineDelimiter ?? ''}
                  onChange={(e) => setConfig({ lineDelimiter: e.target.value })}
                />
              </InputField>
            </div>
          )}

          {/* File watcher */}
          {connectionType === 'file-watcher' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <InputField label="Watch Folder Path">
                <input
                  className={inputCls}
                  placeholder="C:\MachineOutput\"
                  value={connectionConfig.watchPath ?? ''}
                  onChange={(e) => setConfig({ watchPath: e.target.value })}
                />
              </InputField>
              <InputField label="File Pattern">
                <input
                  className={inputCls}
                  placeholder="*.csv"
                  value={connectionConfig.filePattern ?? ''}
                  onChange={(e) => setConfig({ filePattern: e.target.value })}
                />
              </InputField>
            </div>
          )}

          {/* Modbus TCP */}
          {connectionType === 'modbus-tcp' && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <InputField label="Host IP">
                <input
                  className={inputCls}
                  placeholder="192.168.1.100"
                  value={connectionConfig.host ?? ''}
                  onChange={(e) => setConfig({ host: e.target.value })}
                />
              </InputField>
              <InputField label="Port">
                <input
                  type="number"
                  className={inputCls}
                  placeholder="502"
                  value={connectionConfig.modbusPort ?? 502}
                  onChange={(e) => setConfig({ modbusPort: parseInt(e.target.value) })}
                />
              </InputField>
              <InputField label="Unit ID">
                <input
                  type="number"
                  className={inputCls}
                  placeholder="1"
                  value={connectionConfig.unitId ?? 1}
                  onChange={(e) => setConfig({ unitId: parseInt(e.target.value) })}
                />
              </InputField>
            </div>
          )}

          {/* TCP Stream */}
          {connectionType === 'tcp-stream' && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              <InputField label="Host IP">
                <input
                  className={inputCls}
                  placeholder="192.168.1.100"
                  value={connectionConfig.tcpHost ?? ''}
                  onChange={(e) => setConfig({ tcpHost: e.target.value })}
                />
              </InputField>
              <InputField label="Port">
                <input
                  type="number"
                  className={inputCls}
                  placeholder="8080"
                  value={connectionConfig.tcpPort ?? 8080}
                  onChange={(e) => setConfig({ tcpPort: parseInt(e.target.value) })}
                />
              </InputField>
              <InputField label="Line Delimiter">
                <input
                  className={inputCls}
                  placeholder="\n"
                  value={connectionConfig.lineDelimiter ?? ''}
                  onChange={(e) => setConfig({ lineDelimiter: e.target.value })}
                />
              </InputField>
            </div>
          )}
        </div>
      )}

      {connectionType === 'manual' && (
        <div className="rounded-xl border border-gray-200 p-5 bg-[#f5f7fa]/50 text-center">
          <Hand className="h-8 w-8 text-[#64748b] mx-auto mb-2" />
          <p className="text-sm font-medium text-[#1a1a1a]">Manual Overlay Mode</p>
          <p className="text-xs text-[#64748b] mt-1 max-w-xs mx-auto">
            No hardware connection needed. This profile acts as a field-mapping template
            and you will dispatch readings manually from the Live Monitor.
          </p>
        </div>
      )}
    </div>
  );
};

export default Step1Connection;
