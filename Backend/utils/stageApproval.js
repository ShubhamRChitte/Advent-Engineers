const AccuracyLimit = require('../models/AccuracyLimit.cjs');

const STAGES = {
  secondary: { department: 'Secondary Test', next: 'primary', label: 'Secondary Testing' },
  primary: { department: 'Primary Test', next: 'final', label: 'Primary Testing' },
  final: { department: 'Final Test', next: 'shipped', label: 'Final Testing' },
};

function pendingStages(stage) {
  const pipeline = ['core', 'secondary', 'primary', 'heating', 'final'];
  return [...pipeline.slice(0, pipeline.indexOf(stage) + 1), 'secondary_failed', 'admin_review'];
}

function canTestStage(user, transformer, stage) {
  if (user.designation === 'Admin') return true;
  const departments = user.departments?.length ? user.departments : String(user.department || '').split(',').map(d => d.trim());
  const assigned = transformer.assignments?.[`${stage}_tester`];
  const names = [user.fullName, user.name, `${user.fullName} (${user.employeeId})`].filter(Boolean);
  return departments.includes(STAGES[stage]?.department) && names.some(name => String(name).toLowerCase() === String(assigned).toLowerCase());
}

// Empty strings, partial numbers and non-finite values must never become passing readings.
function numeric(value) {
  if (value === null || value === undefined || String(value).trim() === '') return NaN;
  return Number(String(value).trim().replace(/%$/, ''));
}

const normaliseClass = value => String(value || '').trim().toUpperCase().replace(/\s/g, '');
const coreClass = core => normaliseClass(core.accuracyClass || core.protectionClass || core.class);

async function stageReadiness(transformer, order, stage) {
  const data = transformer.testHistory?.[`${stage}_test`];
  if (!data || data.status === 'Failed') return 'Testing is incomplete or failed.';
  const limits = await AccuracyLimit.find({ transformerType: 'CT' }).lean();
  for (const [index, core] of (order.coreDetails || []).entries()) {
    const type = core.coreType.toLowerCase();
    const requiredClass = coreClass(core);
    const assigned = data.coreAssignments?.find(slot => slot.coreNumber === index + 1 && slot.coreType === type)?.coreId;
    const blocks = (data[`${type}_results`] || []).filter(b =>
      (!assigned || (b.internalCoreNo || b.coreId || data[`${type}CoreId`]) === assigned) &&
      (!requiredClass || normaliseClass(b.accuracyClass || b.protectionClass || requiredClass) === requiredClass));
    const requiredCount = assigned ? 1 : order.coreDetails.filter(c => c.coreType === core.coreType && coreClass(c) === requiredClass).length;
    const ids = new Set(blocks.map(b => b.internalCoreNo || b.coreId || data[`${type}CoreId`]).filter(Boolean));
    if (!blocks.length || ids.size < requiredCount) return `Missing ${core.coreType} core readings.`;
    for (const block of blocks) {
      // Older orders may leave Protection/PS class blank. Validate the actual
      // tested class instead of discarding those recorded readings as missing.
      const testedClass = requiredClass || normaliseClass(block.accuracyClass || block.protectionClass);
      const config = limits.find(l => l.coreType === type && (type === 'ps' ||
        (testedClass && normaliseClass(l.accuracyClass || l.protectionClass) === testedClass)));
      if (!config) return `No configured limits for ${core.coreType} ${testedClass || '(class not recorded)'}.`;
      if (type === 'metering') {
        if (!block.rows?.length || config.limits.some(limit => !block.rows.some(row => row.current === limit.load))) return 'Metering readings are incomplete.';
        for (const row of block.rows) {
          const limit = config.limits.find(l => l.load === row.current);
          if (!limit) return 'Unknown metering load.';
          for (const field of ['r100', 'p100', 'r25', 'p25']) {
            const bound = field.startsWith('r') ? limit.ratioLimit : limit.phaseLimit;
            if (bound == null) continue;
            const value = numeric(row[field]);
            if (!Number.isFinite(value) || Math.abs(value) >= bound) return 'Metering readings are incomplete or out of limits.';
          }
        }
      } else if (type === 'protection') {
        for (const [field, bound] of [['ratioError100', config.maxCurrentError], ['phaseError', config.maxPhaseError], ['compositeError', config.maxCompositeError]]) {
          if (bound == null) continue;
          const value = numeric(block[field]);
          if (!Number.isFinite(value) || Math.abs(value) >= bound) return 'Protection readings are incomplete or out of limits.';
        }
      } else {
        const values = ['turnRatioError', 'resistance', 'vk', 'iexVk', 'iex11Vk'].map(f => numeric(block[f]));
        if (values.some(v => !Number.isFinite(v)) || values.slice(1).some(v => v < 0) ||
          Math.abs(values[0]) >= config.psRatioErrorLimit || values[4] > values[3] * config.psExcitationMultiplier) {
          return 'PS readings are incomplete or out of limits.';
        }
      }
    }
  }
  if (stage === 'final') {
    for (const field of ['polarityResult', 'hvSecondaryWinding', 'hvPrimaryWinding', 'hvBetweenCore', 'ovitTest']) {
      if (data[field] !== 'Pass') return 'Complete all final electrical tests before approval.';
    }
    for (const [field, minimum] of [['meggarPrimaryToSecondary', 1000], ['meggarPrimaryToEarth', 1000], ['meggarSecondaryToEarth', 500], ['meggarCoreToCore', 200]]) {
      const value = String(data[field] || '').trim();
      const match = value.match(/^(>?\s*)(\d+(?:\.\d+)?)\s*(?:MOhm|MΩ)?$/i);
      if (value.toLowerCase() !== 'ok' && (!match || Number(match[2]) < minimum)) return 'Final insulation readings are missing or below limits.';
    }
  }
  return null;
}

module.exports = { STAGES, canTestStage, numeric, stageReadiness, pendingStages };
