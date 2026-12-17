const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createPaths } = require('../core/paths');
const { load } = require('../core/registry');
const { prepareTemplates } = require('../core/manager');
const { applyPostInstall } = require('../core/installer');

test('phase 2 manifests include PHP runtimes and render service templates', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-phase2-'));
  const paths = createPaths(root).ensureData();
  fs.cpSync(path.join(__dirname, '..', 'services'), paths.services, { recursive: true });
  fs.cpSync(path.join(__dirname, '..', 'templates'), paths.templates, { recursive: true });
  const registry = load(paths);
  assert.deepEqual(registry.services.filter(item => item.kind === 'php').map(item => item.id), ['php84', 'php82', 'php83']);
  prepareTemplates([{ from: 'templates/my.ini.tpl', to: 'runtime/mariadb/my.ini' }], { root, data: paths.data, runtime: paths.runtime, logs: paths.logs, mysqlPort: 3307 }, root);
  assert.match(fs.readFileSync(path.join(paths.runtime, 'mariadb', 'my.ini'), 'utf8'), /port=3307/);
});

test('phase 2 post-install renders a PHP ini into the selected runtime', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-phase2-'));
  fs.mkdirSync(path.join(root, 'templates'), { recursive: true });
  fs.writeFileSync(path.join(root, 'templates', 'php.ini.tpl'), 'error_log="{{logs}}/php.log"\n');
  await applyPostInstall({ id: 'php83', postInstall: { templates: [{ from: 'templates/php.ini.tpl', to: 'bin/php83/php.ini' }] } }, root);
  assert.match(fs.readFileSync(path.join(root, 'bin', 'php83', 'php.ini'), 'utf8'), /php\.log/);
});
