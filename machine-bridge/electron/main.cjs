'use strict';

const { app, BrowserWindow, ipcMain, shell, Tray, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const os = require('os');
const { execSync } = require('child_process');
const WebSocket = require('ws');
const log = require('electron-log');
const { parse: parseCsv } = require('csv-parse/sync');
const { randomUUID } = require('crypto');

// ─── State ────────────────────────────────────────────────────────────────────
let mainWindow = null;
let tray = null;
let wss = null;
let httpServer = null;
let wsPort = 9876;
const activeClients = new Map();
const activeWatchers = new Map(); // profileId -> cleanup fn
const profileVersions = new Map();
let captureCleanup = null;
let autoDispatch = true;

// ─── Helpers ──────────────────────────────────────────────────────────────────
const isDev = process.env.NODE_ENV === 'development' || !app.isPackaged;

function getLocalIps() {
  const interfaces = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        ips.push({ iface: name, address: iface.address });
      }
    }
  }
  return ips;
}

function sendToRenderer(channel, data) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, data);
  }
}

// ─── Dual HTTP + WebSocket Server ─────────────────────────────────────────────
function getMobileHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>Advent Machine Link - Mobile Controller</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
    body { background: #f8fafc; color: #0f172a; padding: 16px; min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; }
    .card { background: white; border-radius: 16px; padding: 22px; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.07); width: 100%; max-width: 420px; border: 1px solid #e2e8f0; }
    .header { text-align: center; margin-bottom: 20px; }
    .badge { display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; background: #ecfdf5; color: #065f46; border-radius: 9999px; font-size: 12px; font-weight: 700; border: 1px solid #a7f3d0; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #10b981; }
    h1 { font-size: 20px; font-weight: 800; color: #003a70; margin-top: 8px; }
    p { font-size: 13px; color: #64748b; margin-top: 4px; }
    .btn { display: block; width: 100%; padding: 14px; border: none; border-radius: 12px; font-size: 15px; font-weight: 700; cursor: pointer; transition: all 0.15s; margin-bottom: 10px; }
    .btn-primary { background: #003a70; color: white; }
    .btn-primary:active { background: #00274d; transform: scale(0.98); }
    .btn-emerald { background: #059669; color: white; }
    .btn-emerald:active { background: #047857; transform: scale(0.98); }
    .input-group { margin-top: 14px; text-align: left; }
    label { font-size: 12px; font-weight: 700; color: #475569; display: block; margin-bottom: 6px; text-transform: uppercase; }
    input, select { width: 100%; padding: 12px; border: 1.5px solid #cbd5e1; border-radius: 10px; font-size: 16px; outline: none; }
    input:focus, select:focus { border-color: #003a70; }
    .toast { display: none; padding: 12px; border-radius: 10px; font-size: 13px; font-weight: 600; text-align: center; margin-top: 12px; }
    .toast-success { background: #dcfce7; color: #15803d; border: 1px solid #86efac; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <span class="badge"><span class="dot"></span> Bridge Active :${wsPort}</span>
      <h1>Advent Machine Link</h1>
      <p>Mobile Hardware Transmitter</p>
    </div>

    <div style="margin-bottom: 16px;">
      <button class="btn btn-primary" onclick="sendQuickCore()">Send PS Core Reading (48.3 mA)</button>
      <button class="btn btn-emerald" onclick="sendQuickSecondary()">Send Secondary Reading</button>
    </div>

    <div class="input-group">
      <label>Target Testing Form</label>
      <select id="formSelect">
        <option value="CORE_TESTING">Core Testing</option>
        <option value="SECONDARY_TESTING">Secondary Testing</option>
        <option value="FINAL_TESTING">Final Testing</option>
      </select>
    </div>

    <div class="input-group">
      <label>Custom Value / mA</label>
      <input type="text" id="valInput" placeholder="e.g. 48.3 or -0.12" inputmode="decimal">
    </div>

    <button class="btn btn-primary" style="margin-top: 16px;" onclick="sendCustom()">Transmit Reading to PC</button>
    <div id="toast" class="toast toast-success"></div>
  </div>

  <script>
    async function transmit(payload) {
      try {
        const res = await fetch('/api/reading' + location.search, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        showToast('Reading dispatched to PC testing form!');
      } catch (err) {
        showToast('Transmission error: ' + err.message);
      }
    }

    function showToast(msg) {
      const t = document.getElementById('toast');
      t.innerText = msg;
      t.style.display = 'block';
      setTimeout(() => { t.style.display = 'none'; }, 3500);
    }

    function sendQuickCore() {
      transmit({
        profileId: 'mobile-phone',
        profileName: 'Mobile Smartphone',
        targetForm: 'CORE_TESTING',
        mappedFields: { singleValue: '48.3', '1': '48.3', '1.5': '48.3', iex: '48.3', value1000: '12.45', value3000: '28.30' },
        timestamp: new Date().toISOString(),
        dataSource: 'manual'
      });
    }

    function sendQuickSecondary() {
      transmit({
        profileId: 'mobile-phone',
        profileName: 'Mobile Smartphone',
        targetForm: 'SECONDARY_TESTING',
        mappedFields: { r100: '-0.12', p100: '2.8', r25: '-0.08', p25: '3.1', ratioError100: '-0.12', phaseError: '2.8', resistance: '0.345', alf: '10', excitationCurrent: '8.4' },
        timestamp: new Date().toISOString(),
        dataSource: 'manual'
      });
    }

    function sendCustom() {
      const form = document.getElementById('formSelect').value;
      const val = document.getElementById('valInput').value || '48.3';
      transmit({
        profileId: 'mobile-phone',
        profileName: 'Mobile Smartphone',
        targetForm: form,
        mappedFields: { singleValue: val, '1': val, '1.5': val, value: val, iex: val, r100: val, ratioError100: val },
        timestamp: new Date().toISOString(),
        dataSource: 'manual'
      });
    }
  </script>
</body>
</html>`;
}

function startWsServer(port) {
  if (httpServer) {
    log.info(`[Server] Closing existing server on port ${wsPort}`);
    if (wss) {
      try { wss.clients.forEach(client => client.terminate()); wss.close(); } catch (e) {}
      wss = null;
    }
    httpServer.close(() => createWsServer(port));
    httpServer = null;
  } else {
    createWsServer(port);
  }
}

function createWsServer(port) {
  wsPort = port;
  const host = process.env.ADVENT_BRIDGE_HOST || '127.0.0.1';
  const token = process.env.ADVENT_BRIDGE_TOKEN;
  if (!['127.0.0.1', 'localhost', '::1'].includes(host) && !token) {
    sendToRenderer('ws:status', { listening: false, port, error: 'LAN access requires ADVENT_BRIDGE_TOKEN' });
    return;
  }
  const authorized = (req) => {
    const origin = req.headers.origin;
    const origins = (process.env.ADVENT_BRIDGE_ORIGINS || '').split(',').map(value => value.trim());
    const localOrigin = origin && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(origin);
    if (origin && !localOrigin && origin !== 'http://' + req.headers.host && !origins.includes(origin)) return false;
    return !token || req.headers.authorization === `Bearer ${token}` || new URL(req.url, 'http://localhost').searchParams.get('token') === token;
  };

  try {
    httpServer = http.createServer((req, res) => {
      const requestPath = new URL(req.url, 'http://localhost').pathname;
      // Restrict ingestion to configured clients.
      if (!authorized(req) && req.method !== 'OPTIONS') { res.writeHead(401); res.end('Bridge access denied'); return; }
      if (req.headers.origin) res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      // HTTP Ingest endpoint: phone, tablet, curl, or test tools can POST reading JSON directly
      if (req.method === 'POST' && requestPath === '/api/reading') {
        let body = '';
        req.on('data', (chunk) => { body += chunk; if (body.length > 65536) req.destroy(); });
        req.on('end', () => {
          try {
            const payload = normalizeReading(JSON.parse(body));
            const sent = broadcastToAll(payload);
            sendToRenderer('reading:dispatched', payload);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: true, clientsNotified: sent }));
          } catch (e) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: 'Invalid JSON payload' }));
          }
        });
        return;
      }

      // Health & device status endpoint (if JSON explicitly requested)
      if (req.method === 'GET' && (requestPath === '/api/status' || (req.headers.accept && req.headers.accept.includes('application/json')))) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          status: 'online',
          service: 'Advent Machine Link Studio',
          wsPort,
          connectedClients: wss ? wss.clients.size : 0,
          localIps: getLocalIps(),
          message: 'Listening for WebSocket test benches and HTTP reading dispatches'
        }, null, 2));
        return;
      }

      // If client (phone browser, desktop browser) opens ANY URL via GET: serve Mobile Web Controller
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(getMobileHtml());
        return;
      }

      res.writeHead(404);
      res.end();
    });

    wss = new WebSocket.Server({ server: httpServer, verifyClient: ({ req }) => authorized(req) });

    wss.on('connection', (ws, req) => {
      const clientIp = req.socket.remoteAddress || 'unknown';
      activeClients.set(ws, { ip: clientIp, connectedAt: new Date().toISOString() });
      log.info(`[WS] Client connected from ${clientIp} (Total: ${wss.clients.size})`);
      sendToRenderer('ws:client-connected', { ip: clientIp, totalClients: wss.clients.size });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'PING') {
            ws.send(JSON.stringify({ type: 'PONG', timestamp: new Date().toISOString() }));
          } else if (msg.type === 'MACHINE_READING') {
            // Forward reading from external socket (e.g. phone or tester machine) to testing panel
            const reading = normalizeReading(msg);
            broadcastToAll(reading);
            sendToRenderer('reading:dispatched', reading);
          }
        } catch (e) {
          log.warn('[WS] Non-JSON message received:', raw.toString());
        }
      });

      ws.on('close', () => {
        activeClients.delete(ws);
        log.info(`[WS] Client disconnected: ${clientIp} (Remaining: ${wss.clients.size})`);
        sendToRenderer('ws:client-disconnected', { ip: clientIp, totalClients: wss.clients.size });
      });

      ws.on('error', (err) => {
        log.error('[WS] Client socket error:', err.message);
      });
    });

    httpServer.listen(port, host, () => {
      log.info(`[Server] Dual WS + HTTP Server listening on ${host}:${port}`);
      sendToRenderer('ws:status', { listening: true, port, localIps: getLocalIps() });
    });

    httpServer.on('error', (err) => {
      log.error('[Server] Server error:', err.message);
      sendToRenderer('ws:status', { listening: false, port, error: err.message });
    });

  } catch (err) {
    log.error('[Server] Failed to start:', err.message);
    sendToRenderer('ws:status', { listening: false, port, error: err.message });
  }
}

function normalizeReading(reading) {
  if (!reading || !['CORE_TESTING', 'SECONDARY_TESTING', 'PRIMARY_TESTING', 'FINAL_TESTING', 'PT_PRETEST', 'PT_TESTING'].includes(reading.targetForm)
      || !reading.mappedFields || Array.isArray(reading.mappedFields) || typeof reading.mappedFields !== 'object'
      || !Object.values(reading.mappedFields).length
      || Object.values(reading.mappedFields).some(value => !['string', 'number'].includes(typeof value) || (typeof value === 'number' && !Number.isFinite(value)))) {
    throw new Error('Invalid machine reading');
  }
  return { ...reading, type: 'MACHINE_READING', readingId: reading.readingId || randomUUID(), timestamp: reading.timestamp || new Date().toISOString() };
}

function broadcastToAll(message) {
  if (!wss) return 0;
  let sent = 0;
  const payload = JSON.stringify(message);
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
      sent++;
    }
  });
  log.info(`[WS] Broadcast to ${sent} client(s):`, JSON.stringify(message));
  return sent;
}

function getAppIcon() {
  const devIcon = path.join(__dirname, '../public/icon.ico');
  const prodIcon = path.join(__dirname, '../dist/icon.ico');
  const resourceIcon = path.join(process.resourcesPath || '', 'public/icon.ico');
  if (fs.existsSync(devIcon)) return devIcon;
  if (fs.existsSync(prodIcon)) return prodIcon;
  if (fs.existsSync(resourceIcon)) return resourceIcon;
  return devIcon;
}

// ─── Main Window ──────────────────────────────────────────────────────────────
function createWindow() {
  const iconPath = getAppIcon();
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    title: 'Advent Machine Link Studio',
    icon: iconPath,
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.cjs'),
    },
    frame: true,
    show: false,
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    // Send current WS status when renderer is ready
    sendToRenderer('ws:status', { listening: Boolean(httpServer?.listening), port: wsPort });
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      mainWindow.hide();
      return false;
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// ─── System Tray ──────────────────────────────────────────────────────────────
function createTray() {
  if (tray) return;
  const iconPath = getAppIcon();
  try {
    tray = new Tray(iconPath);
    tray.setToolTip(`Advent Machine Link Studio (Port: ${wsPort})`);

    updateTrayMenu();

    tray.on('double-click', () => {
      if (mainWindow) {
        mainWindow.show();
        mainWindow.focus();
      }
    });

    tray.on('click', () => {
      if (mainWindow) {
        mainWindow.show();
        mainWindow.focus();
      }
    });
  } catch (err) {
    log.warn('[Tray] Failed to initialize tray:', err.message);
  }
}

function updateTrayMenu() {
  if (!tray) return;
  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Advent Machine Link Studio',
      enabled: false,
    },
    {
      label: `Bridge Active :${wsPort} (${activeClients.size} sockets)`,
      enabled: false,
    },
    {
      label: `Active Daemons: ${activeWatchers.size}`,
      enabled: false,
    },
    { type: 'separator' },
    {
      label: 'Open Machine Link Window',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    {
      label: 'Minimize to System Tray',
      click: () => {
        if (mainWindow) {
          mainWindow.hide();
        }
      },
    },
    { type: 'separator' },
    {
      label: 'Exit Advent Machine Link',
      click: () => {
        app.isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(contextMenu);
}

// ─── Hardware Daemon & Extraction Engine ──────────────────────────────────────
const CONTEXT_FIELDS = ['transformerId', 'uniqueId', 'coreId', 'internalCoreNo', 'coreVendorNo', 'coreType', 'ratio', 'percentage', 'burden', 'ptStage'];
const STATUS_FIELDS = ['polarityResult', 'hvSecondaryWinding', 'hvPrimaryWinding', 'hvBetweenCore', 'ovitTest', 'hvSecondary', 'hvPrimary', 'inducedOverVoltage', 'polarityTesting'];
const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const delimiterOf = (value, fallback = '\n') => (value || fallback).replace(/\\r/g, '\r').replace(/\\n/g, '\n').replace(/\\t/g, '\t');
const csvRecords = (text) => parseCsv(text, { bom: true, delimiter: [',', ';', '\t', '|'], trim: true, skip_empty_lines: true, relax_column_count: true, raw: true });

function parseDataLine(rawText, mappings = []) {
  const mapped = {};
  if (!rawText?.trim()) return mapped;
  const text = rawText.trim();
  const columns = mappings.some(m => m.strategy === 'csv-column') ? csvRecords(text)[0]?.record || [] : [];
  for (const m of mappings) {
    if (!m.targetField || ['__proto__', 'constructor', 'prototype'].includes(m.targetField)) continue;
    let value;
    try {
      if (m.strategy === 'csv-column') value = columns[m.columnIndex];
      if (m.strategy === 'key-value' && m.key) {
        const key = m.key.replace(/[.*+?^\x24{}()|[\]\\]/g, '\\$&');
        value = text.match(new RegExp('(?:^|[,;\\s])' + key + '\\s*[:=]\\s*([+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[+-]?\\d+)?)', 'im'))?.[1];
      }
      if (m.strategy === 'json-path' && m.jsonPath) value = m.jsonPath.split('.').reduce((v, key) => v?.[key], JSON.parse(text));
      if ((value === undefined || value === null) && m.pattern) value = text.match(new RegExp(m.pattern, 'im'))?.[m.matchGroup ?? 1];
      if (value === undefined || value === null || String(value).trim() === '') continue;
      const raw = String(value).trim();
      if (CONTEXT_FIELDS.includes(m.targetField)) mapped[m.targetField] = raw;
      else if (numeric.test(raw)) {
        const result = Number(raw) * (m.multiplier ?? 1) + (m.offset ?? 0);
        if (Number.isFinite(result)) mapped[m.targetField] = result;
      } else if ((STATUS_FIELDS.includes(m.targetField) || m.targetField === 'remark') && /^(pass|fail|ok|not ok|p|f)$/i.test(raw)) mapped[m.targetField] = raw;
    } catch (error) { log.warn('[Extraction]', error.message); }
  }
  return mapped;
}

function reportConnection(profile, connected, error) {
  sendToRenderer('hardware:status', { profileId: profile.id, connected, error, lastSeen: new Date().toISOString() });
}

function readingSink(profile, source) {
  let record = '';
  const marker = profile.connection?.recordDelimiter && delimiterOf(profile.connection.recordDelimiter);
  const receive = (line, metadata = {}) => {
    sendToRenderer('hardware:data', { profileId: profile.id, rawData: line });
    if (profile.captureOnly) return;
    if (marker) {
      record += line + '\n';
      if (!line.includes(marker)) return;
      line = record;
      record = '';
    }
    const mappedFields = parseDataLine(line, profile.mappings);
    if (!Object.keys(mappedFields).some(key => !CONTEXT_FIELDS.includes(key))) return;
    const payload = { type: 'MACHINE_READING', readingId: randomUUID(), source, profileId: profile.id, profileName: profile.profileName,
      targetForm: profile.targetForm, mappedFields, timestamp: new Date().toISOString(), dataSource: 'machine_auto',
      metadata: { ...Object.fromEntries(CONTEXT_FIELDS.filter(key => mappedFields[key] !== undefined).map(key => [key, mappedFields[key]])), ...metadata } };
    const sentCount = autoDispatch ? broadcastToAll(payload) : 0;
    sendToRenderer('reading:dispatched', { ...payload, rawData: line, status: sentCount ? 'dispatched' : 'pending' });
  };
  receive.reset = () => { record = ''; };
  return receive;
}

function startFileWatcher(profile) {
  const watchPath = profile.connection?.watchPath;
  if (!watchPath) { reportConnection(profile, false, 'Select an export folder'); return null; }
  const timers = new Map(), snapshots = new Map();
  const receive = readingSink(profile, 'FILE_WATCHER');
  const recordsOf = content => profile.mappings?.some(m => m.strategy === 'csv-column')
    ? csvRecords(content).map(row => row.raw.trim()) : content.split(/\r?\n/).filter(line => line.trim());
  try {
    fs.mkdirSync(watchPath, { recursive: true });
    const pattern = new RegExp('^' + (profile.connection.filePattern || '*.*').replace(/[.+?^\x24{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 'i');
    // Existing exports are the starting position, including after profile edits/restarts.
    for (const filename of fs.readdirSync(watchPath).filter(name => pattern.test(name))) {
      try { snapshots.set(filename, recordsOf(fs.readFileSync(path.join(watchPath, filename), 'utf8'))); } catch (error) {}
    }
    const watcher = fs.watch(watchPath, (eventType, filename) => {
      if (!filename || !pattern.test(filename)) return;
      clearTimeout(timers.get(filename));
      const fullPath = path.join(watchPath, filename);
      const read = () => {
        timers.delete(filename);
        try {
          if (!fs.existsSync(fullPath)) { snapshots.delete(filename); return; }
          if (!fs.statSync(fullPath).isFile()) return;
          const content = fs.readFileSync(fullPath, 'utf8');
          const records = recordsOf(content);
          const previous = snapshots.get(filename) || [];
          const offset = previous.every((line, i) => records[i] === line) ? previous.length : 0;
          for (let i = offset; i < records.length; i++) {
            if (previous[i] !== records[i]) receive(records[i], { filename, recordIndex: i });
          }
          snapshots.set(filename, records);
          reportConnection(profile, true);
        } catch (error) { reportConnection(profile, false, error.message); }
      };
      // Wait for two matching sizes/timestamps before consuming an export being written.
      const settle = () => {
        try {
          const before = fs.statSync(fullPath);
          timers.set(filename, setTimeout(() => {
            try {
              const after = fs.statSync(fullPath);
              if (before.size !== after.size || before.mtimeMs !== after.mtimeMs) settle();
              else read();
            } catch (error) { snapshots.delete(filename); }
          }, 150));
        } catch (error) { snapshots.delete(filename); }
      };
      timers.set(filename, setTimeout(settle, 350));
    });
    reportConnection(profile, true);
    return () => { timers.forEach(clearTimeout); watcher.close(); reportConnection(profile, false); };
  } catch (error) { reportConnection(profile, false, error.message); return null; }
}

function startSerialWatcher(profile) {
  try {
    const { SerialPort } = require('serialport');
    const { ReadlineParser } = require('@serialport/parser-readline');
    const config = profile.connection || {};
    const port = new SerialPort({ path: config.port, baudRate: config.baudRate || 9600, dataBits: config.dataBits || 8,
      stopBits: config.stopBits || 1, parity: config.parity || 'none', autoOpen: false });
    const parser = port.pipe(new ReadlineParser({ delimiter: delimiterOf(config.lineDelimiter, '\r\n') }));
    const receive = readingSink(profile, 'SERIAL_PORT');
    let stopped = false, retry;
    const reopen = () => { clearTimeout(retry); if (!stopped) retry = setTimeout(open, 3000); };
    const open = () => port.open(error => {
      if (stopped) { if (port.isOpen) port.close(); return; }
      reportConnection(profile, !error, error?.message);
      if (error) reopen();
    });
    parser.on('data', line => receive(line.toString()));
    port.on('error', error => reportConnection(profile, false, error.message));
    port.on('close', () => { receive.reset(); reportConnection(profile, false); reopen(); });
    open();
    return () => { stopped = true; clearTimeout(retry); parser.destroy(); if (port.isOpen) port.close(); reportConnection(profile, false); };
  } catch (error) { reportConnection(profile, false, error.message); return null; }
}

function startTcpWatcher(profile) {
  const config = profile.connection || {};
  const client = new (require('net').Socket)();
  const receive = readingSink(profile, 'TCP_STREAM');
  const delimiter = delimiterOf(config.lineDelimiter);
  let stopped = false, retry, timeout, buffer = '';
  const connect = () => {
    timeout = setTimeout(() => client.destroy(new Error('Connection timed out')), 5000);
    client.connect(config.tcpPort || 502, config.tcpHost || config.host || '127.0.0.1');
  };
  client.setEncoding('utf8');
  client.on('connect', () => { clearTimeout(timeout); reportConnection(profile, true); });
  client.on('data', data => {
    buffer += data;
    const lines = buffer.split(delimiter);
    buffer = lines.pop();
    for (const line of lines) if (line.trim()) receive(line.trim());
  });
  client.on('error', error => reportConnection(profile, false, error.message));
  client.on('close', () => {
    clearTimeout(timeout); buffer = ''; receive.reset(); reportConnection(profile, false);
    if (!stopped) retry = setTimeout(connect, 3000);
  });
  connect();
  return () => { stopped = true; clearTimeout(retry); clearTimeout(timeout); client.destroy(); };
}

function stopAllWatchers() {
  for (const cleanup of activeWatchers.values()) cleanup();
  activeWatchers.clear(); profileVersions.clear();
}

function syncActiveProfiles(activeProfiles) {
  const versions = new Map(activeProfiles.map(profile => [profile.id, JSON.stringify(profile)]));
  for (const [id, cleanup] of activeWatchers) {
    if (versions.get(id) !== profileVersions.get(id)) { cleanup(); activeWatchers.delete(id); profileVersions.delete(id); }
  }
  for (const profile of activeProfiles) {
    if (activeWatchers.has(profile.id)) continue;
    const start = { 'file-watcher': startFileWatcher, serial: startSerialWatcher, 'tcp-stream': startTcpWatcher }[profile.connection?.type];
    if (!start) { if (profile.connection?.type !== 'manual') reportConnection(profile, false, 'This protocol is not implemented'); continue; }
    const cleanup = start(profile);
    if (cleanup) { activeWatchers.set(profile.id, cleanup); profileVersions.set(profile.id, versions.get(profile.id)); }
  }
  updateTrayMenu();
  return { activeWatchersCount: activeWatchers.size };
}

ipcMain.handle('ipc:sync-active-profiles', (event, profiles) => syncActiveProfiles(profiles || []));
ipcMain.handle('ipc:set-auto-dispatch', (event, enabled) => { autoDispatch = Boolean(enabled); });
ipcMain.handle('ipc:extract-sample', (event, { sample, mappings }) => {
  if (mappings.some(m => m.strategy === 'csv-column')) {
    return csvRecords(sample).map(row => parseDataLine(row.raw, mappings)).filter(row => Object.keys(row).some(key => !CONTEXT_FIELDS.includes(key))).pop() || {};
  }
  return parseDataLine(sample, mappings);
});
ipcMain.handle('ipc:capture-start', (event, connection) => {
  if (captureCleanup) captureCleanup();
  const start = { serial: startSerialWatcher, 'tcp-stream': startTcpWatcher, 'file-watcher': startFileWatcher }[connection.type];
  if (!start) return { success: false, error: 'Capture is unavailable for this connection type; paste a real export instead.' };
  if ([...profileVersions.values()].some(value => {
    const active = JSON.parse(value).connection;
    return active.type === 'serial' && connection.type === 'serial' && active.port === connection.port;
  })) return { success: false, error: 'Deactivate the profile using this COM port before capturing.' };
  captureCleanup = start({ id: '__capture__', captureOnly: true, connection });
  return { success: Boolean(captureCleanup) };
});
ipcMain.handle('ipc:capture-stop', () => { if (captureCleanup) captureCleanup(); captureCleanup = null; });

// Dispatch a machine reading to all connected WS clients (Advent Testing Panel)
ipcMain.handle('ipc:dispatch-reading', async (event, reading) => {
  const message = normalizeReading({
    type: 'MACHINE_READING',
    source: 'ADVENT_MACHINE_BRIDGE',
    profileId: reading.profileId,
    profileName: reading.profileName,
    targetForm: reading.targetForm,
    mappedFields: reading.mappedFields,
    timestamp: reading.timestamp || new Date().toISOString(),
    dataSource: reading.dataSource || 'machine_auto',
    readingId: reading.readingId || randomUUID(),
    metadata: reading.metadata,
  });

  const sentCount = broadcastToAll(message);
  sendToRenderer('reading:dispatched', { ...message, rawData: reading.rawData, status: sentCount ? 'dispatched' : 'pending' });
  return { success: true, sentCount };
});

function getWindowsSerialPorts() {
  const ports = [];
  if (process.platform === 'win32') {
    try {
      const output = execSync('reg query HKLM\\HARDWARE\\DEVICEMAP\\SERIALCOMM', { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
      const lines = output.split('\n');
      for (const line of lines) {
        const parts = line.trim().split(/\s+/);
        if (parts.length >= 3 && parts[parts.length - 1].startsWith('COM')) {
          const comName = parts[parts.length - 1];
          const devName = parts[0];
          ports.push({
            path: comName,
            manufacturer: devName.includes('Bth') ? 'Bluetooth Serial' : 'Hardware COM / USB Adapter',
            serialNumber: devName,
            pnpId: devName,
          });
        }
      }
    } catch (e) {
      // ignore
    }
  }
  return ports;
}

// List available COM ports using Windows registry + serialport
ipcMain.handle('ipc:get-com-ports', async () => {
  const detected = getWindowsSerialPorts();
  const detectedPaths = new Set(detected.map((p) => p.path));

  try {
    const { SerialPort } = require('serialport');
    const spPorts = await SerialPort.list();
    spPorts.forEach((p) => {
      if (!detectedPaths.has(p.path)) {
        detected.push(p);
        detectedPaths.add(p.path);
      }
    });
  } catch (err) {
    // serialport library optional
  }

  // Ensure standard COM1-COM8 are always accessible
  for (let i = 1; i <= 8; i++) {
    const comName = `COM${i}`;
    if (!detectedPaths.has(comName)) {
      detected.push({
        path: comName,
        manufacturer: 'Configurable COM Port',
        serialNumber: '',
        pnpId: '',
      });
      detectedPaths.add(comName);
    }
  }

  detected.sort((a, b) => {
    const aNum = parseInt(a.path.replace(/\D/g, '')) || 0;
    const bNum = parseInt(b.path.replace(/\D/g, '')) || 0;
    return aNum - bNum;
  });

  return { success: true, ports: detected };
});

function getConnectedUsbDevices() {
  const devices = [];
  if (process.platform === 'win32') {
    const classes = ['WPD', 'AndroidUsbDeviceClass'];
    for (const cls of classes) {
      try {
        const out = execSync(`pnputil /enum-devices /connected /class ${cls}`, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
        let current = {};
        out.split('\n').forEach((line) => {
          const [k, ...v] = line.split(':');
          if (k && v.length) {
            const key = k.trim();
            const val = v.join(':').trim();
            if (key === 'Instance ID') {
              if (current.name) devices.push(current);
              current = { type: cls === 'WPD' ? 'Smartphone / Portable Device (Type-C USB)' : 'Android USB Device' };
            }
            if (key === 'Device Description') current.name = val;
            if (key === 'Manufacturer Name') current.manufacturer = val;
          }
        });
        if (current.name) devices.push(current);
      } catch (e) {}
    }
  }
  return devices;
}

// Comprehensive Connected Devices Inspector (COM ports, Mobile phones via socket/HTTP, LAN clients)
ipcMain.handle('ipc:get-connected-devices', async () => {
  const comPorts = getWindowsSerialPorts();
  const usbDevices = getConnectedUsbDevices();
  const localIps = getLocalIps();
  const bindHost = process.env.ADVENT_BRIDGE_HOST || '127.0.0.1';
  const httpHost = bindHost === '0.0.0.0' ? localIps[0]?.address || 'localhost' : bindHost === '::1' ? '[::1]' : bindHost;
  const clientsList = [];

  activeClients.forEach((info) => {
    clientsList.push({
      ip: info.ip,
      connectedAt: info.connectedAt,
      isLocal: info.ip.includes('127.0.0.1') || info.ip.includes('::1') || info.ip.includes('localhost'),
      type: info.ip.includes('127.0.0.1') || info.ip.includes('::1') ? 'Advent Testing Panel (Local)' : 'External Device / Mobile Phone'
    });
  });

  return {
    success: true,
    comPorts,
    usbDevices,
    localIps,
    connectedClients: clientsList,
    wsPort,
    serverRunning: httpServer && httpServer.listening,
    httpEndpoint: `http://${httpHost}:${wsPort}/api/reading`,
  };
});

// Test a serial/TCP connection
ipcMain.handle('ipc:test-connection', async (event, config) => {
  if (config.type === 'serial') {
    try {
      const { SerialPort } = require('serialport');
      return new Promise((resolve) => {
        const sp = new SerialPort({
          path: config.port,
          baudRate: config.baudRate || 9600,
          dataBits: config.dataBits || 8,
          stopBits: config.stopBits || 1,
          parity: config.parity || 'none',
          autoOpen: false,
        });
        sp.open((err) => {
          if (err) {
            resolve({ success: false, error: err.message });
          } else {
            sp.close();
            resolve({ success: true });
          }
        });
      });
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  if (config.type === 'modbus-tcp') return { success: false, error: 'Modbus register polling is not implemented' };
  if (config.type === 'tcp-stream') {
    return new Promise((resolve) => {
      const net = require('net');
      const socket = new net.Socket();
      const timeout = setTimeout(() => {
        socket.destroy();
        resolve({ success: false, error: 'Connection timed out' });
      }, 5000);

      socket.connect(config.modbusPort || config.tcpPort || 502, config.tcpHost || config.host, () => {
        clearTimeout(timeout);
        socket.destroy();
        resolve({ success: true });
      });

      socket.on('error', (err) => {
        clearTimeout(timeout);
        resolve({ success: false, error: err.message });
      });
    });
  }

  return { success: true }; // manual / file-watcher always passes
});

// WS server control
ipcMain.handle('ws:restart', async (event, { port }) => {
  startWsServer(port || wsPort);
  return { success: true };
});

ipcMain.on('ws:get-status', (event) => {
  event.reply('ws:status', { listening: wss !== null, port: wsPort });
});

// Startup with Windows (Windows registry)
ipcMain.handle('app:set-startup', async (event, { enabled }) => {
  try {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      openAsHidden: false,
    });
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ─── App Lifecycle ─────────────────────────────────────────────────────────────
app.whenReady().then(() => {
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.adventengineers.machinebridge');
  }
  createWindow();
  createTray();
  startWsServer(wsPort);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  // If running in background with tray, do not quit
  if (tray) return;
  if (process.platform !== 'darwin') {
    stopAllWatchers();
    if (wss) wss.close();
    app.quit();
  }
});

app.on('before-quit', () => {
  app.isQuitting = true;
  stopAllWatchers();
  if (captureCleanup) captureCleanup();
  if (wss) {
    log.info('[WS] Closing WebSocket server before quit');
    wss.close();
  }
});
