const text = (value: unknown) => value == null ? '' : String(value).trim();
const normalise = (value: unknown) => text(value).toUpperCase().replace(/\s/g, '');

// A warning compares recorded requirements only; missing metadata is never a match.
export function coreReplacementCompatibility(core: any, order: any, coreNumber: number | undefined, coreType: string, oldCoreId?: string) {
  if (!core) return {mismatches: [] as string[], unverified: [] as string[]};
  const type = coreType.toLowerCase();
  const details = order?.coreDetails || [];
  const numbered = coreNumber ? details[coreNumber - 1] : null;
  const candidates = details.filter((slot: any) => normalise(slot.coreType) === normalise(coreType));
  const slot = numbered && normalise(numbered.coreType) === normalise(coreType) ? numbered : candidates.length === 1 ? candidates[0] : null;
  const mismatches: string[] = [], unverified: string[] = [];
  if (normalise(core.coreType) !== normalise(coreType)) mismatches.push(`Core type: order requires ${coreType}; selected core is ${core.coreType || 'not recorded'}.`);
  const requiredClass = text(slot?.accuracyClass || slot?.protectionClass || slot?.class);
  const actualClass = text(core.specifications?.class || core.testSetup?.class || core.testResults?.accuracyClass || core.testResults?.protectionClass);
  if (requiredClass && actualClass && normalise(requiredClass) !== normalise(actualClass)) mismatches.push(`Accuracy class: order requires ${requiredClass}; selected core is ${actualClass}.`);
  if (requiredClass && !actualClass) unverified.push(`The selected core has no recorded accuracy class to compare with ${requiredClass}.`);
  if (!requiredClass && type !== 'ps') unverified.push(`The order does not specify the accuracy class for this ${coreType} slot.`);
  if (!slot && candidates.length > 1) unverified.push('Select the correct order core slot to verify its requirements.');
  const original = (order?.reportData || []).find((group: any) => normalise(group.coreType) === normalise(coreType) &&
    oldCoreId && group.tableData?.some((row: any) => row.internalCoreNo === oldCoreId));
  const requiredSize = original?.testSetup?.coreSizeMm, actualSize = core.testSetup?.coreSizeMm;
  const dimensions = (size: any) => ['id', 'od', 'height'].map(field => text(size?.[field]));
  const recordedSize = (size: string[]) => size.every(value => value !== '' && Number.isFinite(Number(value)) && Number(value) > 0);
  if (recordedSize(dimensions(requiredSize))) {
    if (!recordedSize(dimensions(actualSize))) unverified.push('The selected core has incomplete dimensions to compare with the order\'s tested core.');
    else if (dimensions(requiredSize).some((value, i) => Number(value) !== Number(dimensions(actualSize)[i]))) mismatches.push(`Core dimensions (ID / OD / height): the order's tested core is ${dimensions(requiredSize).join(' / ')} mm; selected core is ${dimensions(actualSize).join(' / ')} mm.`);
  }
  const requiredRatios = (Array.isArray(order?.ratio) ? order.ratio : [order?.ratio]).map(text).filter(Boolean);
  const recordedRatio = text(core.specifications?.ratio);
  const ratios = (recordedRatio.match(/\d+(?:\.\d+)?\s*\/\s*\d+(?:\.\d+)?/g) || [recordedRatio]).map(normalise);
  if (recordedRatio && requiredRatios.some((ratio: string) => !ratios.includes(normalise(ratio)))) mismatches.push(`Ratio: order requires ${requiredRatios.join(', ')}; selected core records ${recordedRatio}.`);
  if (requiredRatios.length && !recordedRatio) unverified.push('The selected core has no recorded ratio to compare with the order.');
  const requiredBurden = text(slot?.burden ?? order?.burden), actualBurden = text(core.specifications?.burden);
  const burdenValue = (value: string) => {const stripped = normalise(value).replace(/VA$/, ''); return Number.isFinite(Number(stripped)) ? String(Number(stripped)) : stripped;};
  if (requiredBurden && actualBurden && burdenValue(requiredBurden) !== burdenValue(actualBurden)) mismatches.push(`Burden: order requires ${requiredBurden} VA; selected core records ${actualBurden.replace(/\s*VA$/i, '')} VA.`);
  if (requiredBurden && !actualBurden) unverified.push('The selected core has no recorded burden to compare with the order.');
  return {mismatches, unverified};
}
