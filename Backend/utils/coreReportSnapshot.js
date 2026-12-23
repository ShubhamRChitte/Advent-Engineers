const recorded = value => value !== undefined && value !== null && String(value).trim() !== '';

function readyVendor(core) {
  return [core.testResults?.vendorCoreNo, core.vendorCoreNo].find(value => recorded(value) && value !== core.coreId && value !== core.batchId) || '';
}

function scalarSpecification(...sources) {
  const single = values => Array.isArray(values) && values.length === 1 ? values[0] : undefined;
  const specifications = sources.filter(Boolean).map(spec => ({
    fluxTesla: spec.fluxTesla ?? single(spec.bsatGauss),
    voltageV: spec.voltageV ?? single(spec.setMilliVolt),
    iexLimitMa: spec.iexLimitMa ?? single(spec.leLimitMa),
  }));
  return Object.fromEntries(['fluxTesla', 'voltageV', 'iexLimitMa'].map(field => [field, specifications.map(spec => spec[field]).find(recorded)]));
}

function readyReportGroup(core, batch) {
  const batchRow = (batch?.readings || []).find(row => row.internalCoreNo === core.coreId);
  const reading = {...batchRow, ...core.testResults};
  const date = reading.date || core.testedAt;
  const row = {
    date: date ? (/^\d{2}\/\d{2}\/\d{4}$/.test(String(date)) ? date : new Date(date).toLocaleDateString('en-GB')) : '',
    vendorCoreNo: readyVendor(core),
    internalCoreNo: core.coreId,
    result: reading.result || (reading.status === 'PASS' ? 'P' : ''),
  };
  if (core.coreType === 'Metering') row.measuredMa = reading.measuredMa || [];
  else row.value = reading.value ?? reading.singleValue ?? reading.measuredMa?.[0] ?? '';
  const testSetup = {...batch?.testSetup, ...core.testSetup};
  testSetup.coreSizeMm = {...batch?.testSetup?.coreSizeMm, ...core.testSetup?.coreSizeMm};
  const limits = {...batch?.testLimits, ...core.testLimits};
  return {
    coreName: core.coreType,
    coreType: core.coreType,
    testSetup,
    ...(core.coreType === 'Metering' ? {testLimits: limits} : {testSpecification: scalarSpecification(core.testLimits, batch?.testLimits)}),
    testedBy: core.testedBy || reading.testedBy || 'Not recorded',
    tableData: [row],
  };
}

// A replacement owns its readings and setup. Never relabel the failed core's row.
function replaceReportCore(groups, oldCoreId, replacement) {
  return groups.flatMap(group => {
    if (group.coreType !== replacement.coreType || !(group.tableData || []).some(row => row.internalCoreNo === oldCoreId)) return [group];
    const remaining = group.tableData.filter(row => row.internalCoreNo !== oldCoreId);
    return remaining.length ? [{...group, tableData: remaining}, replacement] : [replacement];
  });
}

function sourceIssues(group, row, core) {
  const issues = [];
  const vendor = readyVendor(core);
  if (vendor && recorded(row.vendorCoreNo) && String(row.vendorCoreNo).trim() !== String(vendor).trim()) {
    issues.push(`Core ${row.internalCoreNo}: saved vendor "${row.vendorCoreNo}" differs from the tested core vendor "${vendor}".`);
  }
  const source = core.testResults || {};
  const original = group.coreType === 'Metering' ? source.measuredMa : source.value ?? source.singleValue ?? source.measuredMa?.[0];
  const saved = group.coreType === 'Metering' ? row.measuredMa : row.value ?? row.measuredMa?.[0];
  const normalise = value => Array.isArray(value) ? value.map(normalise) : recorded(value) && Number.isFinite(Number(value)) ? Number(value) : value;
  if (recorded(original) && recorded(saved) && JSON.stringify(normalise(original)) !== JSON.stringify(normalise(saved))) {
    issues.push(`Core ${row.internalCoreNo}: saved readings differ from the tested core readings. Review the original test before correcting this report.`);
  }
  return issues;
}

module.exports = {readyVendor, scalarSpecification, readyReportGroup, replaceReportCore, sourceIssues};
