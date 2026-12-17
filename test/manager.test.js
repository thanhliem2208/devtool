const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createPaths } = require('../core/paths');
const { ServiceManager } = require('../core/manager');

test('manager starts and stops a node service cleanly', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-'));
  const paths = createPaths(root).ensureData();
  const service = {
    id: 'fake',
    exe: process.execPath,
    args: ['-e', "require('node:http').createServer((req,res)=>res.end('ok')).listen(0,'127.0.0.1')"],
    order: 1
  };
  const manager = new ServiceManager({ paths, services: [service] });
  assert.equal(await manager.start('fake'), 'running');
  assert.equal(await manager.stop('fake'), 'stopped');
});
