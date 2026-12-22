const { test, expect } = require('@playwright/test');
const { TEST_PASS, api, loginViaUI, attachDiagnostics } = require('./helpers/browserHelpers');
const { buildPTOrderPayload } = require('../../Backend/tests/helpers/pipelineFactories');
const bridgeEnabled = process.env.VITE_MACHINE_BRIDGE_ENABLED === 'true';

test('PT machine readings respect stage, unit, duplicate protection and autofill, then persist through normal Save', async ({ page, request }) => {
  test.skip(!bridgeEnabled, 'Enable VITE_MACHINE_BRIDGE_ENABLED to exercise automation.');
  const diagnostics = attachDiagnostics(page);
  const {order, unit} = await createPTUnit(request);
  let machine;
  await page.routeWebSocket('ws://localhost:9876', socket => { machine = socket; });
  const inputs = await openPretest(page, order, unit);
  await inputs.nth(0).fill('0.123');
  const send = (readingId, targetForm, transformerId, r100 = 0) => machine.send(JSON.stringify({ type: 'MACHINE_READING', readingId, targetForm,
    mappedFields: { r100, p100: 1, r25: 0.1, p25: 1.2 }, metadata: { transformerId, coreId: 'metering' } }));
  send('wrong-stage', 'PT_TESTING', unit._id, 9);
  send('wrong-unit', 'PT_PRETEST', 'another-unit', 9);
  send('correct', 'PT_PRETEST', unit._id);
  await expect(inputs.nth(0)).toHaveValue('0');
  await expect(inputs.nth(3)).toHaveValue('1.2');
  send('correct', 'PT_PRETEST', unit._id, 9);
  await page.getByRole('button', { name: 'AUTO ON', exact: true }).click();
  await expect(page.getByRole('switch').first()).not.toBeChecked();
  send('disabled', 'PT_PRETEST', unit._id, 9);
  await expect(inputs.nth(0)).toHaveValue('0');
  await page.getByRole('button', { name: 'PAUSED', exact: true }).click();
  await expect(page.getByRole('switch').first()).toBeChecked();
  for (let index = 4; index < 8; index++) await inputs.nth(index).fill('0.1');
  const saved = page.waitForResponse(response => response.url().endsWith('/api/pt-pretests/submit') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Save', exact: true }).first().click();
  expect((await saved).ok()).toBeTruthy();
  const persisted = await api(page.request, 'get', `/pt-pretests/${unit._id}`);
  expect(persisted.data.preTesting.metering.ratioError100).toBe('0');
  expect(persisted.data.preTesting.metering.phaseError25).toBe('1.2');
  diagnostics.assertClean();
});

async function createPTUnit(request) {
  await api(request, 'post', '/auth/login', { employeeId: 'ADM001', password: TEST_PASS });
  const payload = buildPTOrderPayload({ quantity: 1, clientName: 'Machine Bridge Regression' });
  payload.assignments = payload.assignments.filter(assignment => assignment.stage !== 'heating');
  const created = await api(request, 'post', '/create-order', payload);
  const order = (await api(request, 'get', '/allorders')).find(item => item.jobId === created.jobId);
  await api(request, 'put', `/orders/${order._id}/approve`);
  const unit = (await api(request, 'get', `/orders/${order._id}/transformers`))[0];
  return {order, unit};
}
async function openPretest(page, order, unit) {
  await loginViaUI(page, 'PTP001');
  await page.getByRole('button', { name: 'PT Pretesting', exact: true }).click();
  await page.locator('tr').filter({ hasText: order.jobId }).getByRole('button', { name: 'Start / Continue' }).click();
  await page.locator('tr').filter({ hasText: unit.uniqueId }).getByRole('button', { name: 'Start Test', exact: true }).click();
  const inputs = page.locator('#printable-report input[inputmode="decimal"]');
  await expect(inputs).toHaveCount(8);
  return inputs;
}

test('disabled Machine Link opens no bridge sockets and preserves manual save and reload', async ({page, request}) => {
  test.skip(bridgeEnabled, 'This check requires Machine Link to be disabled.');
  const diagnostics = attachDiagnostics(page);
  let bridgeAttempts = 0;
  await page.routeWebSocket('ws://localhost:9876', socket => { bridgeAttempts++; socket.close(); });
  await page.addInitScript(() => localStorage.setItem('advent_machine_bridge_autofill', 'true'));
  const {order, unit} = await createPTUnit(request);
  const inputs = await openPretest(page, order, unit);
  await expect(page.locator('main').getByText('Manual entry', {exact:true})).toBeVisible();
  await expect(page.getByRole('button', {name:'Connection settings', exact:true})).toHaveCount(0);
  await expect(page.getByRole('button', {name:'AUTO ON', exact:true})).toHaveCount(0);
  for (let index = 0; index < 8; index++) await inputs.nth(index).fill(index === 0 ? '0.123' : '0.1');
  const saved = page.waitForResponse(response => response.url().endsWith('/api/pt-pretests/submit') && response.request().method() === 'POST');
  await page.getByRole('button', {name:'Save', exact:true}).first().click();
  expect((await saved).ok()).toBeTruthy();
  const persisted = await api(page.request, 'get', '/pt-pretests/' + unit._id);
  expect(persisted.data.preTesting.metering.ratioError100).toBe('0.123');
  await page.reload();
  await page.getByRole('button', {name:'Edit', exact:true}).click();
  await expect(inputs.nth(0)).toHaveValue('0.123');
  expect(bridgeAttempts).toBe(0);
  diagnostics.assertClean();
});


const fixtures = require('../../Backend/tests/helpers/pipelineFactories');

async function createCTStage(request, stage) {
  const login = employeeId => api(request, 'post', '/auth/login', {employeeId, password:TEST_PASS});
  await login('ADM001');
  const payload = fixtures.buildCTOrderPayload({quantity:1, bypassApproval:true, clientName:'Machine stage ' + stage});
  payload.assignments = payload.assignments.filter(assignment => assignment.stage !== 'heating');
  const made = await api(request, 'post', '/create-order', payload);
  const order = (await api(request, 'get', '/allorders')).find(item => item.jobId === made.jobId);
  const unit = (await api(request, 'get', '/orders/' + order._id + '/transformers'))[0];
  const ids = {metering:'M-' + unit.uniqueId, protection:'P-' + unit.uniqueId, ps:'PS-' + unit.uniqueId};
  await login('COR001');
  await api(request,'post','/metering-tests',fixtures.buildCoreMeteringPayload({orderId:order._id,internalCoreIds:[ids.metering]}));
  for (const type of ['protection','ps']) await api(request,'post','/protection-tests',fixtures.buildCoreProtectionPayload({orderId:order._id,coreType:type === 'ps' ? 'PS' : 'Protection',internalCoreIds:[ids[type]]}));
  await api(request,'put','/core-tests/approve/' + order._id);
  for (const [previous, employeeId] of [['secondary','SEC001'],['primary','PRI001']]) {
    if (previous === stage) break;
    await login(employeeId);
    for (const [type, values] of [['metering',fixtures.buildMeteringResultBlocks({pass:true})],['protection',fixtures.buildProtectionResults({pass:true})],['ps',fixtures.buildPSResults({pass:true})]]) {
      await api(request,'post','/transformer-' + previous + '-' + type + '-tests',{uniqueId:unit.uniqueId,orderId:order._id,coreId:ids[type],tester:previous === 'secondary' ? 'Secondary Tester One' : 'Primary Tester One',status:'Pass',[type + '_results']:values});
    }
    if(previous === 'secondary') await api(request,'put','/transformers/' + unit.uniqueId + '/assign-secondary-cores',{meteringCoreId:ids.metering,protectionCoreId:ids.protection,psCoreId:ids.ps});
    await api(request,'put','/transformers/' + unit.uniqueId + '/approve-stage',{stage:previous});
  }
  return {order,unit,ids};
}

async function simulateBridge(page) {
  let current;
  await page.routeWebSocket('ws://localhost:9876', socket => {
    current = socket;
    socket.onMessage(raw => {
      if (JSON.parse(String(raw)).type === 'PING') socket.send('{"type":"PONG"}');
    });
  });
  return reading => current.send(JSON.stringify({type:'MACHINE_READING', ...reading}));
}

for (const [stage, employeeId, role] of [['secondary','SEC001','secondary-tester'],['primary','PRI001','after-primary-tester'],['final','FIN001','final-tester']]) {
  test('CT ' + stage + ' machine readings save through all three core forms', async ({page,request}) => {
    test.skip(!bridgeEnabled,'Requires enabled automation.');
    const diagnostics = attachDiagnostics(page);
    const {order,unit,ids} = await createCTStage(request,stage);
    const send = await simulateBridge(page);
    await loginViaUI(page,employeeId);
    for (const [index,type] of ['metering','protection','ps'].entries()) {
      const core = {coreNumber:index+1,coreType:type,coreId:ids[type],accuracyClass:type === 'metering' ? '0.5' : type === 'protection' ? '5P' : 'PS'};
      const query = new URLSearchParams({role,view:'testing',order:order._id,unit:unit.uniqueId,'test-step':stage === 'final' ? 'core-report' : 'report',
        'core-number':String(index+1),'core-type':type,'core-id':ids[type],'core-class':core.accuracyClass,core:'~' + JSON.stringify(core)});
      await page.goto('/?' + query);
      const input = page.locator('main input.input-field').first();
      await expect(input).toBeEditable();
      await expect(page.getByRole('button',{name:'Save Draft',exact:true})).toBeEnabled();
      await input.fill('0.777');
      const metadata = {transformerId:unit.uniqueId,coreId:ids[type],coreType:type,ratio:'200/1',percentage:120};
      const targetForm = stage.toUpperCase() === 'SECONDARY' ? 'SECONDARY_TESTING' : stage.toUpperCase() === 'PRIMARY' ? 'PRIMARY_TESTING' : 'FINAL_TESTING';
      send({readingId:'bad-' + type,targetForm,mappedFields:{r100:'not-a-number'},metadata});
      send({readingId:'wrong-' + type,targetForm,mappedFields:{r100:9},metadata:{...metadata,coreId:'UNKNOWN'}});
      await expect(input).toHaveValue('0.777');
      send({readingId:'good-' + type,targetForm,mappedFields:{r100:0,p100:0,r25:0,p25:0,resistance:0,alf:10,excitationCurrent:0,vk:100,iexVk:0,iex11Vk:0},metadata});
      await expect(input).toHaveValue('0');
      const saved = page.waitForResponse(response => response.url().endsWith('/transformer-' + stage + '-' + type + '-tests') && response.request().method() === 'POST');
      await page.getByRole('button',{name:'Save Draft',exact:true}).click();
      expect((await saved).ok()).toBeTruthy();
      const persisted = await api(page.request,'get','/transformers/' + unit.uniqueId);
      const results = persisted.testHistory[stage + '_test'][type + '_results'];
      const row = results.find(item => item.internalCoreNo === ids[type] || item.coreId === ids[type]);
      expect(row).toBeTruthy();
      expect(Number(type === 'metering' ? row.rows.find(point => String(point.current).startsWith('120')).r100 : type === 'ps' ? row.turnRatioError : row.ratioError100)).toBe(0);
    }
    if(stage === 'final') {
      await page.goto('/?' + new URLSearchParams({role,view:'testing',order:order._id,unit:unit.uniqueId,'test-step':'comprehensive-report'}));
      await expect(page.getByRole('button',{name:'Save',exact:true})).toBeEnabled();
      send({readingId:'final-electrical',targetForm:'FINAL_TESTING',mappedFields:{polarityResult:'PASS',hvSecondaryWinding:'PASS',hvPrimaryWinding:'PASS',hvBetweenCore:'PASS',ovitTest:'PASS',
        meggarPrimaryToSecondary:2000,meggarPrimaryToEarth:2000,meggarSecondaryToEarth:1000,meggarCoreToCore:500},metadata:{transformerId:unit.uniqueId}});
      await expect(page.locator('main input[value="2000"]').first()).toBeVisible();
      const saved = page.waitForResponse(response => response.url().endsWith('/final/' + unit.uniqueId) && response.request().method() === 'POST');
      await page.getByRole('button',{name:'Save',exact:true}).click();
      expect((await saved).ok()).toBeTruthy();
      const persisted = await api(page.request,'get','/transformers/' + unit.uniqueId);
      expect(persisted.testHistory.final_test.meggarPrimaryToEarth).toBe('2000');
      expect(persisted.testHistory.final_test.hvPrimaryWinding).toBe('Pass');
    }
    diagnostics.assertClean();
  });
}

for(const type of ['Metering','Protection','PS']) {
  test(type + ' core batch machine readings use existing autosave', async ({page}) => {
    test.skip(!bridgeEnabled,'Requires enabled automation.');
    const diagnostics = attachDiagnostics(page), send = await simulateBridge(page);
    await loginViaUI(page,'COR001');
    await page.locator('nav').getByRole('button',{name:'Ready Stock',exact:true}).click();
    await page.getByRole('button',{name:'New Pre-Test Batch',exact:true}).click();
    await page.getByRole('combobox').nth(0).click();
    await page.getByRole('option',{name:'ABC Electricals',exact:true}).click();
    await page.getByPlaceholder('10',{exact:true}).fill('1');
    if(type !== 'Metering') {
      await page.getByRole('combobox').nth(1).click();
      await page.getByRole('option',{name:type === 'PS' ? 'PS Class' : type,exact:true}).click();
    }
    await page.getByRole('button',{name:'Start Testing',exact:true}).click();
    await page.getByRole('button',{name:'Save Configuration',exact:true}).click();
    const inputs = page.getByPlaceholder('9.5',{exact:true});
    await expect(inputs.first()).toBeEditable();
    const saved = page.waitForResponse(response => /pre-test-batches\/[^/]+\/save-reading$/.test(response.url()) && response.request().method() === 'POST');
    send({readingId:'batch-' + type,targetForm:'CORE_TESTING',mappedFields:{value1000:0,value3000:0,value5000:0,value7000:0,singleValue:0},metadata:{coreType:type}});
    await expect(inputs.first()).toHaveValue('0');
    const response = await saved;
    expect(response.ok()).toBeTruthy();
    const body = response.request().postDataJSON();
    expect(body.reading.measuredMa[0] === 0).toBe(true);
    await page.reload();
    await expect(inputs.first()).toHaveValue('0');
    diagnostics.assertClean();
  });
}



test('PT final machine accuracy and electrical readings persist through normal Save', async ({page,request}) => {
  test.skip(!bridgeEnabled,'Requires enabled automation.');
  const diagnostics = attachDiagnostics(page), {order,unit} = await createPTUnit(request);
  await api(request,'post','/auth/login',{employeeId:'PTP001',password:TEST_PASS});
  const seed = fixtures.buildPTPretestReportData();
  seed.preTesting = {metering:seed.preTesting.core1,protection1:{...seed.preTesting.core2,ratioError25:'0.1',phaseError25:'1'}};
  await api(request,'post','/pt-pretests/submit',{transformerId:unit._id,orderId:order._id,reportData:seed});
  await api(request,'put','/pt-pretests/transformer/' + unit._id + '/approve');
  const send = await simulateBridge(page);
  await loginViaUI(page,'PTT001');
  await page.goto('/?' + new URLSearchParams({role:'pt-tester',view:'testing',order:order._id,unit:unit.uniqueId}));
  const inputs = page.locator('main input[inputmode="decimal"]');
  await expect(inputs).toHaveCount(16);
  await expect(inputs.first()).toBeEditable();
  for (const [label,value] of [['Leakage','Nil'],['Terminal Marking','OK'],['Insulation Resistance Test','OK']]) {
    await page.locator('main tr').filter({has:page.getByText(label,{exact:true})}).locator('input').fill(value);
  }
  for(const [coreId,points] of [['metering',[120,100,80]],['protection1',[100]]]) {
    for(const percentage of points) send({readingId:coreId + '-' + percentage,targetForm:'PT_TESTING',mappedFields:{r100:0,p100:0,r25:0,p25:0},
      metadata:{transformerId:unit._id,coreId,percentage}});
  }
  send({readingId:'pt-electrical',targetForm:'PT_TESTING',mappedFields:{primaryToSecondary:10,primaryToEarth:10,secondaryToEarth:10,polarityTesting:'PASS',hvPrimary:'PASS',hvSecondary:'PASS',inducedOverVoltage:'PASS'},
    metadata:{transformerId:unit._id}});
  for(const input of await inputs.all()) await expect(input).toHaveValue('0');
  const saved = page.waitForResponse(response => response.url().endsWith('/pt-tests/submit') && response.request().method() === 'POST');
  await page.getByRole('button',{name:'Save',exact:true}).first().click();
  expect((await saved).ok()).toBeTruthy();
  const persisted = await api(page.request,'get','/pt-tests/' + unit._id);
  expect(persisted.data.accuracyTest.metering[120].ratioError100).toBe('0');
  expect(persisted.data.accuracyTest.protection1[100].phaseError25).toBe('0');
  expect(persisted.data.finalTesting.primaryToEarth).toBe('10');
  expect(persisted.data.finalTesting.hvPrimary).toBe('OK');
  diagnostics.assertClean();
});
