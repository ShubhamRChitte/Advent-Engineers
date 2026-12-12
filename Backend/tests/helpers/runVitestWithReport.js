const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const backendDir = path.resolve(__dirname, '../..');
const rootDir = path.resolve(backendDir, '..');
const reportDir = path.join(rootDir, 'reports');
const jsonReportPath = path.join(reportDir, 'backend-results.json');
const htmlReportPath = path.join(reportDir, 'backend-report.html');

fs.mkdirSync(reportDir, { recursive: true });

const vitestBin = path.join(backendDir, 'node_modules', '.bin', process.platform === 'win32' ? 'vitest.cmd' : 'vitest');

const result = spawnSync(
  vitestBin,
  ['run', '--reporter=default', '--reporter=json', `--outputFile=${jsonReportPath}`],
  {
    cwd: backendDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  }
);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

if (fs.existsSync(jsonReportPath)) {
  try {
    const data = JSON.parse(fs.readFileSync(jsonReportPath, 'utf8'));
    const suites = data.testResults || [];
    const rows = suites
      .map((suite) => {
        const relFile = path.relative(rootDir, suite.name).replace(/\\/g, '/');
        const testsHtml = (suite.assertionResults || [])
          .map((t) => {
            const statusClass = t.status === 'passed' ? 'pass' : 'fail';
            const badge = t.status === 'passed' ? 'PASS' : t.status.toUpperCase();
            const err =
              t.failureMessages && t.failureMessages.length > 0
                ? `<pre class="err">${escapeHtml(t.failureMessages.join('\n'))}</pre>`
                : '';
            return `<tr>
              <td><span class="badge ${statusClass}">${badge}</span></td>
              <td>${escapeHtml(t.title)}</td>
              <td>${Math.round(t.duration || 0)} ms</td>
            </tr>${err ? `<tr><td colspan="3">${err}</td></tr>` : ''}`;
          })
          .join('\n');

        return `<section class="suite">
          <h2>${escapeHtml(relFile)}</h2>
          <table>
            <thead><tr><th>Status</th><th>Test Case</th><th>Duration</th></tr></thead>
            <tbody>${testsHtml}</tbody>
          </table>
        </section>`;
      })
      .join('\n');

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Advent Engineers - Backend Pipeline Test Report</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; margin: 24px; background: #0f172a; color: #e2e8f0; }
    h1 { margin: 0 0 8px; font-size: 22px; }
    .meta { color: #94a3b8; margin-bottom: 20px; font-size: 14px; }
    .cards { display: flex; gap: 12px; margin-bottom: 24px; flex-wrap: wrap; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 8px; padding: 12px 18px; min-width: 140px; }
    .card strong { display: block; font-size: 22px; margin-top: 4px; }
    .suite { background: #1e293b; border: 1px solid #334155; border-radius: 8px; padding: 16px; margin-bottom: 16px; }
    .suite h2 { margin: 0 0 12px; font-size: 16px; color: #38bdf8; }
    table { width: 100%; border-collapse: collapse; font-size: 14px; }
    th, td { text-align: left; padding: 8px 10px; border-top: 1px solid #334155; }
    th { color: #94a3b8; border-top: none; }
    .badge { padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; }
    .badge.pass { background: #065f46; color: #6ee7b7; }
    .badge.fail { background: #7f1d1d; color: #fca5a5; }
    .err { background: #020617; color: #fca5a5; padding: 10px; border-radius: 6px; overflow-x: auto; font-size: 12px; }
  </style>
</head>
<body>
  <h1>Advent Engineers - Automated Backend Pipeline Report</h1>
  <div class="meta">Generated: ${new Date().toISOString()}</div>
  <div class="cards">
    <div class="card">Total Suites<strong>${data.numTotalTestSuites ?? suites.length}</strong></div>
    <div class="card">Passed Suites<strong>${data.numPassedTestSuites ?? 0}</strong></div>
    <div class="card">Total Tests<strong>${data.numTotalTests ?? 0}</strong></div>
    <div class="card">Passed Tests<strong>${data.numPassedTests ?? 0}</strong></div>
    <div class="card">Failed Tests<strong>${data.numFailedTests ?? 0}</strong></div>
  </div>
  ${rows}
</body>
</html>`;

    fs.writeFileSync(htmlReportPath, html, 'utf8');
    console.log(`\nBackend test reports saved:\n  HTML: ${htmlReportPath}\n  JSON: ${jsonReportPath}`);
  } catch (err) {
    console.warn('Could not build HTML summary:', err.message);
  }
}

process.exit(result.status ?? 1);
