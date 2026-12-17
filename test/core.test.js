const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createPaths } = require('../core/paths');
const settings = require('../core/settings');
const template = require('../core/template');
const registry = require('../core/registry');
const sites = require('../core/sites');
const vhosts = require('../core/vhosts');
const ports = require('../core/ports');
const database = require('../core/database');
const profile = require('../core/profile');

test('template renders nested values and missing values as empty', () => {
  assert.equal(template.render('{{a.b}}/{{missing}}', { a: { b: 4 } }), '4/');
  assert.deepEqual(template.render({ args: ['{{x}}'] }, { x: 'ok' }), { args: ['ok'] });
});

test('settings validates and persists defaults', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-'));
  const file = path.join(directory, 'data', 'settings.json');
  settings.save(file, { apachePort: 8090 });
  assert.equal(settings.load(file).apachePort, 8090);
  assert.throws(() => settings.validate({ ...settings.defaults, apachePort: 80 }), /apachePort/);
});

test('registry loads built-in manifests and filters PHP', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-'));
  const paths = createPaths(root);
  fs.mkdirSync(paths.services, { recursive: true });
  fs.writeFileSync(path.join(paths.services, 'php.json'), JSON.stringify({ id: 'php82', kind: 'php' }));
  const result = registry.load(paths);
  assert.equal(registry.listByKind(result, 'php').length, 1);
});

test('sites scan detects Laravel public root and persists overrides', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-'));
  const www = path.join(root, 'www');
  fs.mkdirSync(path.join(www, 'demo', 'public'), { recursive: true });
  fs.writeFileSync(path.join(www, 'demo', 'public', 'index.php'), '<?php');
  fs.writeFileSync(path.join(www, 'demo', 'artisan'), '');
  const found = sites.scanSites(www);
  assert.equal(found[0].type, 'laravel');
  assert.equal(found[0].docroot, path.join(www, 'demo', 'public'));
});

test('vhosts render PHP wrapper and update hosts block', () => {
  const site = { name: 'demo', host: 'demo.test', docroot: 'C:\\www\\demo', php: 'php84' };
  const result = vhosts.renderVhost(site, { apachePort: 8080 }, 'C:/runtime');
  assert.match(result, /ServerName demo\.test/);
  assert.match(vhosts.updateHosts('127.0.0.1 localhost\n', [site]), /demo\.test/);
});

test('sites persist PHP and document root overrides safely', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-sites-'));
  const www = path.join(root, 'www');
  fs.mkdirSync(path.join(www, 'demo', 'public'), { recursive: true });
  fs.writeFileSync(path.join(www, 'demo', 'public', 'index.php'), '<?php');
  const file = path.join(root, 'sites.json');
  const runtimes = new Map([['php83', { kind: 'php' }]]);
  sites.set(file, www, { tld: 'test', phpRuntime: 'php83' }, runtimes, { name: 'demo', php: 'php83', docroot: 'public' });
  const result = sites.load(file, www, 'test', 'php83');
  assert.equal(result[0].php, 'php83');
  assert.equal(result[0].docroot, path.join(www, 'demo', 'public'));
  assert.throws(() => sites.set(file, www, { tld: 'test', phpRuntime: 'php83' }, runtimes, { name: 'demo', docroot: '..' }), /Document root/);
});

test('netstat parser extracts listening TCP ports', () => {
  const result = ports.parseNetstat('  TCP    127.0.0.1:8080    0.0.0.0:0    LISTENING    1234\n');
  assert.deepEqual(result, [{ port: 8080, pid: 1234 }]);
});

test('database names are restricted before shell execution', () => {
  assert.equal(database.validateName('demo_db-1'), 'demo_db-1');
  assert.throws(() => database.validateName('demo;drop'), /Database names/);
});

test('profiles export and import with format validation', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-'));
  const file = path.join(directory, 'profile.json');
  profile.exportProfile(file, { settings: { tld: 'test' }, services: ['apache'] });
  assert.equal(profile.importProfile(file).services[0], 'apache');
  fs.writeFileSync(file, JSON.stringify({ format: 'other', version: 1 }));
  assert.throws(() => profile.importProfile(file), /Unsupported/);
});
