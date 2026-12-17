const path = require('node:path');
const fs = require('node:fs');
const { createPaths } = require('../core/paths');
const { load } = require('../core/registry');
const { load: loadSettings } = require('../core/settings');
const { ServiceManager } = require('../core/manager');

const paths = createPaths(process.cwd()).ensureData();
const settings = loadSettings(paths.settings);
const registry = load(paths);
const services = new Map(registry.services.map(service => [service.id, service]));
const manager = new ServiceManager({ paths, services, variables: settings });
const installed = id => {
  const service = services.get(id);
  const candidates = Array.isArray(service?.exe) ? service.exe : [service?.exe];
  return candidates.some(candidate => candidate && fs.existsSync(path.resolve(paths.root, candidate)));
};

(async () => {
  const result = { apache: null, mariadb: null };
  try {
    if (!installed('apache')) throw new Error('Apache binary is missing; run npm run dev:setup for details');
    await manager.start('apache');
    const response = await fetch(`http://127.0.0.1:${settings.apachePort}/`);
    result.apache = { status: response.status, body: await response.text() };
    if (installed('mariadb')) {
      await manager.start('mariadb');
      result.mariadb = { state: manager.state('mariadb') };
    } else result.mariadb = { skipped: true, reason: 'MariaDB binary is missing' };
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } finally {
    await manager.stopAll();
  }
})().catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
