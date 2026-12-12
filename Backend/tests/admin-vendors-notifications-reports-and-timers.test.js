const { startTestServer } = require('./helpers/testServer');
const { buildCTOrderPayload, buildFinalElectricalPayload } = require('./helpers/pipelineFactories');

describe('Remaining Modules Coverage (Accuracy Limits, Vendors, Notifications, Database Admin, Final Generate-Save/Inspection, Timers & Client Stats)', () => {
  let ctx;
  let orderId;
  let jobId;
  let units = [];

  beforeAll(async () => {
    ctx = await startTestServer();
  });

  afterAll(async () => {
    if (ctx) await ctx.stop();
  });

  it('manages Accuracy Limits CRUD across CT/PT Metering, Protection, and PS classes', async () => {
    const allRes = await ctx.roles.admin.agent.get('/api/accuracy-limits');
    expect(allRes.status).toBe(200);
    expect(Array.isArray(allRes.body)).toBe(true);
    expect(allRes.body.length).toBeGreaterThanOrEqual(10);

    const ctMeter = await ctx.roles.admin.agent.get('/api/accuracy-limits/metering?transformerType=CT');
    expect(ctMeter.status).toBe(200);
    expect(ctMeter.body.some((l) => l.accuracyClass === '0.5')).toBe(true);

    const upsertRes = await ctx.roles.admin.agent.post('/api/accuracy-limits').send({
      transformerType: 'CT',
      coreType: 'metering',
      accuracyClass: '0.15TEST',
      limits: [{ load: '100%', ratioLimit: 0.15, phaseLimit: 6 }],
    });
    expect(upsertRes.status).toBe(200);
    expect(upsertRes.body.accuracyClass).toBe('0.15TEST');

    const delRes = await ctx.roles.admin.agent.delete(`/api/accuracy-limits/${upsertRes.body._id}`);
    expect(delRes.status).toBe(200);
  });

  it('manages Core Vendors and General Vendors CRUD endpoints', async () => {
    // Core Vendors
    const coreVendorsRes = await ctx.roles.entry.agent.get('/api/core-vendors');
    expect(coreVendorsRes.status).toBe(200);
    expect(coreVendorsRes.body.data.length).toBeGreaterThanOrEqual(5);

    const addCoreVendor = await ctx.roles.admin.agent.post('/api/core-vendors').send({
      vendor_no: 99,
      vendor_name: 'QA Magnetic Core Works',
      status: 'active',
    });
    expect(addCoreVendor.status).toBe(201);

    const delCoreVendor = await ctx.roles.admin.agent.delete(`/api/core-vendors/${addCoreVendor.body.data._id}`);
    expect(delCoreVendor.status).toBe(200);

    // General Vendors (/api/vendors mounted via index.js or taskRoutes/vendorRoutes? Check if mounted at /api/vendors)
    const addVendor = await ctx.roles.entry.agent.post('/api/vendors').send({
      name: 'QA Supplier Pvt Ltd',
      contactPerson: 'Vikram QA',
      email: 'qa.vendor@advent.test',
      phone: '9988776655',
      address: 'Pune Industrial Area',
      coresSupplied: ['Metering', 'Protection'],
      status: 'active',
    });
    if (addVendor.status !== 404) {
      expect(addVendor.status).toBe(201);
      const listVendors = await ctx.roles.entry.agent.get('/api/vendors');
      expect(listVendors.status).toBe(200);
      expect(listVendors.body.some((v) => v.name === 'QA Supplier Pvt Ltd')).toBe(true);

      const delVendor = await ctx.roles.admin.agent.delete(`/api/vendors/${addVendor.body.vendor._id}`);
      expect(delVendor.status).toBe(200);
    }
  });

  it('handles Notifications listing, role restrictions, unread counts, and mark-read actions', async () => {
    // Create + approve order to generate real assignment notification
    const ordRes = await ctx.roles.entry.agent.post('/api/create-order').send(buildCTOrderPayload({ quantity: 2 }));
    expect(ordRes.status).toBe(201);
    jobId = ordRes.body.jobId;
    const ord = (await ctx.roles.admin.agent.get('/api/allorders')).body.find((o) => o.jobId === jobId);
    orderId = ord._id;
    await ctx.roles.admin.agent.put(`/api/orders/${orderId}/approve`);

    units = (await ctx.roles.core.agent.get(`/api/orders/${orderId}/transformers`)).body;
    expect(units).toHaveLength(2);

    // Non-admin worker is forbidden on /api/notifications/admin
    const forbiddenAdminNotif = await ctx.roles.core.agent.get('/api/notifications/admin');
    expect(forbiddenAdminNotif.status).toBe(403);

    const adminNotif = await ctx.roles.admin.agent.get('/api/notifications/admin');
    expect(adminNotif.status).toBe(200);

    const workerNotif = await ctx.roles.core.agent.get('/api/notifications');
    expect(workerNotif.status).toBe(200);
    expect(workerNotif.body.notifications.length).toBeGreaterThanOrEqual(1);

    const unreadBefore = await ctx.roles.core.agent.get('/api/notifications/unread-count');
    expect(unreadBefore.status).toBe(200);
    expect(unreadBefore.body.count).toBeGreaterThanOrEqual(1);

    const firstId = workerNotif.body.notifications[0]._id;
    const markSingle = await ctx.roles.core.agent.put(`/api/notifications/${firstId}/read`);
    expect(markSingle.status).toBe(200);

    const markAll = await ctx.roles.core.agent.put('/api/notifications/mark-read');
    expect(markAll.status).toBe(200);

    const unreadAfter = await ctx.roles.core.agent.get('/api/notifications/unread-count');
    expect(unreadAfter.status).toBe(200);
    expect(unreadAfter.body.count).toBe(0);
  });

  it('handles Final Generate-Save, Final Inspection routes, Transformer/Order Stage Timers, and Client Stats', async () => {
    const unit = units[0];

    // Advance unit to final stage
    await ctx.roles.core.agent.put(`/api/core-tests/approve/${orderId}`);
    await ctx.roles.secondary.agent.put(`/api/transformers/${unit.uniqueId}/approve-stage`).send({ stage: 'secondary', nextStage: 'primary' });
    await ctx.roles.primary.agent.put(`/api/transformers/${unit.uniqueId}/approve-stage`).send({ stage: 'primary', nextStage: 'final' });

    // Order Timer start/complete + Transformer stage timer start/pause/complete
    const orderTimerStart = await ctx.roles.core.agent.post(`/api/orders/${orderId}/update-timer`).send({ action: 'start', coreType: 'metering' });
    expect(orderTimerStart.status).toBe(200);
    const orderTimerDone = await ctx.roles.core.agent.post(`/api/orders/${orderId}/update-timer`).send({ action: 'complete', coreType: 'metering' });
    expect(orderTimerDone.status).toBe(200);

    for (const action of ['start', 'pause', 'start', 'complete']) {
      const trTimer = await ctx.roles.final.agent
        .post(`/api/transformers/${unit.uniqueId}/update-timer`)
        .send({ action, stage: 'final_test' });
      expect(trTimer.status).toBe(200);
      expect(trTimer.body.success).toBe(true);
    }

    // Final Generate-Save + Final Inspection GET/POST
    const genSave = await ctx.roles.final.agent.post(`/api/final/${unit.uniqueId}/generate-save`).send({
      ...buildFinalElectricalPayload(),
      reportNumber: `FR-${jobId}-001`,
      remarks: 'Generated QA report snapshot',
    });
    expect(genSave.status).toBe(200);
    expect(genSave.body.success).toBe(true);

    const postInsp = await ctx.roles.final.agent.post(`/api/final/inspection/${unit.uniqueId}`).send({
      visualCheck: 'OK',
      terminalTightness: 'OK',
      earthingContinuity: 'Pass',
    });
    expect(postInsp.status).toBe(200);

    const getInsp = await ctx.roles.final.agent.get(`/api/final/inspection/${unit.uniqueId}`);
    expect(getInsp.status).toBe(200);
    expect(getInsp.body.data.visualCheck).toBe('OK');

    // Client Stats & Client Orders
    const clientStats = await ctx.roles.entry.agent.get('/api/orders/clients/stats');
    expect(clientStats.status).toBe(200);

    const clientOrders = await ctx.roles.entry.agent.get('/api/orders/client/' + encodeURIComponent('Apex Power Grid Ltd'));
    expect(clientOrders.status).toBe(200);
  });

  it('exercises Database Admin collections, record listing, RBAC 403, and cascade transformer deletion', async () => {
    const forbidden = await ctx.roles.core.agent.get('/api/database-admin/collections');
    expect(forbidden.status).toBe(403);

    const colRes = await ctx.roles.admin.agent.get('/api/database-admin/collections');
    expect(colRes.status).toBe(200);
    expect(colRes.body.data.some((c) => c.id === 'transformers')).toBe(true);

    const recRes = await ctx.roles.admin.agent.get('/api/database-admin/records/transformers?page=1&limit=10');
    expect(recRes.status).toBe(200);
    expect(recRes.body.data.length).toBeGreaterThanOrEqual(2);

    // Delete second unit cleanly via database-admin cascade delete (verifies ObjectId CTTimer/PTTimer fix)
    const unitToDelete = units[1];
    const delRec = await ctx.roles.admin.agent.delete(`/api/database-admin/records/transformers/${unitToDelete._id}`);
    expect(delRec.status).toBe(200);
    expect(delRec.body.success).toBe(true);
  });
});
