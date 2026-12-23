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
  const isReplacement = (group: any) => group.tableData.length > 0 && group.tableData.every((row: any) => replacements.has(row.internalCoreNo));
  const removed = new Set();
  for (const group of groups.filter(isReplacement)) {
    const candidates = groups.filter((candidate: any) => !isReplacement(candidate) && candidate.coreType === group.coreType);
    const key = sheetKey(order, group);
    const target = key && candidates.find((candidate: any) => sheetKey(order, candidate) === key);
    if (!target) {
      if (candidates.length) separateReplacementIds.push(...group.tableData.map((row: any) => row.internalCoreNo));
      continue;
    }
    target.tableData.push(...group.tableData);
    target.integrityIssues = [...new Set([...(target.integrityIssues || []), ...(group.integrityIssues || [])])];
    removed.add(group);
  }
  return {groups: groups.filter((group: any) => !removed.has(group)), separateReplacementIds};
}
