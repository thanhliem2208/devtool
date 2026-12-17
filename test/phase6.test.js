const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { backupFilename, validateName, validateSqlFile, connectionOptions } = require('../core/database');
const { createPaths } = require('../core/paths');
const settings = require('../core/settings');
const { render } = require('../core/template');
const { ServiceManager } = require('../core/manager');

test('phase 6 validates database and SQL input safely', () => {
  assert.equal(validateName('demo_db-1'), 'demo_db-1');
  assert.throws(() => validateName('demo;drop'), /database/iu);
  assert.throws(() => validateSqlFile('backup.txt'), /SQL/iu);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-phase6-'));
  const file = path.join(root, 'backup.sql');
  fs.writeFileSync(file, 'CREATE DATABASE demo;');
  assert.equal(validateSqlFile(file), file);
  assert.match(backupFilename('demo_db', new Date('2026-12-17T10:20:30.000Z')), /^demo_db-20261217-102030Z\.sql$/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('MySQL selection persists while existing settings retain MariaDB', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-mysql-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const paths = createPaths(root).ensureData();
  fs.writeFileSync(paths.settings, JSON.stringify({ mysqlPort: 3310 }));
  assert.equal(settings.load(paths.settings).databaseServer, 'mariadb');
  settings.save(paths.settings, { databaseServer: 'mysql', mysqlPort: 3311 });
  const saved = settings.load(paths.settings);
  assert.equal(saved.databaseServer, 'mysql');
  const options = connectionOptions(paths, saved);
  assert.equal(options.port, 3311);
  assert.equal(options.mariadb[0], path.join(paths.bin, 'mysql', 'mysql84', 'bin', 'mysql.exe'));
  assert.equal(options.dump[0], path.join(paths.bin, 'mysql', 'mysql84', 'bin', 'mysqldump.exe'));
  assert.throws(() => connectionOptions(paths, { databaseServer: '../mysql' }));
  assert.throws(() => settings.save(paths.settings, { databaseServer: 'postgres' }));
});

test('MySQL config isolates data and disables the extra X Protocol listener', () => {
  const source = path.join(__dirname, '..');
  const service = JSON.parse(fs.readFileSync(path.join(source, 'services', 'mysql.json'), 'utf8'));
  const config = render(fs.readFileSync(path.join(source, 'templates', 'mysql.ini.tpl'), 'utf8'), { root: 'C:/My Stack', data: 'C:/My Stack/data', runtime: 'C:/My Stack/runtime', logs: 'C:/My Stack/logs', mysqlPort: 3311 });
  assert.match(config, /datadir="C:\/My Stack\/data\/mysql\/data"/);
  assert.match(config, /port=3311/);
  assert.match(config, /mysqlx=0/);
  assert.doesNotMatch(config, /mariadb|{{/);
  assert.ok(service.init.args.includes('--initialize-insecure'));
  assert.match(service.init.args[0], /^--defaults-file=/);
  assert.equal(service.stop.args[0], '--no-defaults');
});

test('MySQL startup preserves unmarked data and blocks a second database server', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-mysql-safe-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const paths = createPaths(root).ensureData();
  const directory = path.join(paths.data, 'mysql', 'data');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'existing'), 'preserved');
  const service = { id: 'mysql', exe: process.execPath, init: {} };
  const manager = new ServiceManager({ paths, services: [service] });
  await assert.rejects(manager.start('mysql'), /thiếu .initialized/);
  assert.equal(fs.readFileSync(path.join(directory, 'existing'), 'utf8'), 'preserved');
  assert.equal(fs.existsSync(path.join(paths.data, 'mysql', '.initialized')), false);
  manager.children.set('mariadb', {});
  await assert.rejects(manager.start('mysql'), /Dừng máy chủ/);
  assert.equal(manager.children.has('mysql'), false);
});
