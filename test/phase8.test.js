const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createPaths } = require('../core/paths');
const { defaults } = require('../core/settings');
const profile = require('../core/profile');
const { parsePhp, requiredExtensions, runHealth } = require('../core/health');
const { ownedProcesses, cleanupOrphans, rememberProcesses, parseNetstat } = require('../core/ports');
const registry = require('../core/registry');

function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'MyStack giai đoạn 8 '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return createPaths(root).ensureData();
}

test('profile preview detects missing binaries, preserves sites and requires each custom approval', t => {
  const paths = workspace(t);
  const file = path.join(paths.tmp, 'profile.json');
  const queue = { id: 'queue', exe: 'bin/php83/php.exe', args: ['artisan', 'queue:work'], stop: { exe: 'cmd.exe', args: ['/c', 'echo stop'] } };
  profile.exportProfile(file, { settings: { ...defaults, phpRuntime: 'php83' }, sites: { demo: { php: 'php83', docroot: 'public', https: true } }, services: ['apache', 'php83', queue] });
  const imported = profile.importProfile(file);
  const preview = profile.previewProfile(imported, new Set(['apache']));
  assert.deepEqual(preview.needsInstall, ['php83', 'queue']);
  assert.deepEqual(preview.services.find(item => item.id === 'queue').manifest, queue);
  fs.writeFileSync(paths.sites, JSON.stringify({ existing: { php: 'php84' } }));
  const next = profile.applyProfile(paths, defaults, imported, []);
  assert.deepEqual(next.autostart, []);
  assert.ok(fs.existsSync(path.join(paths.www, 'demo', 'public')));
  assert.equal(fs.existsSync(path.join(paths.servicesCustom, 'queue.json')), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(paths.sites)), { existing: { php: 'php84' }, demo: { php: 'php83', docroot: 'public', https: true } });
  profile.applyProfile(paths, defaults, imported, ['queue']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(paths.servicesCustom, 'queue.json'))), queue);
  assert.equal(registry.load(paths).services[0].id, 'queue');
  for (const docroot of ['../escape', '/absolute', 'C:/outside', 'public/../../x']) assert.throws(() => profile.validateProfile({ ...imported, sites: { demo: { docroot } } }));
  assert.throws(() => profile.validateProfile({ ...imported, services: [{ id: '../escape', command: 'whoami' }] }));
  assert.throws(() => profile.validateProfile({ ...imported, settings: { ...defaults, autostart: ['bad/id'] } }));
});

test('profile rejects symlink escapes and rolls back files if a write fails', t => {
  const paths = workspace(t);
  const file = path.join(paths.tmp, 'outside'); fs.mkdirSync(file);
  fs.symlinkSync(file, path.join(paths.www, 'demo'), 'junction');
  assert.throws(() => profile.applyProfile(paths, defaults, { settings: {}, services: [], sites: { demo: { docroot: 'public' } } }, []));
  assert.equal(fs.existsSync(path.join(file, 'public')), false);
  fs.writeFileSync(paths.settings, JSON.stringify(defaults));
  fs.writeFileSync(paths.servicesCustom, 'blocked');
  assert.throws(() => profile.applyProfile(paths, defaults, { settings: { tld: 'local' }, sites: { fresh: {} }, services: [{ id: 'custom', exe: 'bin/custom.exe' }] }, ['custom']));
  assert.deepEqual(JSON.parse(fs.readFileSync(paths.settings)), defaults);
  assert.equal(fs.existsSync(path.join(paths.www, 'fresh')), false);
});

test('health detects PHP version drift, missing extensions, occupied ports and missing runtimes', async t => {
  assert.equal(parsePhp(JSON.stringify({ version: '8.4.2', extensions: requiredExtensions }), 'php84').ok, true);
  assert.equal(parsePhp(JSON.stringify({ version: '8.3.9', extensions: [] }), 'php84').mismatch, true);
  const paths = workspace(t);
  fs.mkdirSync(path.join(paths.bin, 'php', 'php84'), { recursive: true }); fs.writeFileSync(path.join(paths.bin, 'php', 'php84', 'php-cgi.exe'), 'fixture');
  fs.writeFileSync(path.join(paths.tmp, 'hosts'), 'localhost');
  fs.mkdirSync(path.join(paths.www, 'demo')); fs.writeFileSync(paths.sites, JSON.stringify({ demo: { php: 'php83' } }));
  const result = await runHealth({ paths, settings: defaults, hostsPath: path.join(paths.tmp, 'hosts'), services: [{ id: 'php84', kind: 'php', type: 'runtime', exe: 'bin/php/php84/php-cgi.exe' }, { id: 'apache', port: '{{apachePort}}', exe: 'missing.exe' }] }, {
    run: async executable => ({ stdout: executable === 'reg.exe' ? 'Installed REG_DWORD 0x1' : JSON.stringify({ version: '8.3.1', extensions: ['openssl'] }) }),
    checkPort: async () => false, listeners: async () => [{ port: defaults.apachePort, pid: 123 }]
  });
  assert.equal(result.results.find(item => item.id === 'php84').mismatch, true);
  assert.match(result.results.find(item => item.id === `apache:${defaults.apachePort}`).detail, /PID 123/);
  assert.equal(result.results.find(item => item.id === 'php83').ok, false);
});

test('orphan cleanup checks creation time and executable inside bin, and retains tracked descendants', async t => {
  const paths = workspace(t);
  const exe = path.join(paths.bin, 'server.exe'); fs.writeFileSync(exe, 'fixture');
  const outside = path.join(paths.tmp, 'outside.exe'); fs.writeFileSync(outside, 'fixture');
  const processes = [
    { ProcessId: 101, ParentProcessId: 1, ExecutablePath: exe, CreationDate: 'one' },
    { ProcessId: 102, ParentProcessId: 101, ExecutablePath: exe, CreationDate: 'two' },
    { ProcessId: 103, ParentProcessId: 1, ExecutablePath: outside, CreationDate: 'three' }
  ];
  const records = [{ pid: 101, exe, created: 'old' }, { pid: 102, exe, created: 'two' }, { pid: 103, exe: outside, created: 'three' }];
  assert.deepEqual(ownedProcesses(records, processes, paths.bin).map(item => item.pid), [102]);
  await rememberProcesses(paths.processes, paths.bin, new Map([['server', { pid: 101 }]]), async () => processes);
  assert.deepEqual(JSON.parse(fs.readFileSync(paths.processes)).map(item => item.pid), [101, 102]);
  await rememberProcesses(paths.processes, paths.bin, new Map(), async () => processes);
  const killed = [];
  await cleanupOrphans(paths.processes, paths.bin, async () => processes, async pid => killed.push(pid));
  assert.deepEqual(killed, [101, 102]);
  assert.equal(fs.existsSync(paths.processes), false);
  assert.deepEqual(parseNetstat(' TCP [::]:8080 [::]:0 LISTENING 42'), [{ port: 8080, pid: 42 }]);
});

test('service examples can be reloaded without restarting the app', t => {
  const paths = workspace(t);
  fs.mkdirSync(paths.servicesCustom);
  assert.equal(registry.load(paths).services.length, 0);
  for (const name of ['redis', 'queue']) fs.copyFileSync(path.join(__dirname, '..', 'examples', 'services.d', name + '.json'), path.join(paths.servicesCustom, name + '.json'));
  assert.deepEqual(registry.load(paths).services.map(item => item.id), ['redis', 'queue']);
  fs.writeFileSync(path.join(paths.servicesCustom, 'bad.json'), '{bad');
  assert.equal(registry.load(paths).errors.length, 1);
});
