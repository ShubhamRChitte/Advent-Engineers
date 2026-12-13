import React, { useState, useMemo } from 'react';
import { CheckCircle2, X, ChevronDown, ChevronUp, ScanLine, AlertTriangle } from 'lucide-react';
import { WizardState } from './MachineWizard';
import { TARGET_FORM_FIELDS, FieldMapping, ExtractionStrategy } from '../../types';
import { cn } from '../../lib/utils';

interface Step3Props {
  state: WizardState;
  dispatch: React.Dispatch<any>;
}

// Auto-detect format of raw sample text
type SampleFormat = 'csv' | 'key-value' | 'raw';

function detectFormat(sample: string): SampleFormat {
  if (!sample.trim()) return 'raw';
  const lines = sample.trim().split('\n').filter(Boolean);
  const firstLine = lines[0] || '';

  // CSV: first line has commas, semicolons, tabs, or pipes and multiple tokens
  const csvDelimiters = [',', ';', '\t', '|'];
  for (const delim of csvDelimiters) {
    if (firstLine.split(delim).length >= 2) {
      return 'csv';
    }
  }

  // Key-value: check if most non-empty lines match KEY: value or KEY=value
  const kvLines = lines.filter((l) => /^[\w\s./-]+[:=]\s*.+/.test(l));
  if (kvLines.length >= Math.ceil(lines.length * 0.4)) return 'key-value';

  return 'raw';
}

function parseCSV(sample: string): string[][] {
  return sample
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) =>
      line.split(/[,;\t|]/).map((c) => c.trim())
    );
}

function parseKeyValue(sample: string): { key: string; value: string }[] {
  return sample
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const idx = line.search(/[:=]/);
      if (idx < 0) return null;
      return {
        key: line.slice(0, idx).trim(),
        value: line.slice(idx + 1).trim(),
      };
    })
    .filter(Boolean) as { key: string; value: string }[];
}

interface PendingSelection {
  value: string;
  strategy: ExtractionStrategy;
  key?: string;
  columnIndex?: number;
  pattern?: string;
  matchGroup?: number;
}

