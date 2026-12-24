import {fromPrintableCoreReportProps} from './reportDataAdapter';

// Only combine sheets whose printed specifications and signatures agree.
// Readings, vendor numbers and dates remain attached to their original rows.
function sheetKey(order: any, coreData: any) {
  const data = fromPrintableCoreReportProps({order, coreData});
  const values = [...Object.values(data.coreSize), data.turnsUsed, data.areaSqCm, data.mmp,
    ...data.bsatColumns.flatMap(column => [column.bsatValue, column.setMvValue, column.leLimitValue])];
  if (!values.every(value => value.trim() !== '' && Number.isFinite(Number(value)) && Number(value) >= 0)) return null;
  const normalise = (value: string) => value.trim() !== '' && Number.isFinite(Number(value)) ? String(Number(value)) : value.trim();
  return JSON.stringify([
    data.coreType, ...Object.values(data.coreSize).map(normalise),
    normalise(data.turnsUsed), normalise(data.areaSqCm), normalise(data.mmp),
    data.bsatColumns.map(column => [column.bsatValue, column.setMvValue, column.leLimitValue].map(normalise)),
    data.testedBy, data.authorizedSignatory,
  ]);
}

export function coreReportLayout(order: any, placement: 'append' | 'separate') {
  const groups = (order?.reportData || []).map((group: any) => ({...group, tableData: (group.tableData || []).map((row: any) => ({...row}))}));
  const separateReplacementIds: string[] = [];
  if (placement === 'separate') return {groups, separateReplacementIds};
  const replacements = new Set((order?.coreReplacements || []).map((event: any) => event.newCoreId));
  const affectedTypes = new Set([
    ...(order?.coreReplacementLayoutTypes || []),
    ...(order?.coreReplacements || []).map((event: any) => event.coreType).filter(Boolean),
    ...groups.filter((group: any) => group.tableData.some((row: any) => replacements.has(row.internalCoreNo))).map((group: any) => group.coreType),
  ]);
  const removed = new Set();
  // Older replacements may have no old/new audit link once their stock is Used.
  // Group every compatible saved sheet for an affected type, without guessing
  // that link or depending on the stock's current reservation status.
  for (const [index, group] of groups.entries()) {
    if (!affectedTypes.has(group.coreType)) continue;
    const candidates = groups.slice(0, index).filter((candidate: any) => !removed.has(candidate) && candidate.coreType === group.coreType);
    const key = sheetKey(order, group);
    const target = key && candidates.find((candidate: any) => sheetKey(order, candidate) === key);
    if (!target) {
      if (candidates.length) separateReplacementIds.push(...group.tableData.filter((row: any) => replacements.has(row.internalCoreNo)).map((row: any) => row.internalCoreNo));
      continue;
    }
    target.tableData.push(...group.tableData);
    target.integrityIssues = [...new Set([...(target.integrityIssues || []), ...(group.integrityIssues || [])])];
    removed.add(group);
  }
  return {groups: groups.filter((group: any) => !removed.has(group)), separateReplacementIds};
}
