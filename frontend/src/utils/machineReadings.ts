import type { MachineReadingPayload } from './useMachineBridge';

export interface MachineContext {
  transformerId?: string | string[];
  coreId?: string;
  coreType?: string;
  batchId?: string;
  orderId?: string | string[];
}

const clean = (value: unknown) => String(value).trim().toLowerCase().replace(/\s/g, '');
const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const contextFields = ['transformerId', 'uniqueId', 'coreId', 'internalCoreNo', 'coreVendorNo', 'coreType', 'batchId', 'orderId', 'ratio', 'percentage', 'burden', 'fluxPoint', 'ptStage'];
const statusFields = ['polarityResult', 'hvSecondaryWinding', 'hvPrimaryWinding', 'hvBetweenCore', 'ovitTest', 'polarityTesting', 'hvSecondary', 'hvPrimary', 'inducedOverVoltage'];
const isRecord = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value);
export const isMachineNumber = (value: unknown): value is string | number =>
  (typeof value === 'number' || typeof value === 'string' && numeric.test(value.trim())) && Number.isFinite(Number(value));
const validIndex = (value: unknown, length: number) => isMachineNumber(value) && Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) < length;

export function isMachineReading(value: unknown): value is MachineReadingPayload {
  if (!isRecord(value) || value.type !== 'MACHINE_READING'
    || !['CORE_TESTING', 'SECONDARY_TESTING', 'PRIMARY_TESTING', 'FINAL_TESTING', 'PT_PRETEST', 'PT_TESTING'].includes(value.targetForm)
    || !isRecord(value.mappedFields)) return false;
  for (const field of ['readingId', 'profileId', 'profileName', 'source']) {
    if (value[field] !== undefined && (typeof value[field] !== 'string' || !value[field].trim() || value[field].length > 256)) return false;
  }
  if (value.timestamp !== undefined && (typeof value.timestamp !== 'string' || !Number.isFinite(Date.parse(value.timestamp)))) return false;
  if (value.metadata !== undefined && (!isRecord(value.metadata) || Object.entries(value.metadata).some(([key, item]) =>
    ['__proto__', 'constructor', 'prototype'].includes(key) || !['string', 'number', 'boolean'].includes(typeof item)
    || typeof item === 'number' && !Number.isFinite(item)))) return false;
  if (value.metadata?.complete !== undefined && typeof value.metadata.complete !== 'boolean') return false;
  if (contextFields.some(key => value.metadata?.[key] !== undefined && value.mappedFields[key] !== undefined
    && clean(value.metadata[key]) !== clean(value.mappedFields[key]))) return false;
  const entries = Object.entries(value.mappedFields);
  return entries.length > 0 && entries.length <= 128 && entries.some(([key]) => !contextFields.includes(key))
    && entries.every(([key, item]) => {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) return false;
      if (contextFields.includes(key) || key === 'remark') return (typeof item === 'string' && !!item.trim() && item.length <= 4096) || typeof item === 'number' && Number.isFinite(item);
      if (statusFields.includes(key)) return typeof item === 'string' && /^(pass|fail|ok|not ok|p|f)$/i.test(item.trim());
      return isMachineNumber(item);
    });
}

export function matchesMachineContext(reading: MachineReadingPayload, context: MachineContext = {}) {
  for (const [key, aliases] of Object.entries({
    transformerId: ['transformerId', 'uniqueId'], coreId: ['coreId', 'internalCoreNo'], coreType: ['coreType'], batchId: ['batchId'], orderId: ['orderId'],
  })) {
    const expected = context[key as keyof MachineContext];
    if (!expected || Array.isArray(expected) && !expected.length) continue;
    // Check both locations: metadata must never hide a conflicting mapped identity.
    const supplied = [reading.mappedFields, reading.metadata || {}].flatMap(fields => aliases.map(alias => fields[alias]))
      .filter(value => value !== undefined && value !== '');
    if (supplied.some(value => ![expected].flat().some(id => clean(id) === clean(value)))) return false;
  }
  return true;
}

export function normalizeMachineFields(fields: Record<string, string | number>) {
  const mapped = Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, typeof value === 'string' ? value.trim() : value]));
  const alias = (key: string, value: string | number | undefined) => {
    if (mapped[key] === undefined && value !== undefined) mapped[key] = value;
  };
  alias('resistance', fields.secondaryResistance);
  alias('ratioError100', fields.ratioError100pct);
  alias('vk', fields.kneepointVoltage);
  alias('iexVk', fields.excitingCurrent); // Legacy preset current is explicitly in mA.
  if (isMachineNumber(fields.excitingCurrent)) alias('excitationCurrent', Number(fields.excitingCurrent) / 1000);
  if (isMachineNumber(mapped.vk)) alias('vkVal', Number((Number(mapped.vk) * 1.1).toFixed(2)));
  return mapped;
}

