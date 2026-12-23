import { coreTestSpecification, reportValue } from './reportValues';

/** Identify saved core report issues to display for review. */
export function coreReportIssues(core: any): string[] {
  if (!core) return ['No saved core report is selected.'];
  const issues: string[] = Array.isArray(core.integrityIssues) ? core.integrityIssues.filter((issue: unknown): issue is string => typeof issue === 'string') : [];
  const setup = core.testSetup || {};
  const present = (value: unknown) => reportValue(value) !== '-';
  if (!['Metering', 'Protection', 'PS'].includes(core.coreType)) issues.push('The saved core type is not supported.');
  if (![setup.coreSizeMm?.id, setup.coreSizeMm?.od, setup.coreSizeMm?.height, setup.turnsUsed, setup.areaSqCm, setup.mmp].every(present)) {
    issues.push('Some core dimensions or test setup values were not recorded.');
  }
  const rows = Array.isArray(core.tableData) ? core.tableData : [];
  if (!rows.length) issues.push('No saved readings are available.');
  if (core.coreType === 'Metering') {
    const limits = core.testLimits || {};
    const columns = [limits.bsatGauss, limits.setMilliVolt, limits.leLimitMa];
    const count = Array.isArray(columns[0]) ? columns[0].length : 0;
    if (!count || !columns.every(values => Array.isArray(values) && values.length === count && values.every(present))) {
      issues.push('The BSAT, voltage and current limit columns are incomplete or inconsistent.');
    }
    if (rows.some((row: any) => !Array.isArray(row.measuredMa) || row.measuredMa.length !== count || !row.measuredMa.every(present))) {
      issues.push('Some saved readings do not match the recorded test columns.');
    }
  } else {
    const spec = coreTestSpecification(core.testSpecification);
    if (![spec.fluxTesla, spec.voltageV, spec.iexLimitMa].every(present)) issues.push('Some test specification values were not recorded.');
    if (rows.some((row: any) => !present(row.value ?? row.measuredMa?.[0]))) issues.push('Some saved current readings are missing or invalid.');
  }
  if (rows.some((row: any) => !present(row.internalCoreNo))) issues.push('Some readings are missing their core identifier.');
  if (rows.some((row: any) => !present(row.vendorCoreNo))) issues.push('Some readings are missing their vendor core number.');
  if (rows.some((row: any) => present(row.vendorCoreNo) && String(row.vendorCoreNo).trim() === String(row.internalCoreNo || '').trim())) issues.push('An internal core identifier was saved as a vendor core number. Review the original core test record.');
  return issues;
}
