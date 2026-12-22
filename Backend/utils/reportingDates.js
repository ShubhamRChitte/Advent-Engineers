function reportingMonthStart() {
  const parts = new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Kolkata', month: 'numeric', year: 'numeric'}).formatToParts(new Date());
  const value = type => Number(parts.find(part => part.type === type).value);
  return new Date(Date.UTC(value('year'), value('month') - 1, 1) - 19800000);
}
module.exports = { reportingMonthStart };
