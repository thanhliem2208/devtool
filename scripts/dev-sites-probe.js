const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const { createPaths } = require('../core/paths');
const { load } = require('../core/registry');
const { defaults } = require('../core/settings');
const { ServiceManager, resolveCommand, prepareTemplates } = require('../core/manager');
const sites = require('../core/sites');
const { writeVhosts } = require('../core/vhosts');

async function probe() {
  const source = createPaths(path.resolve(__dirname, '..'));
  const services = new Map(load(source).services.map(service => [service.id, service]));
  for (const id of ['apache', 'mod_fcgid', 'php83', 'php84']) {
    if (!fs.existsSync(resolveCommand(services.get(id), defaults, source.root).exe)) throw new Error('Thiếu binary ' + id + '. Cài trong Dịch vụ trước khi chạy probe.');
  }
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-sites-probe-'));
  const paths = createPaths(path.join(temporary, 'Thư mục thử nghiệm')).ensureData();
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const settings = { ...defaults, apachePort: server.address().port };
  await new Promise(resolve => server.close(resolve));
  const variables = { ...settings, root: paths.root, bin: paths.bin, data: paths.data, runtime: paths.runtime, logs: paths.logs, www: paths.www };
  const apache = { ...services.get('apache'), templates: [] };
  const manager = new ServiceManager({ paths, services: new Map([...services, ['apache', apache]]), variables: settings });
  const read = host => new Promise((resolve, reject) => {
    const request = http.get({ hostname: '127.0.0.1', port: settings.apachePort, path: '/', headers: { Host: host } }, response => {
      let body = '';
      response.setEncoding('utf8'); response.on('data', chunk => { body += chunk; });
      response.on('end', () => response.statusCode === 200 ? resolve(body.trim()) : reject(new Error(host + ': HTTP ' + response.statusCode + ' ' + body)));
    });
    request.setTimeout(10000, () => request.destroy(new Error('HTTP timeout')));
    request.on('error', reject);
  });
  try {
    for (const id of ['apache', 'mod_fcgid', 'php83', 'php84']) fs.symlinkSync(path.join(source.bin, id), path.join(paths.bin, id), 'junction');
    fs.mkdirSync(path.join(paths.templates), { recursive: true });
    fs.copyFileSync(path.join(source.templates, 'httpd.conf.tpl'), path.join(paths.templates, 'httpd.conf.tpl'));
    fs.writeFileSync(path.join(paths.www, 'index.php'), '<?php echo "localhost";');
    for (const [name, php] of [['site-a', 'php83'], ['site-b', 'php84']]) {
      const directory = path.join(paths.www, name);
      fs.mkdirSync(path.join(directory, 'public'), { recursive: true });
      fs.writeFileSync(path.join(directory, 'artisan'), '');
      fs.writeFileSync(path.join(directory, 'public', 'index.php'), '<?php echo PHP_VERSION;');
      sites.set(paths.sites, paths.www, settings, services, { name, php });
    }
    prepareTemplates([{ from: 'templates/httpd.conf.tpl', to: 'runtime/apache/httpd.conf' }], variables, paths.root);
    await manager.start('apache');
    assert.equal(await read('localhost'), 'localhost');
    const first = { a: await read('site-a.test'), b: await read('site-b.test') };
    assert.match(first.a, /^8\.3\./); assert.match(first.b, /^8\.4\./);
    sites.set(paths.sites, paths.www, settings, services, { name: 'site-a', php: 'php84' });
    const changed = writeVhosts(paths, settings, services);
    assert.notEqual(manager.apacheConfig, changed.content);
    await manager.restart('apache');
    assert.equal(manager.apacheConfig, changed.content);
    const afterRestart = await read('site-a.test');
    assert.match(afterRestart, /^8\.4\./);
    process.stdout.write(JSON.stringify({ port: settings.apachePort, localhost: 'ok', first, afterRestart, path: paths.root }, null, 2) + '\n');
  } catch (error) {
    const log = path.join(paths.logs, 'apache.log');
    if (fs.existsSync(log)) process.stderr.write(fs.readFileSync(log, 'utf8'));
    throw error;
  } finally {
    await manager.stopAll();
    for (const id of ['apache', 'mod_fcgid', 'php83', 'php84']) {
      const link = path.join(paths.bin, id);
      if (fs.existsSync(link)) fs.unlinkSync(link);
    }
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

probe().catch(error => { process.stderr.write(error.message + '\n'); process.exitCode = 1; });
