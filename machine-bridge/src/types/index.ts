export type ConnectionType = 'serial' | 'file-watcher' | 'modbus-tcp' | 'tcp-stream' | 'manual';

export type TargetForm =
  | 'CORE_TESTING'
  | 'SECONDARY_TESTING'
  | 'PRIMARY_TESTING'
  | 'FINAL_TESTING'
  | 'PT_PRETEST'
  | 'PT_TESTING';

export type ExtractionStrategy =
  | 'csv-column'
  | 'key-value'
  | 'regex'
  | 'modbus-register'
  | 'json-path';

export type DataSource = 'manual' | 'machine_auto' | 'machine_overridden';

export interface FieldMapping {
  id: string;
  targetField: string;
  targetLabel: string;
  strategy: ExtractionStrategy;
  // CSV column
  columnIndex?: number;
  // Key-value
  key?: string;
  // Regex
  pattern?: string;
  matchGroup?: number;
  // Modbus
  registerAddress?: number;
  // JSON path
  jsonPath?: string;
  // Transform
  multiplier?: number;
  offset?: number;
}

export interface MachineProfile {
  id: string;
  profileName: string;
  machineType: string;
  targetForm: TargetForm;
  connection: {
    type: ConnectionType;
    // Serial
    port?: string;
    baudRate?: number;
    dataBits?: number;
    stopBits?: number;
    parity?: string;
    lineDelimiter?: string;
    recordDelimiter?: string;
    // File watcher
    watchPath?: string;
    filePattern?: string;
    // Modbus TCP
    host?: string;
    modbusPort?: number;
    unitId?: number;
    // TCP Stream
    tcpHost?: string;
    tcpPort?: number;
  };
  mappings: FieldMapping[];
  createdAt: string;
  updatedAt: string;
  isActive: boolean;
  capturedSample?: string;
}

export interface LiveReading {
  id: string;
  profileId: string;
  profileName: string;
  targetForm: TargetForm;
  timestamp: Date;
  rawData: string;
  mappedFields: Record<string, string | number>;
  status: 'dispatched' | 'pending' | 'error';
  error?: string;
}

export interface ConnectionStatus {
  profileId: string;
  connected: boolean;
  lastSeen?: Date;
  error?: string;
}

export const TARGET_FORM_FIELDS: Record<TargetForm, { field: string; label: string }[]> = {
  CORE_TESTING: [
    { field: 'value1000', label: 'Exciting Current @ 1000G (mA)' },
    { field: 'value3000', label: 'Exciting Current @ 3000G (mA)' },
    { field: 'value5000', label: 'Exciting Current @ 5000G (mA)' },
    { field: 'value7000', label: 'Exciting Current @ 7000G (mA)' },
    { field: 'singleValue', label: 'Exciting Current (mA)' },
    { field: 'coreVendorNo', label: 'Core Vendor No.' },
    { field: 'remark', label: 'Remark' },
  ],
  SECONDARY_TESTING: [
    { field: 'ratioError', label: 'Ratio Error (%)' },
    { field: 'phaseError', label: 'Phase Error (min)' },
    { field: 'secondaryResistance', label: 'Secondary Resistance (Ohm)' },
    { field: 'compositeError', label: 'Composite Error (%)' },
    { field: 'kneepointVoltage', label: 'Knee-Point Voltage (V)' },
    { field: 'excitingCurrent', label: 'Exciting Current (mA)' },
  ],
  PRIMARY_TESTING: [
    { field: 'ratioError', label: 'Ratio Error (%)' },
    { field: 'phaseError', label: 'Phase Error (min)' },
    { field: 'highVoltageLeakage', label: 'HV Leakage (mA)' },
    { field: 'insulationResistance', label: 'Insulation Resistance (MOhm)' },
    { field: 'turns', label: 'Turns Ratio' },
  ],
  FINAL_TESTING: [
    { field: 'ratioError5pct', label: 'Ratio Error @ 5% (%)' },
    { field: 'ratioError20pct', label: 'Ratio Error @ 20% (%)' },
    { field: 'ratioError50pct', label: 'Ratio Error @ 50% (%)' },
    { field: 'ratioError100pct', label: 'Ratio Error @ 100% (%)' },
    { field: 'ratioError120pct', label: 'Ratio Error @ 120% (%)' },
    { field: 'phaseError5pct', label: 'Phase Error @ 5% (min)' },
    { field: 'phaseError20pct', label: 'Phase Error @ 20% (min)' },
    { field: 'phaseError50pct', label: 'Phase Error @ 50% (min)' },
    { field: 'phaseError100pct', label: 'Phase Error @ 100% (min)' },
    { field: 'phaseError120pct', label: 'Phase Error @ 120% (min)' },
    { field: 'alf', label: 'Accuracy Limit Factor (ALF)' },
    { field: 'isf', label: 'Instrument Security Factor (ISF)' },
  ],
  PT_PRETEST: [],
  PT_TESTING: [
    { field: 'ratioError', label: 'Ratio Error (%)' },
    { field: 'phaseError', label: 'Phase Error (min)' },
    { field: 'burdenVA', label: 'Burden (VA)' },
    { field: 'insulationResistance', label: 'Insulation Resistance (MOhm)' },
  ],
};

