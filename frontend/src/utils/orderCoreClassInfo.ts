// Required classes come from the order. Tested classes are supplementary facts,
// never a replacement for a missing customer requirement.
export function orderCoreClassInfo(details: any[], index: number, units: any[]) {
  const core = details[index] || {};
  const requiredClass = String(core.accuracyClass || core.protectionClass || core.class || '').trim();
  const type = String(core.coreType || '').toLowerCase();
  const singleSlot = details.filter(slot => String(slot.coreType).toLowerCase() === type).length === 1;
  const tested = new Set<string>();
  if (!requiredClass) for (const unit of units) {
    const assigned = unit.testHistory?.secondary_test?.coreAssignments?.find((slot: any) => slot.coreNumber === index + 1 && String(slot.coreType).toLowerCase() === type)?.coreId;
    for (const stage of ['secondary', 'primary', 'final']) {
      for (const row of unit.testHistory?.[stage + '_test']?.[type + '_results'] || []) {
        const matches = assigned ? (row.internalCoreNo || row.coreId) === assigned : row.coreNumber ? row.coreNumber === index + 1 : singleSlot;
        const value = String(row.accuracyClass || row.protectionClass || '').trim();
        if (matches && value) tested.add(value.toUpperCase());
      }
    }
  }
  return {requiredClass, testedClasses: [...tested].sort()};
}
