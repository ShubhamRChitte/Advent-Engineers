const {startTestServer} = require('./helpers/testServer');
const {NotificationModel} = require('../models/NotificationModel');
const {UserModel} = require('../models/UserModel');

describe('notification list and unread count consistency', () => {
  let ctx;
  beforeAll(async () => { ctx = await startTestServer(); });
  afterAll(async () => { if (ctx) await ctx.stop(); });
  beforeEach(async () => { await NotificationModel.deleteMany({}); });
  const record = (recipientRole, recipientName, extra = {}) => ({recipientRole, ...(recipientName ? {recipientName} : {}), message: 'Notification consistency fixture', type: 'ASSIGNMENT', createdAt: new Date(), ...extra});

  it('counts legacy unread records and both assigned departments using the same audience as the panel', async () => {
    await UserModel.updateOne({employeeId: 'COR001'}, {$set: {department: ['Core Test', 'Secondary Test'], departments: ['Core Test', 'Secondary Test']}});
    await NotificationModel.collection.insertMany([
      record('core', 'Core Tester One'),
      record('secondary', 'Core Tester One', {isRead: false}),
      record('core', null, {isRead: null}),
      record('core', 'Some Other Tester', {isRead: false}),
      record('admin', null, {type: 'ORDER_COMPLETED', isRead: false}),
      record('core', 'Core Tester One', {isRead: true}),
    ]);
    const list = await ctx.roles.core.agent.get('/api/notifications');
    const count = await ctx.roles.core.agent.get('/api/notifications/unread-count');
    expect(list.status).toBe(200); expect(count.status).toBe(200);
    expect(count.body.count).toBe(3);
    expect(list.body.unreadCount).toBe(3);
    expect(list.body.notifications.filter(notification => !notification.isRead)).toHaveLength(3);
    expect((await ctx.roles.core.agent.get('/api/notifications/admin')).status).toBe(403);
  });

  it('uses the same scope for mark-all, single-read and deletion', async () => {
    const inserted = await NotificationModel.collection.insertMany([record('core', 'Core Tester One'), record('primary', 'Primary Tester One', {isRead: false})]);
    expect((await ctx.roles.core.agent.put('/api/notifications/mark-read')).status).toBe(200);
    expect((await ctx.roles.core.agent.get('/api/notifications/unread-count')).body.count).toBe(0);
    expect((await ctx.roles.core.agent.get('/api/notifications')).body.notifications.every(notification => notification.isRead)).toBe(true);
    const foreignId = inserted.insertedIds[1];
    expect((await ctx.roles.core.agent.put('/api/notifications/' + foreignId + '/read')).status).toBe(404);
    expect((await ctx.roles.core.agent.delete('/api/notifications/' + foreignId)).status).toBe(404);
    expect((await NotificationModel.findById(foreignId).lean()).isRead).toBe(false);
  });

  it.each([['ptPretest', 'pt_pretest'], ['heating', 'heating']])('recognizes %s notifications without falling back to admin', async (role, recipientRole) => {
    await NotificationModel.collection.insertMany([record(recipientRole, null), record('admin', null, {type: 'ORDER_COMPLETED', isRead: false})]);
    expect((await ctx.roles[role].agent.get('/api/notifications/unread-count')).body.count).toBe(1);
    expect((await ctx.roles[role].agent.get('/api/notifications')).body.notifications).toHaveLength(1);
    expect((await ctx.roles[role].agent.get('/api/notifications/admin')).status).toBe(403);
  });
});
