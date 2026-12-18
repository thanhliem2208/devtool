const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const test = require('node:test');
const sites = require('../core/sites');
const vhosts = require('../core/vhosts');
const { hostsCommand } = require('../core/hosts');
const { createPaths } = require('../core/paths');
const { defaults } = require('../core/settings');

function fixture(t) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-test-'));
  const root = path.join(temporary, 'Thư mục Tiếng Việt');
  fs.mkdirSync(root);
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  return createPaths(root).ensureData();
}

const runtimes = new Map([['php83', { kind: 'php' }], ['php84', { kind: 'php' }]]);

test('sites detect WordPress, Laravel, plain PHP and preserve unrelated overrides', t => {
  const paths = fixture(t);
  for (const name of ['laravel', 'wordpress', 'plain', '___', '.hidden']) fs.mkdirSync(path.join(paths.www, name));
  fs.mkdirSync(path.join(paths.www, 'laravel', 'public'));
  fs.writeFileSync(path.join(paths.www, 'laravel', 'public', 'index.php'), '<?php');
  fs.writeFileSync(path.join(paths.www, 'laravel', 'artisan'), '');
  fs.writeFileSync(path.join(paths.www, 'wordpress', 'wp-config.php'), '');
  sites.save(paths.sites, { removed: { php: 'php83' }, wordpress: { https: true } });
  const result = sites.set(paths.sites, paths.www, defaults, runtimes, { name: 'plain', php: 'php83', docroot: '.' });
  assert.deepEqual(result.map(site => site.type), ['laravel', 'php', 'wordpress']);
  assert.equal(result.find(site => site.name === 'laravel').docroot, path.join(paths.www, 'laravel', 'public'));
  assert.equal(result.find(site => site.name === 'plain').php, 'php83');
  assert.deepEqual(JSON.parse(fs.readFileSync(paths.sites)), { removed: { php: 'php83' }, wordpress: { https: true }, plain: { php: 'php83', docroot: '.' } });
  sites.set(paths.sites, paths.www, defaults, runtimes, { name: 'plain', php: '', docroot: '' });
  assert.equal(sites.load(paths.sites, paths.www, 'local', 'php84').find(site => site.name === 'plain').host, 'plain.local');
  assert.equal(sites.load(paths.sites, paths.www, 'test', 'php84').find(site => site.name === 'plain').php, 'php84');
});

test('sites normalize underscore/uppercase folders and support custom nested paths', t => {
  const paths = fixture(t);
  fs.mkdirSync(path.join(paths.www, 'nasani_85v2'));
  const nested = path.join(paths.www, '26t12', 'Dự án 1');
  fs.mkdirSync(path.join(nested, 'public'), { recursive: true });
  fs.writeFileSync(path.join(nested, 'public', 'index.php'), '<?php');
  fs.writeFileSync(path.join(nested, 'artisan'), '');

  const scanned = sites.scanSites(paths.www);
  assert.ok(scanned.some(site => site.name === 'nasani-85v2' && site.directory === path.join(paths.www, 'nasani_85v2')));

  const added = sites.set(paths.sites, paths.www, defaults, runtimes, { name: 'du-an-1', path: nested, php: 'php83' });
  const custom = added.find(site => site.name === 'du-an-1');
  assert.ok(custom);
  assert.equal(custom.type, 'laravel');
  assert.equal(custom.docroot, path.join(nested, 'public'));
  assert.equal(custom.pathOverride, '26t12/Dự án 1');

  const afterRemove = sites.remove(paths.sites, paths.www, defaults, 'du-an-1');
  assert.equal(afterRemove.some(site => site.name === 'du-an-1'), false);
});