const Step3Mapper: React.FC<Step3Props> = ({ state, dispatch }) => {
  const { capturedSample, targetForm, mappings } = state;
  const fields = TARGET_FORM_FIELDS[targetForm] ?? [];

  const format = useMemo(() => detectFormat(capturedSample), [capturedSample]);
  const csvRows = useMemo(() => (format === 'csv' ? parseCSV(capturedSample) : []), [capturedSample, format]);
  const kvPairs = useMemo(() => (format === 'key-value' ? parseKeyValue(capturedSample) : []), [capturedSample, format]);

  // Pending selection from left panel
  const [pending, setPending] = useState<PendingSelection | null>(null);
  // Which field's transform accordion is expanded
  const [expandedField, setExpandedField] = useState<string | null>(null);
  // Raw text selection state
  const [rawSelection, setRawSelection] = useState('');

  const getMappingForField = (field: string) =>
    mappings.find((m) => m.targetField === field);

  const assignField = (fieldKey: string, fieldLabel: string, pen: PendingSelection) => {
    const existing = getMappingForField(fieldKey);
    const mapping: FieldMapping = {
      id: existing?.id ?? `map-${Date.now()}`,
      targetField: fieldKey,
      targetLabel: fieldLabel,
      strategy: pen.strategy,
      key: pen.key,
      columnIndex: pen.columnIndex,
      pattern: pen.pattern,
      matchGroup: pen.matchGroup,
      multiplier: existing?.multiplier,
      offset: existing?.offset,
    };

    if (existing) {
      dispatch({ type: 'UPDATE_MAPPING', payload: { id: existing.id, updates: mapping } });
    } else {
      dispatch({ type: 'ADD_MAPPING', payload: mapping });
    }
    setPending(null);
  };

  const clearMapping = (field: string) => {
    const m = getMappingForField(field);
    if (m) dispatch({ type: 'REMOVE_MAPPING', payload: m.id });
  };

  const updateTransform = (field: string, multiplier?: number, offset?: number) => {
    const m = getMappingForField(field);
    if (m) {
      dispatch({
        type: 'UPDATE_MAPPING',
        payload: { id: m.id, updates: { multiplier, offset } },
      });
    }
  };

  return (
    <div className="p-6">
      {!capturedSample && (
        <div className="flex items-center gap-2 px-4 py-3 mb-4 bg-yellow-50 border border-yellow-200 rounded-lg text-sm text-yellow-800">
          <AlertTriangle className="h-4 w-4 flex-shrink-0" />
          No captured sample. You can still create manual regex/key mappings, or go back to Step 2.
        </div>
      )}

      {pending && (
        <div className="flex items-center gap-2 px-4 py-2.5 mb-4 bg-blue-50 border border-blue-200 rounded-lg text-xs font-medium text-blue-700">
          <ScanLine className="h-4 w-4 flex-shrink-0" />
          <span>
            Value <code className="bg-blue-100 px-1 rounded">{pending.value}</code> selected —
            now click a target field on the right to assign it.
          </span>
          <button onClick={() => setPending(null)} className="ml-auto hover:text-blue-900">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-5 gap-5">
        {/* Left: Machine output preview */}
        <div className="col-span-2 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#1a1a1a]">Machine Output Preview</h3>
            <span
              className={cn(
                'text-[11px] px-2 py-0.5 rounded-full font-medium',
                format === 'csv'
                  ? 'bg-blue-100 text-blue-700'
                  : format === 'key-value'
                  ? 'bg-purple-100 text-purple-700'
                  : 'bg-gray-100 text-gray-600'
              )}
            >
              {format === 'csv' ? 'CSV / Tabular' : format === 'key-value' ? 'Key-Value' : 'Raw Text'}
            </span>
          </div>

          <div className="border border-gray-200 rounded-xl overflow-hidden">
            {/* CSV table */}
            {format === 'csv' && csvRows.length > 0 && (
              <div className="overflow-auto max-h-80">
                <table className="w-full text-xs font-mono">
                  <thead className="bg-gray-50 border-b border-gray-200 sticky top-0">
                    <tr>
                      {csvRows[0].map((_, ci) => (
                        <th key={ci} className="px-3 py-2 text-left text-[#64748b] font-medium">
                          Col {ci}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {csvRows.map((row, ri) => (
                      <tr key={ri} className="border-b border-gray-100 hover:bg-blue-50/60">
                        {row.map((cell, ci) => (
                          <td
                            key={ci}
                            className={cn(
                              'px-3 py-2 cursor-pointer select-none transition-colors',
                              pending?.columnIndex === ci
                                ? 'bg-blue-100 text-blue-800'
                                : 'hover:bg-blue-50 hover:text-blue-700'
                            )}
                            onClick={() =>
                              setPending({
                                value: cell,
                                strategy: 'csv-column',
                                columnIndex: ci,
                              })
                            }
                            title="Click to select this value"
                          >
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Key-value list */}
            {format === 'key-value' && kvPairs.length > 0 && (
              <div className="divide-y divide-gray-100 max-h-80 overflow-y-auto">
                {kvPairs.map((kv, i) => (
                  <div
                    key={i}
                    className={cn(
                      'flex items-center justify-between gap-2 px-3 py-2.5 cursor-pointer transition-colors hover:bg-blue-50',
                      pending?.key === kv.key ? 'bg-blue-100' : ''
                    )}
                    onClick={() =>
                      setPending({
                        value: kv.value,
                        strategy: 'key-value',
                        key: kv.key,
                      })
                    }
                    title="Click to select this key-value pair"
                  >
                    <span className="text-xs font-mono font-medium text-[#003a70] truncate max-w-[45%]">
                      {kv.key}
                    </span>
                    <span
                      className={cn(
                        'text-xs font-mono px-2 py-0.5 rounded-md',
                        pending?.key === kv.key
                          ? 'bg-blue-200 text-blue-800'
                          : 'bg-gray-100 text-[#1a1a1a]'
                      )}
                    >
                      {kv.value}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Raw text */}
            {format === 'raw' && (
              <div className="p-3 max-h-80 overflow-y-auto">
                <p className="text-[11px] text-[#64748b] mb-2">
                  Select a number by dragging, then click a target field.
                </p>
                <pre
                  className="font-mono text-xs text-[#1a1a1a] whitespace-pre-wrap leading-relaxed select-text"
                  onMouseUp={() => {
                    const sel = window.getSelection()?.toString().trim() ?? '';
                    if (sel && /[\d.,-]+/.test(sel)) {
                      setPending({
                        value: sel,
                        strategy: 'regex',
                        pattern: sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
                        matchGroup: 0,
                      });
                    }
                  }}
                >
                  {capturedSample || '(no sample)'}
                </pre>
              </div>
            )}

            {!capturedSample && (
              <div className="px-4 py-8 text-center text-xs text-[#64748b]">
                No sample captured yet
              </div>
            )}
          </div>
        </div>

        {/* Right: target fields */}
        <div className="col-span-3 flex flex-col gap-3">
          <h3 className="text-sm font-semibold text-[#1a1a1a]">
            Target Fields — {targetForm.replace('_', ' ')}
          </h3>

          <div className="space-y-2 max-h-[480px] overflow-y-auto pr-1">
            {fields.map((f) => {
              const mapping = getMappingForField(f.field);
              const isExpanded = expandedField === f.field;

              return (
                <div
                  key={f.field}
                  className={cn(
                    'rounded-xl border transition-all duration-150',
                    mapping
                      ? 'border-green-300 bg-green-50/60'
                      : pending
                      ? 'border-[#003a70]/30 hover:border-[#003a70] hover:bg-[#003a70]/5 cursor-pointer'
                      : 'border-gray-200 bg-white'
                  )}
                  onClick={() => {
                    if (pending) {
                      assignField(f.field, f.label, pending);
                    }
                  }}
                >
                  <div className="px-3 py-2.5 flex items-center justify-between gap-2">
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-semibold text-[#1a1a1a] truncate">
                        {f.label}
                      </div>
                      <div className="text-[11px] text-[#64748b] font-mono mt-0.5">{f.field}</div>
                    </div>

                    <div className="flex items-center gap-2 flex-shrink-0">
                      {mapping ? (
                        <>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-green-100 text-green-700 text-[11px] font-medium rounded-full">
                            <CheckCircle2 className="h-3 w-3" />
                            {mapping.strategy === 'csv-column'
                              ? `Col ${mapping.columnIndex}`
                              : mapping.strategy === 'key-value'
                              ? mapping.key
                              : 'regex'}
                          </span>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedField(isExpanded ? null : f.field);
                            }}
                            className="text-[#64748b] hover:text-[#1a1a1a] transition-colors"
                          >
                            {isExpanded ? (
                              <ChevronUp className="h-4 w-4" />
                            ) : (
                              <ChevronDown className="h-4 w-4" />
                            )}
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              clearMapping(f.field);
                            }}
                            className="text-red-400 hover:text-red-600 transition-colors"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </>
                      ) : (
                        <span className="text-[11px] text-[#64748b] px-2 py-0.5 bg-gray-100 rounded-full">
                          {pending ? 'Click to assign' : 'Unassigned'}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Transform accordion */}
                  {mapping && isExpanded && (
                    <div
                      className="border-t border-green-200 px-3 py-3 bg-white/60 rounded-b-xl"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="text-[11px] font-semibold text-[#64748b] mb-2 uppercase tracking-wide">
                        Transform
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-[#64748b] mb-1">Multiplier</label>
                          <input
                            type="number"
                            step="any"
                            placeholder="1"
                            className="w-full px-2 py-1.5 text-xs border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#003a70]/20"
                            value={mapping.multiplier ?? ''}
                            onChange={(e) =>
                              updateTransform(
                                f.field,
                                e.target.value ? parseFloat(e.target.value) : undefined,
                                mapping.offset
                              )
                            }
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-[#64748b] mb-1">Offset</label>
                          <input
                            type="number"
                            step="any"
                            placeholder="0"
                            className="w-full px-2 py-1.5 text-xs border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#003a70]/20"
                            value={mapping.offset ?? ''}
                            onChange={(e) =>
                              updateTransform(
                                f.field,
                                mapping.multiplier,
                                e.target.value ? parseFloat(e.target.value) : undefined
                              )
                            }
                          />
                        </div>
                      </div>

                      {/* Advanced regex */}
                      <details className="mt-2">
                        <summary className="text-[11px] text-[#003a70] cursor-pointer select-none font-medium hover:underline">
                          Advanced: Custom Regex Pattern
                        </summary>
                        <div className="mt-2 grid grid-cols-3 gap-2">
                          <div className="col-span-2">
                            <label className="block text-xs text-[#64748b] mb-1">Pattern</label>
                            <input
                              className="w-full px-2 py-1.5 text-xs font-mono border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#003a70]/20"
                              placeholder="(\d+\.?\d*)"
                              value={mapping.pattern ?? ''}
                              onChange={(e) =>
                                dispatch({
                                  type: 'UPDATE_MAPPING',
                                  payload: { id: mapping.id, updates: { pattern: e.target.value, strategy: 'regex' } },
                                })
                              }
                            />
                          </div>
                          <div>
                            <label className="block text-xs text-[#64748b] mb-1">Group</label>
                            <input
                              type="number"
                              min={0}
                              className="w-full px-2 py-1.5 text-xs border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#003a70]/20"
                              placeholder="1"
                              value={mapping.matchGroup ?? ''}
                              onChange={(e) =>
                                dispatch({
                                  type: 'UPDATE_MAPPING',
                                  payload: { id: mapping.id, updates: { matchGroup: parseInt(e.target.value) } },
                                })
                              }
                            />
                          </div>
                        </div>
                      </details>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Summary */}
          <div className="text-xs text-[#64748b] text-right">
            {mappings.length} of {fields.length} fields mapped
          </div>
        </div>
      </div>
    </div>
  );
};

export default Step3Mapper;
