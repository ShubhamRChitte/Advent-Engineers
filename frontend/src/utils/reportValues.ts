/** Keep recorded zeroes and precision; never substitute sample measurements. */
export function reportValue(value: unknown, missing = '-'): string {
  if (value == null || value === '') return missing;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : missing;
  if (typeof value !== 'string') return missing;
  if (!value.trim() || /^(?:NaN|[+-]?Infinity)$/i.test(value.trim())) return missing;
  return value;
}

/** Older PS/Protection snapshots store the same single test column as arrays. */
export function coreTestSpecification(spec: any = {}) {
  const single = (values: unknown) => Array.isArray(values) && values.length === 1 ? values[0] : undefined;
  return {
    fluxTesla: spec.fluxTesla ?? single(spec.bsatGauss),
    voltageV: spec.voltageV ?? single(spec.setMilliVolt),
    iexLimitMa: spec.iexLimitMa ?? single(spec.leLimitMa),
  };
}

/** A labelled reading must match its ratio, rather than its array position. */
export function findReportRatio<T extends { ratioValue?: string; ratio?: string }>(rows: T[], ratio: string, allowUnlabelled = false): T | undefined {
  const exact = rows.find(row => (row.ratioValue || row.ratio) === ratio);
  if (exact) return exact;
  return allowUnlabelled && rows.length === 1 && !rows[0]?.ratioValue && !rows[0]?.ratio ? rows[0] : undefined;
}
