const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createPaths } = require('../core/paths');
const { load } = require('../core/registry');
const { prepareTerminal } = require('../core/terminal');
const { preparePhpMyAdmin } = require('../core/tools');
const sites = require('../core/sites');

test('phase 5 terminal keeps the site PHP runtime in PATH', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-phase5-'));
  const paths = createPaths(root).ensureData();
  fs.cpSync(path.join(__dirname, '..', 'templates'), paths.templates, { recursive: true });
  fs.cpSync(path.join(__dirname, '..', 'services'), paths.services, { recursive: true });
  fs.mkdirSync(path.join(paths.www, 'demo'), { recursive: true });
  fs.writeFileSync(path.join(paths.www, 'demo', 'index.php'), '<?php');
  fs.mkdirSync(path.join(paths.bin, 'php', 'php83'), { recursive: true });
  fs.writeFileSync(path.join(paths.bin, 'php', 'php83', 'php.exe'), 'fixture');
  const services = new Map(load(paths).services.map(item => [item.id, item]));
  sites.set(paths.sites, paths.www, { tld: 'test', phpRuntime: 'php83' }, services, { name: 'demo', php: 'php83' });
  const terminal = prepareTerminal(paths, { tld: 'test', phpRuntime: 'php83' }, services, 'demo');
  assert.equal(terminal.env.MYSTACK_PHP, 'php83');
  assert.match(terminal.env.PATH, /php83/);
  const mysqlTerminal = prepareTerminal(paths, { tld: 'test', phpRuntime: 'php83', databaseServer: 'mysql' }, services, 'demo');
  assert.ok(mysqlTerminal.env.PATH.split(path.delimiter).includes(path.join(paths.bin, 'mysql', 'mysql84', 'bin')));
  fs.rmSync(root, { recursive: true, force: true });
});

test('phase 5 phpMyAdmin config follows the MariaDB port', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-phase5-pma-'));
  const paths = createPaths(root).ensureData();
  fs.cpSync(path.join(__dirname, '..', 'templates'), paths.templates, { recursive: true });
  fs.mkdirSync(path.join(paths.bin, 'phpmyadmin'), { recursive: true });
  fs.writeFileSync(path.join(paths.bin, 'phpmyadmin', 'index.php'), '<?php');
  preparePhpMyAdmin(paths, { mysqlPort: 3310 });
  const config = fs.readFileSync(path.join(paths.bin, 'phpmyadmin', 'config.inc.php'), 'utf8');
  assert.match(config, /3310/);
  assert.doesNotMatch(config, /{{/);
  fs.rmSync(root, { recursive: true, force: true });
});
