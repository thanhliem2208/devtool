const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { installZip, downloadArchive } = require('../core/installer');
const { createPaths } = require('../core/paths');
const { ServiceManager } = require('../core/manager');
const settings = require('../core/settings');
const { validateServiceId, validateUrl, validateLogRequest } = require('../core/electron');

const services = new Map([['apache', { id: 'apache' }]]);

test('electron IPC validators reject untrusted values', () => {
  assert.equal(validateServiceId('apache', services), 'apache');
  assert.throws(() => validateServiceId('../apache', services), /Unknown service/);
  assert.equal(validateUrl('https://example.test/file.zip'), 'https://example.test/file.zip');
  assert.throws(() => validateUrl('file:///secret'), /Only http/);
  assert.deepEqual(validateLogRequest({ id: 'apache', count: 20 }, services), { id: 'apache', count: 20 });
  assert.throws(() => validateLogRequest({ id: 'apache', count: 501 }, services), /between/);
});

test('settings reject unknown fields, boolean strings and conflicting ports', () => {
  assert.throws(() => settings.validate({ ...settings.defaults, closeToTray: 'false' }), /boolean/);
  assert.throws(() => settings.validate({ ...settings.defaults, unexpected: true }), /Unknown/);
  assert.throws(() => settings.validate({ ...settings.defaults, mysqlPort: settings.defaults.apachePort }), /cổng/);
});

test('manager rejects busy ports and missing binaries without leaving children', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-errors-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const paths = createPaths(root).ensureData();
  const manager = new ServiceManager({ paths, services: [
    { id: 'occupied', exe: process.execPath, port: server.address().port },
    { id: 'missing', exe: path.join(root, 'missing.exe') }
  ] });
  await assert.rejects(manager.start('occupied'), /Cổng/);
  await assert.rejects(manager.start('missing'), /ENOENT/);
  assert.equal(manager.state('occupied'), 'error');
  assert.equal(manager.state('missing'), 'error');
  assert.equal(manager.children.size, 0);
});

test('ZIP installation validates binary, preserves existing files and clears staging', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack ZIP '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'source'));
  fs.writeFileSync(path.join(root, 'source', 'php-cgi.exe'), 'fixture');
  const archive = path.join(root, 'php.zip');
  const command = process.platform === 'win32' ? 'powershell.exe' : 'zip';
  const quote = value => "'" + value.replaceAll("'", "''") + "'";
  const args = process.platform === 'win32'
    ? ['-NoProfile', '-NonInteractive', '-Command', 'Compress-Archive -Path ' + quote(path.join(root, 'source', '*')) + ' -DestinationPath ' + quote(archive)]
    : ['-j', archive, path.join(root, 'source', 'php-cgi.exe')];
  await promisify(execFile)(command, args, { windowsHide: true });
  const destination = path.join(root, 'bin', 'php');
  await assert.rejects(installZip(archive, destination, { check: ['httpd.exe'] }), /binary/);
  assert.equal(fs.existsSync(destination), false);
  await installZip(archive, destination, { check: ['php-cgi.exe'] });
  assert.equal(fs.readFileSync(path.join(destination, 'php-cgi.exe'), 'utf8'), 'fixture');
  await assert.rejects(installZip(archive, destination, { check: ['php-cgi.exe'] }), /dữ liệu/);
  fs.writeFileSync(path.join(root, 'invalid.zip'), 'broken');
  await assert.rejects(installZip(path.join(root, 'invalid.zip'), path.join(root, 'bad')), /ZIP/);
  assert.deepEqual(fs.readdirSync(path.join(root, 'bin')), ['php']);
  await assert.rejects(downloadArchive('file:///secret', path.join(root, 'download.zip')), /HTTPS/);
});
