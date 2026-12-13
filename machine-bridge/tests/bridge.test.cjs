const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const net = require('node:net');
const { once } = require('node:events');
const ts = require('typescript');
const WebSocket = require('ws');
const root = path.resolve(__dirname, '../..');
const plain = value => JSON.parse(JSON.stringify(value));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(condition) {
  for (let i = 0; i < 100; i++) { if (condition()) return; await pause(25); }
  assert.fail('Timed out waiting for bridge data');
}
function loadTs(file, suffix = '', dependencies = {}) {
  const source = fs.readFileSync(path.join(root, file), 'utf8').replace('import.meta.env.VITE_MACHINE_BRIDGE_URL', 'undefined');
  const compiled = ts.transpileModule(source + suffix, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const sandbox = { exports: {}, require: id => dependencies[id] || {}, setTimeout, clearTimeout, console };
  vm.runInNewContext(compiled, sandbox);
  return sandbox.exports;
}
const helpers = loadTs('frontend/src/utils/machineReadings.ts');
function bridge(t, overrides = {}) {
  const handlers = new Map(), events = [], readings = [], noop = () => {};
  const electron = { app: { isPackaged: false, whenReady: () => ({ then: noop }), on: noop }, ipcMain: { handle: (key, fn) => handlers.set(key, fn), on: noop } };
  const sandbox = { require: id => overrides[id] || (id === 'electron' ? electron : id === 'electron-log' ? { info: noop, warn: noop, error: noop } : require(id)),
    process: { ...process, env: {} }, __dirname: path.join(root, 'machine-bridge/electron'), setTimeout, clearTimeout, URL, Buffer };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(sandbox.__dirname, 'main.cjs'), 'utf8') + `
    sendToRenderer = (channel, value) => globalThis.emit(channel, value);
    const originalBroadcast = broadcastToAll;
    broadcastToAll = value => { globalThis.collect(value); return originalBroadcast(value); };
    globalThis.api = { parseDataLine, readingSink, startFileWatcher, startSerialWatcher, startTcpWatcher, syncActiveProfiles, createWsServer,
      get server() { return httpServer; }, get sockets() { return wss; } };
  `, sandbox);
  sandbox.emit = (channel, data) => events.push({ channel, data });
  sandbox.collect = value => readings.push(plain(value));
  t.after(async () => {
    await handlers.get('ipc:capture-stop')(); sandbox.api.syncActiveProfiles([]);
    sandbox.api.sockets?.clients.forEach(client => client.terminate()); sandbox.api.sockets?.close();
    if (sandbox.api.server?.listening) await new Promise(resolve => sandbox.api.server.close(resolve));
  });
  return { ...sandbox.api, api: sandbox.api, handlers, events, readings, env: sandbox.process.env };
}
const profile = extra => ({ id: 'bench', profileName: 'Bench', targetForm: 'CORE_TESTING', connection: {}, mappings: [], ...extra });
const mapping = { targetField: 'singleValue', strategy: 'regex', pattern: 'I: ([\\d.]+)', matchGroup: 1 };
function exportFolder(t, app, mappings) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'advent-bridge-test-'));
  const stop = app.startFileWatcher(profile({ connection: { watchPath: folder, filePattern: '*.csv' }, mappings }));
  t.after(() => { stop(); for (const file of fs.readdirSync(folder)) fs.unlinkSync(path.join(folder, file)); fs.rmdirSync(folder); });
  return folder;
}

test('CSV preserves quoted identifiers, zero and scientific values; headers are not measurements', t => {
  const app = bridge(t);
  const maps = [{ targetField: 'coreId', strategy: 'csv-column', columnIndex: 0 }, { targetField: 'singleValue', strategy: 'csv-column', columnIndex: 1 }];
  assert.deepEqual(plain(app.parseDataLine('"001,CT",1.2e-3', maps)), { coreId: '001,CT', singleValue: 0.0012 });
  assert.deepEqual(plain(app.parseDataLine('core,current', maps)), { coreId: 'core' });
  assert.equal(app.parseDataLine('I: 0', [mapping]).singleValue, 0);
  assert.equal(app.parseDataLine('CT,99', [{ ...maps[1], multiplier: 0, offset: 2 }]).singleValue, 2);
});

