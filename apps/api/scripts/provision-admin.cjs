const fs = require('node:fs/promises');
const { execFileSync } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const dotenv = require('dotenv');

const root = path.resolve(__dirname, '../../..');
const envFile = path.join(root, 'apps/api/.env');
const credentials = path.join(root, '.local-admin.txt');
dotenv.config({ path: envFile });
const { prisma } = require('@repo/db');

async function provision() {
  const env = await fs.readFile(envFile, 'utf8');
  const email = 'watchalong-admin-' + randomBytes(4).toString('hex') + '@example.local';
  const password = randomBytes(30).toString('base64url');
  const id = randomUUID();
  const file = await fs.open(credentials, 'wx', 0o600);
  let recorded = false;
  try {
    if (process.platform === 'win32') {
      const identity = execFileSync('whoami.exe', ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8' });
      const sid = identity.match(/S-1-[0-9-]+/)?.[0];
      if (!sid) throw new Error('Could not identify the file owner');
      execFileSync('icacls.exe', [credentials, '/inheritance:r', '/grant:r', '*' + sid + ':(F)'], { stdio: 'ignore' });
    }
    await file.writeFile('Watchalong admin\n\nEmail: ' + email + '\nPassword: ' + password + '\nUser ID: ' + id + '\nMonitor: /admin/logs\n');
    recorded = true;
  } finally {
    await file.close();
    if (!recorded) await fs.unlink(credentials);
  }

  const passwordHash = await bcrypt.hash(password, 12);
  await prisma.user.create({ data: { id, email, passwordHash }, select: { id: true } });
  const current = dotenv.parse(env).ADMIN_USER_IDS ?? '';
  const ids = [...new Set([...current.split(',').map(value => value.trim()).filter(Boolean), id])];
  const entry = 'ADMIN_USER_IDS=' + ids.join(',');
  const updated = /^\s*ADMIN_USER_IDS\s*=/m.test(env)
    ? env.replace(/^[ \t]*ADMIN_USER_IDS[ \t]*=.*$/m, entry)
    : env.trimEnd() + '\n' + entry + '\n';
  await fs.writeFile(envFile, updated);
  console.log('Created admin account ' + email + '. Credentials saved to .local-admin.txt.');
}

provision().catch(error => {
  console.error(error.code === 'EEXIST' ? 'A credential file already exists. Read .local-admin.txt.' : 'Admin provisioning failed (' + (error.code || error.name) + ').');
  process.exitCode = 1;
});
