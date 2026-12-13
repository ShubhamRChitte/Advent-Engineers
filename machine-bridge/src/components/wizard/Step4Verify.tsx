import React, { useState } from 'react';
import { CheckCircle2, Zap, AlertCircle } from 'lucide-react';
import { WizardState } from './MachineWizard';
import { TARGET_FORM_LABELS, CONNECTION_TYPE_LABELS } from '../../types';
import { cn } from '../../lib/utils';
import { toast } from 'sonner';

interface Step4Props {
  state: WizardState;
  dispatch: React.Dispatch<any>;
  onSave: () => void;
}

const Step4Verify: React.FC<Step4Props> = ({ state, dispatch, onSave }) => {
  const [simulated, setSimulated] = useState<Record<string, string> | null>(null);

  const simulate = async () => {
    const ipc = (window as any).electronAPI;
    if (!ipc) { toast.error('Open the desktop bridge to verify extraction.'); return; }
    try {
      const result = await ipc.invoke('ipc:extract-sample', { sample: state.capturedSample, mappings: state.mappings });
      setSimulated(Object.fromEntries(state.mappings.map(mapping => [mapping.targetField, String(result[mapping.targetField] ?? '—')])));
    } catch (error) { toast.error(String(error)); }
  };

  const isValid = state.profileName.trim().length > 0;

  return (
    <div className="p-6 space-y-6">
      {/* Profile meta inputs */}
      <div className="grid grid-cols-2 gap-5">
        <div>
          <label className="block text-xs font-semibold text-[#1a1a1a] mb-1">
            Profile Name <span className="text-red-500">*</span>
          </label>
          <input
            className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#003a70]/20 focus:border-[#003a70]/50"
            placeholder="e.g. Yokogawa CT2500 — Secondary Bench"
            value={state.profileName}
            onChange={(e) => dispatch({ type: 'SET_PROFILE_NAME', payload: e.target.value })}
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-[#1a1a1a] mb-1">
            Machine Type / Description
          </label>
          <input
            className="w-full px-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#003a70]/20 focus:border-[#003a70]/50"
            placeholder="e.g. Yokogawa CT Bench 11kV"
            value={state.machineType}
            onChange={(e) => dispatch({ type: 'SET_MACHINE_TYPE', payload: e.target.value })}
          />
        </div>
      </div>

      {/* Config summary */}
      <div className="grid grid-cols-3 gap-4">
        <div className="bg-[#f5f7fa] rounded-xl p-4 border border-gray-200">
          <div className="text-[11px] text-[#64748b] font-medium uppercase tracking-wide mb-1">
            Target Form
          </div>
          <div className="text-sm font-semibold text-[#003a70]">
            {TARGET_FORM_LABELS[state.targetForm]}
          </div>
        </div>
        <div className="bg-[#f5f7fa] rounded-xl p-4 border border-gray-200">
          <div className="text-[11px] text-[#64748b] font-medium uppercase tracking-wide mb-1">
            Connection
          </div>
          <div className="text-sm font-semibold text-[#1a1a1a]">
            {CONNECTION_TYPE_LABELS[state.connectionType]}
          </div>
          {state.connectionConfig.port && (
            <div className="text-xs text-[#64748b] mt-0.5">{state.connectionConfig.port} @ {state.connectionConfig.baudRate} baud</div>
          )}
          {state.connectionConfig.host && (
            <div className="text-xs text-[#64748b] mt-0.5">{state.connectionConfig.host}:{state.connectionConfig.modbusPort ?? state.connectionConfig.tcpPort}</div>
          )}
          {state.connectionConfig.watchPath && (
            <div className="text-xs text-[#64748b] mt-0.5 truncate">{state.connectionConfig.watchPath}</div>
          )}
        </div>
        <div className="bg-[#f5f7fa] rounded-xl p-4 border border-gray-200">
          <div className="text-[11px] text-[#64748b] font-medium uppercase tracking-wide mb-1">
            Field Mappings
          </div>
          <div className="text-sm font-semibold text-[#1a1a1a]">
            {state.mappings.length} mapped
          </div>
        </div>
      </div>

      {/* Mappings table */}
      {state.mappings.length > 0 ? (
        <div className="border border-gray-200 rounded-xl overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-[#f5f7fa] border-b border-gray-200">
              <tr>
                <th className="text-left px-4 py-2.5 text-xs font-semibold text-[#64748b] uppercase tracking-wide">
                  Field
                </th>
                <th className="text-left px-4 py-2.5 text-xs font-semibold text-[#64748b] uppercase tracking-wide">
                  Extraction Rule
                </th>
                <th className="text-left px-4 py-2.5 text-xs font-semibold text-[#64748b] uppercase tracking-wide">
                  Sample Value
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {state.mappings.map((m) => {
                const extractedVal = simulated ? simulated[m.targetField] : '—';
                return (
                  <tr key={m.id} className="hover:bg-[#f5f7fa]/60">
                    <td className="px-4 py-3">
                      <div className="text-xs font-semibold text-[#1a1a1a]">{m.targetLabel}</div>
                      <div className="text-[11px] font-mono text-[#64748b]">{m.targetField}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-[#64748b] font-mono">
                      {m.strategy === 'csv-column' && `Column ${m.columnIndex}`}
                      {m.strategy === 'key-value' && `Key: ${m.key}`}
                      {m.strategy === 'regex' && `Regex: ${m.pattern ?? '—'} [group ${m.matchGroup ?? 0}]`}
                      {m.strategy === 'modbus-register' && `Register: ${m.registerAddress}`}
                      {m.strategy === 'json-path' && `JSON: ${m.jsonPath}`}
                      {(m.multiplier !== undefined || m.offset !== undefined) && (
                        <span className="ml-2 text-purple-600">
                          {m.multiplier !== undefined ? `×${m.multiplier}` : ''}
                          {m.offset !== undefined ? ` +${m.offset}` : ''}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {simulated ? (
                        <span
                          className={cn(
                            'inline-block px-2 py-0.5 rounded-md text-xs font-mono font-medium',
                            extractedVal === '—' || extractedVal === 'Error'
                              ? 'bg-red-50 text-red-600'
                              : 'bg-green-50 text-green-700'
                          )}
                        >
                          {extractedVal}
                        </span>
                      ) : (
                        <span className="text-xs text-[#64748b]">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="rounded-xl border border-gray-200 px-4 py-8 text-center">
          <AlertCircle className="h-6 w-6 text-[#64748b] mx-auto mb-2" />
          <p className="text-sm text-[#64748b]">No field mappings defined. You can save and edit later.</p>
        </div>
      )}

      {/* Simulate button */}
      {state.mappings.length > 0 && state.capturedSample && (
        <button
          onClick={simulate}
          className="flex items-center gap-2 px-5 py-2.5 bg-green-600 text-white text-sm font-medium rounded-lg hover:bg-green-700 transition-colors"
        >
          <Zap className="h-4 w-4" />
          Simulate Extraction
        </button>
      )}

      {/* Simulation results card */}
      {simulated && (
        <div className="rounded-xl border border-green-200 bg-green-50 p-4">
          <div className="flex items-center gap-2 mb-3">
            <CheckCircle2 className="h-4 w-4 text-green-600" />
            <span className="text-sm font-semibold text-green-800">Extraction Simulation Results</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {Object.entries(simulated).map(([field, val]) => (
              <div key={field} className="bg-white rounded-lg border border-green-200 px-3 py-2">
                <div className="text-[11px] font-mono text-[#64748b]">{field}</div>
                <div className="text-sm font-semibold text-[#003a70] mt-0.5">{val}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Validation message */}
      {!isValid && (
        <div className="flex items-center gap-2 px-4 py-2.5 bg-yellow-50 border border-yellow-200 rounded-lg text-xs text-yellow-700">
          <AlertCircle className="h-4 w-4 flex-shrink-0" />
          Please enter a Profile Name before saving.
        </div>
      )}
    </div>
  );
};

export default Step4Verify;
