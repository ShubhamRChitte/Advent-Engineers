export function recordedDate(value: unknown): string {
  if (!value) return 'Not recorded';
  if (typeof value === 'string' && /^\d{2}[./]\d{2}[./]\d{4}$/.test(value)) return value.replace(/\//g, '.');
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? 'Not recorded' : date.toLocaleDateString('en-GB').replace(/\//g, '.');
}

export function reportMetadata(data: any) {
  const name = (value: any) => typeof value === 'string' && value.trim() && !/^[a-f0-9]{24}$/i.test(value) ? value : 'Not recorded';
  return {
    testDate: recordedDate(data?.reportDate || data?.date || data?.timestamp),
    preparedBy: name(data?.tester || data?.testedBy),
    checkedBy: name(data?.checkedBy),
    authorisedBy: name(data?.authorisedBy),
  };
}
