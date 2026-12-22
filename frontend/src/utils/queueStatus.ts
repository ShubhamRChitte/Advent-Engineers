export function queueStatus(status: string) {
  const value = String(status || '').toLowerCase().replace(/[_ ]+/g, '-');
  if (['completed', 'shipped', 'dispatch'].includes(value)) return 'completed';
  if (['in-testing', 'in-progress', 'testing'].includes(value)) return 'in-testing';
  return 'assigned';
}
