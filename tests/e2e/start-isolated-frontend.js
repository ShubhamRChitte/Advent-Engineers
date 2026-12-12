const { spawn } = require('child_process');
const path = require('path');

const frontendDir = path.join(__dirname, '../../frontend');
const isWin = process.platform === 'win32';

const child = spawn(
  isWin ? 'cmd.exe' : 'npm',
  isWin ? ['/c', 'npm', 'run', 'dev', '--', '--port', '3100', '--strictPort', '--open=false'] : ['run', 'dev', '--', '--port', '3100', '--strictPort', '--open=false'],
  {
    cwd: frontendDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_API_URL: 'http://localhost:5099/api',
      VITE_SOCKET_URL: 'http://localhost:5099',
    },
  }
);

const shutdown = () => {
  if (!child.killed) {
    child.kill();
  }
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
child.on('exit', (code) => process.exit(code ?? 0));
