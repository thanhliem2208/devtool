const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { backupFilename, validateName, validateSqlFile } = require('../core/database');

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
