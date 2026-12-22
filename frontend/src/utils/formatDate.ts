function parsedDate(value: unknown) {
  if (!value) return null;
  const text = String(value), dayFirst = /^(\d{2})[/.](\d{2})[/.](\d{4})$/.exec(text);
  const date = value instanceof Date ? value : dayFirst ? new Date(Date.UTC(Number(dayFirst[3]), Number(dayFirst[2]) - 1, Number(dayFirst[1]))) : new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}
export const formatDate = (value: unknown) => parsedDate(value)?.toLocaleDateString('en-GB', {timeZone: 'Asia/Kolkata'}) || 'Not recorded';
export const formatDateTime = (value: unknown) => {
  const date = parsedDate(value);
  return date ? date.toLocaleString('en-GB', {timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short'}) + ' IST' : 'Not recorded';
};
export const formatTime = (value: unknown) => {
  const date = parsedDate(value);
  return date ? date.toLocaleTimeString('en-GB', {timeZone: 'Asia/Kolkata'}) + ' IST' : 'Not recorded';
};
