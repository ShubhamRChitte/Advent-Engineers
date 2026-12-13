import type { MachineReadingPayload } from './useMachineBridge';

export interface MachineContext {
  transformerId?: string | string[];
  coreId?: string;
  coreType?: string;
}

const clean = (value: unknown) => String(value).trim().toLowerCase().replace(/\s/g, '');

export function matchesMachineContext(reading: MachineReadingPayload, context: MachineContext = {}) {
  const fields = { ...reading.mappedFields, ...reading.metadata };
  for (const [key, aliases] of Object.entries({ transformerId: ['transformerId', 'uniqueId'], coreId: ['coreId', 'internalCoreNo'], coreType: ['coreType'] })) {
    const expected = context[key as keyof MachineContext];
    const supplied = aliases.map(alias => fields[alias]).filter(value => value !== undefined && value !== '');
    if (expected && supplied.some(value => ![expected].flat().some(id => clean(id) === clean(value)))) return false;
  }
  return true;
}

export function normalizeMachineFields(fields: Record<string, string | number>) {
  const mapped = { ...fields };
  const alias = (key: string, value: string | number | undefined) => {
    if (mapped[key] === undefined && value !== undefined) mapped[key] = value;
  };
  alias('resistance', fields.secondaryResistance);
  alias('ratioError100', fields.ratioError100pct);
  alias('vk', fields.kneepointVoltage);
  alias('iexVk', fields.excitingCurrent); // Legacy preset current is explicitly in mA.
  if (fields.excitingCurrent !== undefined && Number.isFinite(Number(fields.excitingCurrent))) alias('excitationCurrent', Number(fields.excitingCurrent) / 1000);
  if (mapped.vk !== undefined && Number.isFinite(Number(mapped.vk))) alias('vkVal', Number((Number(mapped.vk) * 1.1).toFixed(2)));
  return mapped;
}

export function applyPTReading(report: any, reading: MachineReadingPayload, pretest: boolean) {
  if (!report) return report;
  const fields = reading.mappedFields;
  let result = report;
  if (!pretest) {
    const patch: Record<string, string> = {};
    for (const field of ['primaryToSecondary', 'primaryToEarth', 'secondaryToEarth']) {
      if (fields[field] !== undefined && Number.isFinite(Number(fields[field]))) patch[field] = String(fields[field]);
    }
    for (const field of ['polarityTesting', 'hvSecondary', 'hvPrimary', 'inducedOverVoltage']) {
      const value = String(fields[field] ?? '');
      if (/^(pass|ok|p)$/i.test(value)) patch[field] = 'OK';
      else if (/^(fail|not ok|f)$/i.test(value)) patch[field] = 'NOT OK';
    }
    if (Object.keys(patch).length) result = { ...report, finalTesting: { ...report.finalTesting, ...patch } };
  }
  const section = pretest ? report.preTesting : report.accuracyTest;
  const core = reading.metadata?.coreId ?? fields.coreId ?? (Object.keys(section || {}).length === 1 ? Object.keys(section)[0] : undefined);
  const point = reading.metadata?.percentage ?? fields.percentage;
  const points = core && section?.[core];
  const percentage = point ?? (!pretest && points && Object.keys(points).length === 1 ? Object.keys(points)[0] : undefined);
  const row = pretest ? points : points?.[percentage];
  if (!row) return result;
  const burden = String(reading.metadata?.burden ?? fields.burden ?? '100');
  if (!['25', '100'].includes(burden)) return report;
  const patch: Record<string, string> = {};
  for (const field of ['ratioError100', 'phaseError100', 'ratioError25', 'phaseError25']) {
    if (fields[field] !== undefined) patch[field] = String(fields[field]);
  }
  for (const [from, to] of [['r100', 'ratioError100'], ['p100', 'phaseError100'], ['r25', 'ratioError25'], ['p25', 'phaseError25'], ['ratioError', 'ratioError' + burden], ['phaseError', 'phaseError' + burden]]) {
    if (fields[from] !== undefined && patch[to] === undefined) patch[to] = String(fields[from]);
  }
  if (!Object.keys(patch).length) return result;
  const sectionKey = pretest ? 'preTesting' : 'accuracyTest';
  return { ...result, [sectionKey]: { ...section, [core]: pretest ? { ...row, ...patch } : { ...points, [percentage]: { ...row, ...patch } } } };
}

export function machineRatioIndex(rows: any[], reading: MachineReadingPayload) {
  const ratio = reading.metadata?.ratio ?? reading.mappedFields.ratio;
  if (ratio !== undefined) return rows.findIndex(row => clean(row.ratioValue ?? row.ratio) === clean(ratio));
  const index = reading.metadata?.ratioIdx;
  if (index === undefined) return rows.length === 1 ? 0 : -1;
  return Number.isInteger(Number(index)) && Number(index) >= 0 && Number(index) < rows.length ? Number(index) : -1;
}

export function applyMeteringReading(rows: any[], reading: MachineReadingPayload) {
  const fields = reading.mappedFields;
  const percentage = reading.metadata?.percentage ?? fields.percentage;
  const index = reading.metadata?.rowIndex;
  if (index !== undefined && (!Number.isInteger(Number(index)) || Number(index) < 0 || Number(index) >= rows.length)) return rows;
  return rows.map((row, rowIndex) => {
    const point = parseFloat(String(row.current));
    const isTarget = percentage !== undefined ? point === Number(percentage) : index !== undefined ? rowIndex === Number(index) : rows.length === 1;
    const patch: Record<string, string> = {};
    const burden = reading.metadata?.burden ?? fields.burden ?? '100';
    if (!['25', '100'].includes(String(burden))) return row;
    const suffix = String(burden);
    for (const [prefix, field] of [['ratioError', 'r'], ['phaseError', 'p']]) {
      const value = fields[`${prefix}${point}pct`];
      if (value !== undefined) patch[`${field}${suffix}`] = String(value);
    }
    if (isTarget) {
      for (const field of ['r100', 'p100', 'r25', 'p25']) if (fields[field] !== undefined) patch[field] = String(fields[field]);
      if (fields.ratioError !== undefined && patch[`r${suffix}`] === undefined) patch[`r${suffix}`] = String(fields.ratioError);
      if (fields.phaseError !== undefined && patch[`p${suffix}`] === undefined) patch[`p${suffix}`] = String(fields.phaseError);
    }
    return Object.keys(patch).length ? { ...row, ...patch } : row;
  });
}