export const TARGET_FORM_LABELS: Record<TargetForm, string> = {
  CORE_TESTING: 'Core Testing',
  SECONDARY_TESTING: 'Secondary Testing',
  PRIMARY_TESTING: 'Primary Testing',
  FINAL_TESTING: 'Final Testing',
  PT_PRETEST: 'PT Pretesting',
  PT_TESTING: 'PT Final Testing',
};

export const CONNECTION_TYPE_LABELS: Record<ConnectionType, string> = {
  serial: 'Serial / COM Port',
  'file-watcher': 'File Watcher',
  'modbus-tcp': 'Modbus TCP',
  'tcp-stream': 'TCP Stream',
  manual: 'Manual / No Machine',
};

// Match the actual receiving forms; old profile keys remain supported as aliases.
const ctFields = [
  ['r100', 'Ratio Error at 100% burden (%)'], ['p100', 'Phase Error at 100% burden (min)'],
  ['r25', 'Ratio Error at 25% burden (%)'], ['p25', 'Phase Error at 25% burden (min)'],
  ['resistance', 'Resistance (Ohm)'], ['vk', 'Knee-Point Voltage (V)'], ['vkVal', '1.1 Vk (V)'],
  ['iexVk', 'Iex at Vk (mA)'], ['iex11Vk', 'Iex at 1.1 Vk (mA)'],
  ['excitationCurrent', 'Protection Excitation Current (A)'], ['secondaryLimitingVoltage', 'Secondary Limiting Voltage (V)'], ['alf', 'ALF'],
];
const electricalFields = [
  ['polarityResult', 'Polarity (Pass/Fail)'], ['meggarPrimaryToSecondary', 'IR Primary to Secondary (MOhm)'],
  ['meggarPrimaryToEarth', 'IR Primary to Earth (MOhm)'], ['meggarSecondaryToEarth', 'IR Secondary to Earth (MOhm)'],
  ['meggarCoreToCore', 'IR Core to Core (MOhm)'], ['hvSecondaryWinding', 'Secondary HV (Pass/Fail)'],
  ['hvPrimaryWinding', 'Primary HV (Pass/Fail)'], ['hvBetweenCore', 'Inter-Core HV (Pass/Fail)'], ['ovitTest', 'OVIT (Pass/Fail)'],
];
for (const form of ['SECONDARY_TESTING', 'PRIMARY_TESTING', 'FINAL_TESTING'] as TargetForm[]) {
  for (const [field, label] of ctFields) if (!TARGET_FORM_FIELDS[form].some(item => item.field === field)) TARGET_FORM_FIELDS[form].push({ field, label });
}
for (const [field, label] of electricalFields) TARGET_FORM_FIELDS.FINAL_TESTING.push({ field, label });
for (const form of ['PT_PRETEST', 'PT_TESTING'] as TargetForm[]) {
  for (const [field, label] of ctFields.slice(0, 4)) TARGET_FORM_FIELDS[form].push({ field, label });
}
for (const fields of Object.values(TARGET_FORM_FIELDS)) {
  for (const field of ['transformerId', 'coreId', 'coreType', 'ratio', 'percentage', 'burden']) fields.push({ field, label: field + ' (target)' });
}

for (const [field, label] of [
  ['primaryToSecondary', 'PT IR Primary to Secondary (GOhm)'],
  ['primaryToEarth', 'PT IR Primary to Earth (GOhm)'], ['secondaryToEarth', 'PT IR Secondary to Earth (GOhm)'],
  ['polarityTesting', 'PT Polarity (OK/NOT OK)'], ['hvSecondary', 'PT Secondary HV (OK/NOT OK)'],
  ['hvPrimary', 'PT Primary HV (OK/NOT OK)'], ['inducedOverVoltage', 'PT Induced Overvoltage (OK/NOT OK)'],
]) TARGET_FORM_FIELDS.PT_TESTING.push({ field, label });
