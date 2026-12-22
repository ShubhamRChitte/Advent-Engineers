const physicalSetup = setup => Object.fromEntries(['coreMaterial', 'description', 'coreSizeMm', 'turnsUsed', 'areaSqCm', 'mmp'].map(key => [key, setup?.[key]]));
function applyBatchConfig(batch, setup, limits) {
  const changed = (setup && JSON.stringify(physicalSetup(setup)) !== JSON.stringify(physicalSetup(batch.testSetup)))
    || (limits && JSON.stringify(limits) !== JSON.stringify(batch.testLimits));
  if (changed && batch.readings.some(row => row.measuredMa?.some(value => value != null) || row.value != null)) {
    batch.requiresRevalidation = true;
    batch.readings = batch.readings.map(row => /^PRE[_ ]TESTED$/.test(row.result) ? row : {...row, result: ''});
    batch.passedCount = batch.readings.filter(row => /^PRE[_ ]TESTED$/.test(row.result)).length;
  }
  if (setup) batch.testSetup = setup;
  if (limits) batch.testLimits = limits;
}
function revalidateBatch(batch) {
  const limits = batch.testLimits?.leLimitMa || [];
  batch.readings = batch.readings.map(row => {
    if (/^PRE[_ ]TESTED$/.test(row.result)) return row;
    const values = row.measuredMa || [];
    const complete = limits.length > 0 && values.length === limits.length && values.every(value => value !== null && value !== '' && Number.isFinite(Number(value))) && limits.every(limit => Number.isFinite(Number(limit)));
    return {...row, result: complete ? values.every((value, index) => Number(value) <= Number(limits[index])) ? 'P' : 'F' : ''};
  });
  batch.requiresRevalidation = false;
  batch.passedCount = batch.readings.filter(row => row.result === 'P' || /^PRE[_ ]TESTED$/.test(row.result)).length;
  batch.failedCount = (batch.discardedCount || 0) + batch.readings.filter(row => row.result === 'F').length;
}
module.exports = { applyBatchConfig, revalidateBatch };