test('site input rejects traversal, injected configuration, unknown runtime and symlink escapes', t => {
  const paths = fixture(t);
  const directory = path.join(paths.www, 'demo');
  fs.mkdirSync(directory);
  sites.save(paths.sites, { demo: { php: 'php83' } });
  const before = fs.readFileSync(paths.sites, 'utf8');
  for (const value of [{ name: '../demo' }, { name: 'demo', php: '../php' }, { name: 'demo', host: 'evil' }, { name: 'demo', docroot: '..' }, { name: 'demo', docroot: paths.root }, { name: 'demo', docroot: '\nInclude bad' }, { name: 'demo', docroot: null }]) {
    assert.throws(() => sites.set(paths.sites, paths.www, defaults, runtimes, value));
    assert.equal(fs.readFileSync(paths.sites, 'utf8'), before);
  }
  fs.symlinkSync(paths.data, path.join(directory, 'outside'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => sites.resolveDocroot(directory, 'outside'), /Document root/);
  fs.symlinkSync(paths.data, path.join(paths.www, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(sites.scanSites(paths.www).some(site => site.name === 'escape'), false);
});

test('vhosts include localhost first and retain per-site PHP', t => {
  const paths = fixture(t);
  fs.mkdirSync(path.join(paths.www, 'demo'));
  sites.set(paths.sites, paths.www, defaults, runtimes, { name: 'demo', php: 'php83', docroot: '.' });
  const first = vhosts.writeVhosts(paths, defaults, runtimes);
  assert.ok(first.content.indexOf('ServerName localhost') < first.content.indexOf('ServerName demo.test'));
  assert.match(first.content, /Options Indexes FollowSymLinks ExecCGI/);
  assert.match(first.content, /php83\/php-cgi\.exe/);
  assert.equal(vhosts.writeVhosts(paths, defaults, runtimes).content, first.content);
  assert.throws(() => vhosts.renderVhost({ name: 'bad', host: 'bad.test\nInclude bad', docroot: paths.www }, defaults, paths.bin));
  assert.throws(() => vhosts.renderVhost({ name: 'bad', host: 'bad.test', docroot: paths.www + '"\nInclude bad' }, defaults, paths.bin));
});

test('hosts updates preserve external content and detect aliases, missing names and conflicts', () => {
  const data = [{ host: 'demo.test' }, { host: 'second.test' }, { host: 'missing.test' }];
  const original = '# Tiếng Việt\r\n127.0.0.1 localhost\r\n\r\n# >>> MyStack\r\n127.0.0.1 old.test\r\n# <<< MyStack\r\n\r\n10.0.0.1 second.test\r\n';
  const updated = vhosts.updateHosts(original, data.slice(0, 2));
  assert.equal(updated, original.replace('127.0.0.1 old.test', '127.0.0.1 demo.test\r\n127.0.0.1 second.test'));
  assert.equal(vhosts.updateHosts(updated, data.slice(0, 2)), updated);
  assert.deepEqual(vhosts.hostsStatus(updated, data).map(item => item.status), ['ready', 'conflict', 'missing']);
  assert.equal(vhosts.hostsStatus('::1 DEMO.TEST alias.test # local', [{ host: 'demo.test' }])[0].status, 'ready');
  assert.throws(() => vhosts.updateHosts('# >>> MyStack\n127.0.0.1 old.test', data), /không đầy đủ/);
  assert.throws(() => vhosts.hostsBlock([{ host: 'x\nmalicious' }]), /không hợp lệ/);
});

test('Windows hosts writer matches safe updates on temporary files and leaves malformed files intact', { skip: process.platform !== 'win32' }, async t => {
  const paths = fixture(t);
  const file = path.join(paths.tmp, "hosts ' tiếng Việt");
  const payload = path.join(paths.tmp, "payload ' tiếng Việt");
  const data = [{ host: 'demo.test' }];
  fs.writeFileSync(payload, vhosts.hostsBlock(data));
  const encoded = Buffer.from(hostsCommand(file, payload), 'utf16le').toString('base64');
  const execute = () => promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { windowsHide: true });
  for (const original of ['# ghi chú\n127.0.0.1 localhost', '# ghi chú\r\n# >>> MyStack\r\n127.0.0.1 old.test\r\n# <<< MyStack\r\n127.0.0.1 external.test\r\n', '\ufeff# UTF8 BOM\r\n']) {
    fs.writeFileSync(file, original);
    await execute();
    assert.equal(fs.readFileSync(file, 'utf8'), vhosts.updateHosts(original, data));
    await execute();
    assert.equal(fs.readFileSync(file, 'utf8'), vhosts.updateHosts(original, data));
  }
  const malformed = '# >>> MyStack\nkeep me';
  fs.writeFileSync(file, malformed);
  await assert.rejects(execute());
  assert.equal(fs.readFileSync(file, 'utf8'), malformed);
});
