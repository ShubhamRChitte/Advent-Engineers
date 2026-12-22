const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const backendDir = path.resolve(__dirname, '..');
const frontendDir = path.resolve(backendDir, '../frontend');
const result = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], {
  cwd: frontendDir,
  // Desktop must use its bundled backend, not a developer's web API override.
  env: { ...process.env, VITE_API_URL: '' },
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status || 1);

const source = path.join(frontendDir, 'build');
const destination = path.join(backendDir, 'frontend-build');
if (!fs.existsSync(path.join(source, 'index.html'))) throw new Error('Frontend build is missing index.html');
// Only remove the fixed generated output directory inside Backend.
if (path.dirname(destination) !== backendDir) throw new Error('Invalid frontend build destination');
fs.rmSync(destination, { recursive: true, force: true });
fs.cpSync(source, destination, { recursive: true });
console.log('Prepared fresh frontend assets for Electron.');
