const { spawnSync } = require('node:child_process');
const { mkdirSync, writeFileSync } = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../../..');
const result = spawnSync('pnpm', ['audit', '--prod', '--json'], {
  cwd: root, shell: process.platform === 'win32', encoding: 'utf8', maxBuffer: 15 * 1024 * 1024,
});
let raw;
try {
  raw = JSON.parse(result.stdout);
  if (!raw.metadata?.vulnerabilities) throw new Error('Values missing');
} catch {
  console.error('Dependency audit could not read registry results.');
  process.exit(1);
}
const severities = ['critical', 'high', 'moderate', 'low', 'info'];
const packages = new Map();
const advisories = Object.values(raw.advisories ?? {}).sort((a, b) => severities.indexOf(a.severity) - severities.indexOf(b.severity));
for (const item of advisories) {
  if (typeof item.module_name !== 'string' || !severities.includes(item.severity) || packages.has(item.module_name)) continue;
  const url = typeof item.url === 'string' && /^https:\/\/github\.com\/advisories\/GHSA-[a-z0-9-]+$/i.test(item.url) ? item.url : undefined;
  packages.set(item.module_name, { name: item.module_name, severity: item.severity, url });
}
const folder = path.resolve(__dirname, '../logs');
mkdirSync(folder, { recursive: true });
const counts = Object.fromEntries(severities.map(severity => [severity, Number(raw.metadata.vulnerabilities[severity]) || 0]));
writeFileSync(path.join(folder, 'dependency-audit.json'), JSON.stringify({
  date: new Date().toISOString(), counts, packages: [...packages.values()].slice(0, 24),
}, null, 2));
console.log(JSON.stringify(counts));
