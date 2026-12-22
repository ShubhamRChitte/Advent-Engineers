export function reportDateRange(filter: '3months' | '1month' | 'custom', from: string, to: string) {
  if (filter === 'custom') return { from, to };
  const date = new Date();
  const end = date.toISOString().slice(0, 10);
  date.setUTCMonth(date.getUTCMonth() - (filter === '3months' ? 3 : 1));
  return { from: date.toISOString().slice(0, 10), to: end };
}