test('literal key names, JSON paths and regex group zero are supported', t => {
  const { parseDataLine } = bridge(t);
  const map = { targetField: 'resistance', strategy: 'key-value', key: 'R.ct' };
  assert.equal(parseDataLine('R.ct: -1.2e-3', [map]).resistance, -0.0012);
  assert.deepEqual(plain(parseDataLine('Rxct: 4', [map])), {});
  assert.equal(parseDataLine('123', [{ targetField: 'singleValue', strategy: 'regex', pattern: '\\d+', matchGroup: 0 }]).singleValue, 123);
  assert.equal(parseDataLine('{"test":{"value":0}}', [{ targetField: 'singleValue', strategy: 'json-path', jsonPath: 'test.value' }]).singleValue, 0);
});

test('multiline reports emit one complete reading with preserved target metadata', t => {
  const app = bridge(t);
  const receive = app.readingSink(profile({ connection: { recordDelimiter: 'END' }, mappings: [mapping, { targetField: 'ratio', strategy: 'regex', pattern: 'RATIO: (.+)' }] }), 'TEST');
  receive('I: 12.3'); receive('RATIO: 200/5'); assert.equal(app.readings.length, 0); receive('END');
  assert.equal(app.readings.length, 1); assert.equal(app.readings[0].metadata.ratio, '200/5');
  assert.equal(app.readings[0].mappedFields.singleValue, 12.3); assert.ok(app.readings[0].readingId);
});

test('CSV imports batches, simultaneous files and appends without duplicate filesystem events', async t => {
  const app = bridge(t), folder = exportFolder(t, app, [{ targetField: 'coreId', strategy: 'csv-column', columnIndex: 0 }, { targetField: 'singleValue', strategy: 'csv-column', columnIndex: 1 }]);
  const a = path.join(folder, 'a.csv'), b = path.join(folder, 'b.csv');
  fs.writeFileSync(a, 'core,current\n"001,CT",10\nB,20\nC,30\n'); fs.writeFileSync(b, 'core,current\nD,40\n');
  await until(() => app.readings.length === 4);
  assert.deepEqual(app.readings.map(reading => reading.mappedFields.singleValue).sort((x, y) => x - y), [10, 20, 30, 40]);
  fs.writeFileSync(a, fs.readFileSync(a)); await pause(700); assert.equal(app.readings.length, 4);
  fs.appendFileSync(a, 'E,50\n'); await until(() => app.readings.length === 5); assert.equal(app.readings[4].mappedFields.singleValue, 50);
});

test('unfinished quoted exports emit nothing until a valid record is written', async t => {
  const app = bridge(t), folder = exportFolder(t, app, [{ targetField: 'singleValue', strategy: 'csv-column', columnIndex: 1 }]);
  const file = path.join(folder, 'partial.csv'); fs.writeFileSync(file, 'core,current\n"unfinished');
  await pause(650); assert.equal(app.readings.length, 0); fs.appendFileSync(file, '",42\n');
  await until(() => app.readings.length === 1); assert.equal(app.readings[0].mappedFields.singleValue, 42);
});

