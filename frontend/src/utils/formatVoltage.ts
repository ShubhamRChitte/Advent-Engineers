export function formatVoltage(value: unknown) {
  if (value == null || !String(value).trim() || /^(N\/A|Not recorded|—)$/i.test(String(value))) return 'Not recorded';
  return String(value).trim().replace(/(?:\s*k?v)+$/i, '').trim() + ' kV';
}
