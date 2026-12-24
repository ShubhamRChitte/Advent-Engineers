// Read-only stage reports list the currently assigned Secondary cores. Historical
// readings stay saved; they must not become additional installed-core sheets.
export function stageReportCoreIds(transformer: any, stage: string, type: string): string[] {
  const history = transformer.testHistory?.[stage + '_test'] || {};
  const recorded = [...new Set<string>((history[type + '_results'] || []).map((row: any) => String(row?.internalCoreNo || row?.coreId || '').trim()).filter(Boolean))];
  if (stage !== 'secondary') return recorded;
  const slots = (Array.isArray(history.coreAssignments) ? history.coreAssignments : [])
    .filter((slot: any) => String(slot.coreType).toLowerCase() === type && slot.coreId);
  if (slots.length) return slots.map((slot: any) => String(slot.coreId)).filter((id: string) => recorded.includes(id));
  const replaced = new Set((Array.isArray(transformer.retestHistory) ? transformer.retestHistory : [])
    .filter((event: any) => event.action === 'Core Replaced' && String(event.coreType).toLowerCase() === type && event.oldCoreId && event.oldCoreId !== event.newCoreId)
    .map((event: any) => String(event.oldCoreId)));
  return recorded.filter(id => !replaced.has(id));
}
