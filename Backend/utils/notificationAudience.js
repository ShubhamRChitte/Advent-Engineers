const isNotificationAdmin = user => user?.designation === 'Admin' || user?.role === 'admin';

function notificationAudience(user) {
  if (isNotificationAdmin(user)) return {recipientRole: 'admin', type: {$in: ['ORDER_COMPLETED', 'STRICT_APPROVAL_REQUESTED']}};
  const departments = [...(Array.isArray(user.departments) ? user.departments : []), ...(Array.isArray(user.department) ? user.department : String(user.department || '').split(','))];
  const stages = {'Core Test': 'core', 'Secondary Test': 'secondary', 'Primary Test': 'primary', 'After Primary Test': 'primary', 'Final Test': 'final', 'PT Test': 'pt', 'PT Pretest': 'pt_pretest', Heating: 'heating', 'Heating Control': 'heating'};
  const roles = [...new Set(departments.map(department => stages[String(department).trim()]).filter(Boolean))];
  const names = [...new Set([user.name, user.fullName, user.fullName && user.employeeId ? `${user.fullName} (${user.employeeId})` : null].filter(Boolean))];
  return {type: {$ne: 'ORDER_COMPLETED'}, $or: [{recipientName: {$in: names}}, {recipientRole: {$in: roles}, $or: [{recipientName: {$exists: false}}, {recipientName: null}, {recipientName: ''}]}]};
}

module.exports = {notificationAudience, isNotificationAdmin};