export function applyPTReading(report: any, reading: MachineReadingPayload, pretest: boolean) {
  if (!report) return report;
  const fields = reading.mappedFields;
  let result = report;
  if (!pretest) {
    const patch: Record<string, string> = {};
    for (const field of ['primaryToSecondary', 'primaryToEarth', 'secondaryToEarth']) {
      if (isMachineNumber(fields[field])) patch[field] = String(fields[field]);
    }
    for (const field of ['polarityTesting', 'hvSecondary', 'hvPrimary', 'inducedOverVoltage']) {
      const value = String(fields[field] ?? '').trim();
      if (/^(pass|ok|p)$/i.test(value)) patch[field] = 'OK';
      else if (/^(fail|not ok|f)$/i.test(value)) patch[field] = 'NOT OK';
    }
    if (Object.keys(patch).length) result = { ...report, finalTesting: { ...report.finalTesting, ...patch } };
  }
  const section = pretest ? report.preTesting : report.accuracyTest;
  const core = reading.metadata?.coreId ?? fields.coreId ?? (Object.keys(section || {}).length === 1 ? Object.keys(section)[0] : undefined);
  const point = reading.metadata?.percentage ?? fields.percentage;
  const points = core && Object.prototype.hasOwnProperty.call(section || {}, core) ? section[core] : undefined;
  const percentage = point ?? (!pretest && points && Object.keys(points).length === 1 ? Object.keys(points)[0] : undefined);
  const row = pretest ? points : points && Object.prototype.hasOwnProperty.call(points, percentage) ? points[percentage] : undefined;
  if (!row) return result;
  const burden = String(reading.metadata?.burden ?? fields.burden ?? '100');
  if (!['25', '100'].includes(burden)) return result;
  const patch: Record<string, string> = {};
  for (const field of ['ratioError100', 'phaseError100', 'ratioError25', 'phaseError25']) {
    if (isMachineNumber(fields[field])) patch[field] = String(fields[field]);
  }
  for (const [from, to] of [['r100', 'ratioError100'], ['p100', 'phaseError100'], ['r25', 'ratioError25'], ['p25', 'phaseError25'], ['ratioError', 'ratioError' + burden], ['phaseError', 'phaseError' + burden]]) {
    if (isMachineNumber(fields[from]) && patch[to] === undefined) patch[to] = String(fields[from]);
  }
  if (!Object.keys(patch).length) return result;
  const sectionKey = pretest ? 'preTesting' : 'accuracyTest';
  return { ...result, [sectionKey]: { ...section, [core]: pretest ? { ...row, ...patch } : { ...points, [percentage]: { ...row, ...patch } } } };
}

export function machineRatioIndex(rows: any[], reading: MachineReadingPayload) {
  const ratio = reading.metadata?.ratio ?? reading.mappedFields.ratio;
  const index = reading.metadata?.ratioIdx;
  if (index !== undefined && !validIndex(index, rows.length)) return -1;
  if (ratio !== undefined) {
    const matches = rows.map((row, i) => clean(row.ratioValue ?? row.ratio) === clean(ratio) ? i : -1).filter(i => i >= 0);
    return matches.length === 1 && (index === undefined || Number(index) === matches[0]) ? matches[0] : -1;
  }
  return index === undefined ? rows.length === 1 ? 0 : -1 : Number(index);
}

export function applyMeteringReading(rows: any[], reading: MachineReadingPayload) {
  const fields = reading.mappedFields;
  const percentage = reading.metadata?.percentage ?? fields.percentage;
  const index = reading.metadata?.rowIndex;
  if (index !== undefined && !validIndex(index, rows.length)) return rows;
  if (percentage !== undefined && (!isMachineNumber(percentage) || !rows.some(row => parseFloat(String(row.current)) === Number(percentage)))) return rows;
  if (percentage !== undefined && index !== undefined && parseFloat(String(rows[Number(index)].current)) !== Number(percentage)) return rows;
  const burden = String(reading.metadata?.burden ?? fields.burden ?? '100');
  if (!['25', '100'].includes(burden)) return rows;
  return rows.map((row, rowIndex) => {
    const point = parseFloat(String(row.current));
    const isTarget = percentage !== undefined ? point === Number(percentage) : index !== undefined ? rowIndex === Number(index) : rows.length === 1;
    if ((percentage !== undefined || index !== undefined) && !isTarget) return row;
    const patch: Record<string, string> = {};
    for (const [prefix, field] of [['ratioError', 'r'], ['phaseError', 'p']]) {
      const value = fields[prefix + point + "pct"];
      if (isMachineNumber(value)) patch[field + burden] = String(value);
    }
    if (isTarget) {
      for (const field of ['r100', 'p100', 'r25', 'p25']) if (isMachineNumber(fields[field])) patch[field] = String(fields[field]);
      if (isMachineNumber(fields.ratioError) && patch['r' + burden] === undefined) patch['r' + burden] = String(fields.ratioError);
      if (isMachineNumber(fields.phaseError) && patch['p' + burden] === undefined) patch['p' + burden] = String(fields.phaseError);
    }
    return Object.keys(patch).length ? { ...row, ...patch } : row;
  });
}