test('TCP buffers split packets and respects the configured delimiter', async t => {
  const app = bridge(t), clients = new Set();
  const server = net.createServer(socket => { clients.add(socket); socket.on('close', () => clients.delete(socket)); socket.write('I: 12.'); setTimeout(() => socket.write('3\rI: 0\r'), 15); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const stop = app.startTcpWatcher(profile({ connection: { tcpHost: '127.0.0.1', tcpPort: server.address().port, lineDelimiter: '\\r' }, mappings: [mapping] }));
  t.after(() => { stop(); clients.forEach(socket => socket.destroy()); return new Promise(resolve => server.close(resolve)); });
  await until(() => app.readings.length === 2); assert.deepEqual(app.readings.map(reading => reading.mappedFields.singleValue), [12.3, 0]);
});

test('serial runtime and its actual parser read a simulated COM device', async t => {
  const { SerialPortMock } = require('serialport'); SerialPortMock.binding.createPort('COM_TEST');
  let device;
  class InstrumentPort extends SerialPortMock { constructor(config) { super(config); device = this; } }
  const app = bridge(t, { serialport: { SerialPort: InstrumentPort } });
  t.after(app.startSerialWatcher(profile({ connection: { port: 'COM_TEST', lineDelimiter: '\\r\\n' }, mappings: [mapping] })));
  await until(() => device.isOpen); device.port.emitData('I: 12.3\r'); device.port.emitData('\nI: 0\r\n');
  await until(() => app.readings.length === 2); assert.deepEqual(app.readings.map(reading => reading.mappedFields.singleValue), [12.3, 0]);
});

test('TCP reconnects without combining an unfinished result from the previous connection', async t => {
  const app = bridge(t), clients = new Set();
  let connections = 0;
  const server = net.createServer(socket => {
    clients.add(socket); socket.on('close', () => clients.delete(socket));
    if (++connections === 1) socket.end('I: 99');
    else socket.write('I: 4\n');
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const stop = app.startTcpWatcher(profile({ connection: { tcpHost: '127.0.0.1', tcpPort: server.address().port }, mappings: [mapping] }));
  t.after(() => { stop(); clients.forEach(socket => socket.destroy()); return new Promise(resolve => server.close(resolve)); });
  for (let i = 0; i < 200 && !app.readings.length; i++) await pause(25);
  assert.equal(app.readings.length, 1); assert.equal(app.readings[0].mappedFields.singleValue, 4);
});

test('active profile edits apply new mappings without replaying existing export records', async t => {
  const app = bridge(t), folder = fs.mkdtempSync(path.join(os.tmpdir(), 'advent-bridge-test-'));
  const file = path.join(folder, 'result.csv'); fs.writeFileSync(file, '10\n');
  t.after(() => { app.syncActiveProfiles([]); fs.unlinkSync(file); fs.rmdirSync(folder); });
  const configured = profile({ connection: { type: 'file-watcher', watchPath: folder }, mappings: [{ strategy: 'csv-column', columnIndex: 0, targetField: 'singleValue' }] });
  app.syncActiveProfiles([configured]); fs.appendFileSync(file, '20\n');
  await until(() => app.readings.length === 1); assert.equal(app.readings[0].mappedFields.singleValue, 20);
  app.syncActiveProfiles([{ ...configured, mappings: [{ ...configured.mappings[0], multiplier: 10 }] }]); fs.appendFileSync(file, '30\n');
  await until(() => app.readings.length === 2); assert.equal(app.readings[1].mappedFields.singleValue, 300);
});

test('capture displays transport data without dispatching it into test forms', t => {
  const app = bridge(t); app.readingSink(profile({ captureOnly: true }), 'TEST')('I: 12.3');
  assert.equal(app.readings.length, 0); assert.equal(app.events[0].data.rawData, 'I: 12.3');
  assert.equal(app.handlers.get('ipc:capture-start')(null, { type: 'modbus-tcp' }).success, false);
});

test('unsupported Modbus never reports a successful reader or connection', async t => {
  const app = bridge(t);
  assert.equal(app.syncActiveProfiles([profile({ connection: { type: 'modbus-tcp' } })]).activeWatchersCount, 0);
  assert.equal((await app.handlers.get('ipc:test-connection')(null, { type: 'modbus-tcp' })).success, false);
  assert.ok(app.events.some(event => event.data.error?.includes('not implemented')));
});

test('paused dispatch retains metadata and reading identity for manual transmission', async t => {
  const app = bridge(t); app.handlers.get('ipc:set-auto-dispatch')(null, false);
  app.readingSink(profile({ mappings: [mapping] }), 'TEST')('I: 12.3', { ratioIdx: 1 }); assert.equal(app.readings.length, 0);
  const pending = app.events.find(event => event.channel === 'reading:dispatched').data; assert.equal(pending.status, 'pending');
  await app.handlers.get('ipc:dispatch-reading')(null, pending);
  assert.equal(app.readings[0].metadata.ratioIdx, 1); assert.equal(app.readings[0].readingId, pending.readingId);
});

test('HTTP adds the required envelope, rejects invalid origins/input and reaches WebSocket clients', async t => {
  const app = bridge(t); app.createWsServer(0); await once(app.api.server, 'listening');
  const url = 'http://127.0.0.1:' + app.api.server.address().port;
  const socket = new WebSocket(url.replace('http:', 'ws:')); await once(socket, 'open'); t.after(() => socket.terminate());
  const message = once(socket, 'message');
  assert.equal((await fetch(url + '/api/reading', { method: 'POST', body: JSON.stringify({ targetForm: 'CORE_TESTING', mappedFields: { singleValue: 0 } }) })).status, 200);
  assert.equal(JSON.parse((await message)[0]).type, 'MACHINE_READING');
  assert.equal((await fetch(url + '/api/reading', { method: 'POST', body: '{"targetForm":"ALL","mappedFields":{}}' })).status, 400);
  assert.equal((await fetch(url + '/api/status', { headers: { Origin: 'https://untrusted.example' } })).status, 401);
});

test('LAN access requires a configured token and validates it', async t => {
  const app = bridge(t); app.env.ADVENT_BRIDGE_HOST = '0.0.0.0'; app.createWsServer(0); assert.equal(app.api.server, null);
  app.env.ADVENT_BRIDGE_TOKEN = 'test-secret'; app.createWsServer(0); await once(app.api.server, 'listening');
  const url = 'http://127.0.0.1:' + app.api.server.address().port;
  assert.equal((await fetch(url + '/api/status')).status, 401); assert.equal((await fetch(url + '/api/status?token=test-secret')).status, 200);
});

test('legacy aliases preserve explicit values and convert documented mA into amperes', () => {
  const fields = helpers.normalizeMachineFields({ secondaryResistance: 0.485, kneepointVoltage: 100, excitingCurrent: 18.4 });
  assert.equal(fields.resistance, 0.485); assert.equal(fields.vk, 100); assert.equal(fields.iexVk, 18.4); assert.equal(fields.excitationCurrent, 0.0184);
  assert.ok(Math.abs(fields.vkVal - 110) < 1e-10); assert.equal(helpers.normalizeMachineFields({ resistance: 0, secondaryResistance: 9 }).resistance, 0);
});

test('routing isolates stages, rejects wrong identities, and ignores repeated IDs and partial results', () => {
  const { BridgeConnectionManager } = loadTs('frontend/src/utils/useMachineBridge.ts', '\nexport { BridgeConnectionManager };', { './machineReadings': helpers });
  const manager = BridgeConnectionManager.getInstance(), reached = [];
  for (const targetForm of ['SECONDARY_TESTING', 'PRIMARY_TESTING', 'FINAL_TESTING', 'PT_PRETEST', 'PT_TESTING', 'ALL']) manager.subscribers.add({ targetForm, onReading: () => reached.push(targetForm) });
  const reading = { type: 'MACHINE_READING', readingId: 'one', targetForm: 'PRIMARY_TESTING', mappedFields: { ratioError: 0 } };
  manager.notifyReading(reading); manager.notifyReading(reading); assert.deepEqual(reached, ['PRIMARY_TESTING', 'ALL']);
  assert.equal(helpers.matchesMachineContext({ ...reading, metadata: { coreId: 'OTHER' } }, { coreId: 'EXPECTED' }), false);
  assert.equal(helpers.matchesMachineContext({ ...reading, metadata: { transformerId: 'UNIT' } }, { transformerId: ['mongo-id', 'UNIT'] }), true);
  manager.notifyReading({ ...reading, readingId: 'partial', metadata: { complete: false } }); assert.equal(reached.length, 2);
});

test('metering values target percentage and burden without guessing ambiguous indices', () => {
  const rows = [{ current: '5%', r100: 'manual' }, { current: '100%' }];
  const applied = helpers.applyMeteringReading(rows, { mappedFields: { ratioError5pct: 0, phaseError5pct: 2, ratioError100pct: -0.1 } });
  assert.equal(applied[0].r100, '0'); assert.equal(applied[0].p100, '2'); assert.equal(applied[1].r100, '-0.1');
  assert.equal(helpers.machineRatioIndex([{ ratio: '200/5' }, { ratio: '400/5' }], { mappedFields: {} }), -1);
  assert.equal(helpers.machineRatioIndex([{ ratio: '200/5' }], { mappedFields: {}, metadata: { ratioIdx: -1 } }), -1);
  assert.equal(helpers.applyMeteringReading(rows, { mappedFields: { ratioError: 4 }, metadata: { rowIndex: -1 } }), rows);
  assert.equal(helpers.applyMeteringReading(rows, { mappedFields: { ratioError: 0 }, metadata: { percentage: 100, burden: 25 } })[1].r25, '0');
});

test('PT pretest and final updates preserve manual values and require valid core/point targets', () => {
  const report = { preTesting: { metering1: { ratioError100: 'manual' } }, accuracyTest: { metering1: { 80: {}, 100: {} } }, testedBy: 'Operator' };
  const reading = { mappedFields: { ratioError: 0, phaseError: 2 }, metadata: { coreId: 'metering1', percentage: 80 } };
  assert.equal(helpers.applyPTReading(report, reading, true).preTesting.metering1.ratioError100, '0');
  const final = helpers.applyPTReading(report, reading, false); assert.equal(final.accuracyTest.metering1[80].ratioError100, '0');
  assert.equal(final.preTesting.metering1.ratioError100, 'manual'); assert.equal(final.testedBy, 'Operator');
  assert.equal(helpers.applyPTReading(report, { ...reading, metadata: { coreId: 'unknown' } }, false), report);
  assert.equal(helpers.applyPTReading(report, { mappedFields: { leakage: 0, hvPrimary: 'FAIL' } }, false).finalTesting.hvPrimary, 'NOT OK');
});

test('core form keeps partial points together, rejects unknown cores, and updates explicit single-point retests', () => {
  const source = fs.readFileSync(path.join(root, 'frontend/src/components/testing/CoreTestingForm.tsx'), 'utf8');
  const start = source.indexOf('  const handleMachineReading =');
  const end = start + source.slice(start).search(/\r?\n  const \{\r?\n    isConnected:/);
  const callback = ts.transpileModule(source.slice(start, end) + '\nglobalThis.receive = handleMachineReading;', { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
  const rows = ['A', 'B'].map(internalCoreNo => ({ internalCoreNo, dynamicValues: {}, remark: '' }));
  const columns = [{ id: 'first', bsatValue: '1000' }, { id: 'second', bsatValue: '3000' }];
  const context = { useCallback: fn => fn, isReadOnly: false, rows, activeRowsRef: { current: rows }, focusedMachineRow: { current: null },
    isRowLocked: row => Boolean(row.locked), isProtectionCore: false, isPSCore: false, protectionBColumns: [], psBColumns: [], bsatColumns: columns,
    isPreTest: false, batchData: null, setRows: () => {}, calculateRemark: row => Object.values(row.dynamicValues).some(value => Number(value) > 9) ? 'F' : '',
    setHighlightedRowIndex: () => {}, setFocusedRowIndex: () => {}, playCaptureChime: () => {}, toast: { info: () => {}, success: () => {} }, setTimeout: () => {} };
  vm.runInNewContext(callback, context);
  context.receive({ mappedFields: { value1000: 10 } });
  assert.equal(context.focusedMachineRow.current, 0);
  context.receive({ mappedFields: { value3000: 20 } });
  assert.equal(context.focusedMachineRow.current, 1);
  assert.deepEqual(plain(context.activeRowsRef.current[0].dynamicValues), { first: '10', second: '20' });
  const before = context.activeRowsRef.current;
  context.receive({ mappedFields: { value1000: 99 }, metadata: { coreId: 'UNKNOWN' } });
  assert.equal(context.activeRowsRef.current, before);
  columns.pop();
  context.receive({ mappedFields: { singleValue: 30 }, metadata: { coreId: 'A' } });
  assert.equal(context.activeRowsRef.current[0].dynamicValues.first, '30');
});
