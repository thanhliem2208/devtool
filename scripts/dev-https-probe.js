const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const https = require('node:https');
const http = require('node:http');
const { createPaths } = require('../core/paths');
const { load } = require('../core/registry');
const { defaults } = require('../core/settings');
const { ServiceManager, resolveCommand } = require('../core/manager');
const sites = require('../core/sites');
const { certificatePaths } = require('../core/ssl');

async function freePort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function probe() {
  const source = createPaths(path.resolve(__dirname, '..'));
  const services = new Map(load(source).services.map(item => [item.id, item]));
  const ids = ['apache', 'mod_fcgid', 'php83'];
  for (const id of ids) if (!fs.existsSync(resolveCommand(services.get(id), defaults, source.root).exe)) throw new Error('Thiếu binary ' + id);
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-https-probe-'));
  const paths = createPaths(path.join(temporary, 'Thư mục HTTPS')).ensureData();
  const settings = { ...defaults, httpsAllSites: true, phpRuntime: 'php83', apachePort: await freePort(), apacheSslPort: await freePort() };
  while (settings.apacheSslPort === settings.apachePort) settings.apacheSslPort = await freePort();
  const manager = new ServiceManager({ paths, services, variables: settings });
  try {
    for (const id of ids) fs.symlinkSync(path.join(source.bin, id), path.join(paths.bin, id), 'junction');
    fs.mkdirSync(paths.templates, { recursive: true });
    for (const entry of fs.readdirSync(source.templates)) fs.cpSync(path.join(source.templates, entry), path.join(paths.templates, entry), { recursive: true });
    fs.mkdirSync(path.join(paths.templates, 'ssl'), { recursive: true });
    fs.copyFileSync(path.join(source.templates, 'ssl', 'openssl.cnf.tpl'), path.join(paths.templates, 'ssl', 'openssl.cnf.tpl'));
    const directory = path.join(paths.www, 'demo', 'public');
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, 'index.php'), '<?php echo PHP_VERSION;');
    const [site] = sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime);
    await manager.start('apache');
    const ca = fs.readFileSync(certificatePaths(paths, site).caCert);
    const version = await new Promise((resolve, reject) => {
      const request = https.get({ hostname: '127.0.0.1', port: settings.apacheSslPort, servername: site.host, headers: { Host: site.host }, ca, agent: false }, response => {
        let body = '';
        response.setEncoding('utf8'); response.on('data', data => { body += data; });
        response.on('end', () => response.statusCode === 200 ? resolve(body.trim()) : reject(new Error('HTTPS ' + response.statusCode + ': ' + body)));
      });
      request.setTimeout(10000, () => request.destroy(new Error('HTTPS timeout')));
      request.once('error', reject);
    });
    assert.match(version, /^8\.3\./);
    const redirect = await new Promise((resolve, reject) => {
      const request = http.get({ hostname: '127.0.0.1', port: settings.apachePort, path: '/hello?test=1', headers: { Host: site.host }, agent: false }, response => {
        response.resume();
        resolve({ status: response.statusCode, location: response.headers.location });
      });
      request.setTimeout(10000, () => request.destroy(new Error('HTTP timeout')));
      request.once('error', reject);
    });
    assert.equal(redirect.status, 302);
    assert.equal(redirect.location, `https://${site.host}:${settings.apacheSslPort}/hello?test=1`);
    const newDirectory = path.join(paths.www, 'new-site');
    fs.mkdirSync(newDirectory);
    fs.writeFileSync(path.join(newDirectory, 'index.php'), '<?php echo PHP_VERSION;');
    await manager.restart('apache');
    const newSite = sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime).find(site => site.name === 'new-site');
    assert.ok(fs.existsSync(certificatePaths(paths, newSite).cert));
    assert.match(manager.apacheConfig, /ServerName new-site.test/);
    assert.equal(fs.existsSync(paths.sites), false);
    settings.httpsAllSites = false;
    await manager.restart('apache');
    assert.doesNotMatch(manager.apacheConfig, /SSLEngine|LoadModule ssl_module/);
    process.stdout.write(JSON.stringify({ https: 'verified CA and SAN', global: true, redirect, newSite: 'automatic certificate after restart', php: version, sslPort: settings.apacheSslPort, disabled: true, path: paths.root }, null, 2) + '\n');
  } catch (error) {
    for (const file of ['apache.log', 'apache-error.log']) {
      const log = path.join(paths.logs, file);
      if (fs.existsSync(log)) process.stderr.write(fs.readFileSync(log, 'utf8'));
    }
    throw error;
  } finally {
    await manager.stopAll();
    for (const id of ids) {
      const link = path.join(paths.bin, id);
      if (fs.existsSync(link)) fs.unlinkSync(link);
    }
    assert.ok(path.resolve(paths.root).startsWith(path.resolve(temporary) + path.sep));
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

probe().catch(error => { process.stderr.write(error.message + '\n'); process.exitCode = 1; });
