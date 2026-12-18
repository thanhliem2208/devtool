const fs = require('node:fs');
const path = require('node:path');
const { validName, load, applyHttps } = require('./sites');
const { existingCertificates } = require('./ssl');

function validHost(host) {
  return typeof host === 'string' && host.length <= 253 && host.split('.').every(validName);
}

function configPath(value) {
  if (typeof value !== 'string' || /[\x00-\x1f"<>]/.test(value)) throw new Error('Đường dẫn cấu hình Apache không hợp lệ.');
  return value.replaceAll('\\', '/');
}

function normalizeSite(site) {
  if (!site.name || !site.host || !site.docroot) throw new Error('site requires name, host, and docroot');
  if (!validHost(site.host) || (site.php && !/^[a-zA-Z0-9_-]+$/.test(site.php))) throw new Error('Domain hoặc PHP runtime không hợp lệ.');
  return site;
}

function fcgidDirDirectives(phpPath) {
  if (!phpPath) return '';
  return `\n        <FilesMatch "\\.php$">\n            SetHandler fcgid-script\n        </FilesMatch>\n        FcgidWrapper "\\"${phpPath}/php-cgi.exe\\" -c \\"${phpPath}/php.ini\\"" .php`;
}

function renderVhost(site, settings, runtimeRoot, extraDirs = '') {
  const value = normalizeSite(site);
  if (!Number.isInteger(settings.apachePort) || settings.apachePort < 1 || settings.apachePort > 65535) throw new Error('Cổng Apache không hợp lệ.');
  const phpPath = value.phpDir || (value.php ? `${configPath(runtimeRoot)}/php/${value.php}` : '');
  const dirPhp = fcgidDirDirectives(phpPath);
  const vhostPhp = phpPath ? `\n    FcgidInitialEnv PHPRC "${phpPath}"\n    FcgidInitialEnv PHP_FCGI_MAX_REQUESTS 1000` : '';
  return `<VirtualHost 127.0.0.1:${settings.apachePort}>\n    ServerName ${value.host}\n    DocumentRoot "${configPath(value.docroot)}"\n    <Directory "${configPath(value.docroot)}">\n        Options Indexes FollowSymLinks ExecCGI\n        AllowOverride All\n        Require all granted${dirPhp}\n    </Directory>${extraDirs}${vhostPhp}\n</VirtualHost>`;
}

function renderSslVhost(site, settings, runtimeRoot, ssl) {
  const value = normalizeSite(site);
  if (!ssl?.cert || !ssl?.key || !Number.isInteger(settings.apacheSslPort) || settings.apacheSslPort < 1 || settings.apacheSslPort > 65535 || settings.apacheSslPort === settings.apachePort) throw new Error('Cấu hình SSL không hợp lệ.');
  return renderVhost(value, { ...settings, apachePort: settings.apacheSslPort }, runtimeRoot).replace('</VirtualHost>', `    SSLEngine on\n    SSLCertificateFile "${configPath(ssl.cert)}"\n    SSLCertificateKeyFile "${configPath(ssl.key)}"\n</VirtualHost>`);
}

function renderLocalhostOverrides(localhostSite, allSites, runtimeRoot) {
  const rootDir = configPath(path.resolve(localhostSite.docroot)).toLowerCase();
  return allSites
    .filter(item => item.name !== 'localhost' && item.php)
    .map(item => {
      const rawDir = item.directory || item.docroot;
      return {
        item,
        dir: configPath(rawDir),
        resolved: configPath(path.resolve(rawDir)).toLowerCase()
      };
    })
    .filter(entry => entry.resolved.startsWith(rootDir + '/'))
    .sort((a, b) => a.resolved.length - b.resolved.length)
    .map(({ item, dir }) => {
      const phpPath = item.phpDir || `${configPath(runtimeRoot)}/php/${item.php}`;
      return `\n    <Directory "${dir}">${fcgidDirDirectives(phpPath)}\n    </Directory>`;
    })
    .join('');
}

function renderVhosts(sites, settings, runtimeRoot, certificates = new Map()) {
  const enabled = sites.filter(site => site.https);
  for (const site of enabled) if (!certificates.has(site.name)) throw new Error('Chưa có chứng chỉ HTTPS cho ' + site.host + '. Lưu site hoặc khởi động Apache để tạo chứng chỉ.');
  const ssl = enabled.length ? `LoadModule socache_shmcb_module "${configPath(runtimeRoot)}/apache/apache24/modules/mod_socache_shmcb.so"\nLoadModule ssl_module "${configPath(runtimeRoot)}/apache/apache24/modules/mod_ssl.so"\nListen 127.0.0.1:${settings.apacheSslPort}\nSSLProtocol -all +TLSv1.2 +TLSv1.3\n` : '';
  return ssl + sites.flatMap(site => {
    const extraDirs = site.name === 'localhost' ? renderLocalhostOverrides(site, sites, runtimeRoot) : '';
    const http = renderVhost(site, settings, runtimeRoot, extraDirs);
    if (!site.https) return [http];
    const redirect = settings.httpsAllSites ? http.replace('</VirtualHost>', `    Redirect temp / https://${site.host}:${settings.apacheSslPort}/\n</VirtualHost>`) : http;
    return [redirect, renderSslVhost(site, settings, runtimeRoot, certificates.get(site.name))];
  }).join('\n\n');
}

function hostsBlock(sites, address = '127.0.0.1') {
  if (!['127.0.0.1', '::1'].includes(address) || sites.some(site => !validHost(site.host))) throw new Error('Hosts không hợp lệ.');
  return [`# >>> MyStack`, ...[...new Set(sites.map(site => site.host))].map(host => `${address} ${host}`), '# <<< MyStack'].join('\n');
}

function updateHosts(content, sites, address = '127.0.0.1') {
  const newline = content.includes('\r\n') ? '\r\n' : '\n';
  const block = hostsBlock(sites, address).replaceAll('\n', newline);
  const pattern = /^# >>> MyStack\r?\n[\s\S]*?^# <<< MyStack(?=\r?$)/gm;
  const remaining = content.replace(pattern, '');
  if (/^# (?:>>>|<<<) MyStack\r?$/m.test(remaining)) throw new Error('Block MyStack trong hosts không đầy đủ. Hãy sửa dấu phân cách trước khi đồng bộ.');
  let found = false;
  const updated = content.replace(pattern, () => { if (found) return ''; found = true; return block; });
  return found ? updated : content + (content && !content.endsWith('\n') ? newline : '') + block + newline;
}

function hostsStatus(content, sites) {
  const records = new Map();
  for (const line of content.split(/\r?\n/)) {
    const [address, ...names] = line.split('#')[0].trim().toLowerCase().split(/\s+/);
    for (const name of names) {
      if (!records.has(name)) records.set(name, new Set());
      records.get(name).add(address);
    }
  }
  return sites.map(site => ({ host: site.host, status: !records.has(site.host) ? 'missing' : [...records.get(site.host)].every(address => ['127.0.0.1', '::1'].includes(address)) ? 'ready' : 'conflict' }));
}

function writeVhosts(paths, settings, services, certificates) {
  if (services.get(settings.phpRuntime)?.kind !== 'php') throw new Error('PHP mặc định chưa được đăng ký.');
  const sites = applyHttps(load(paths.sites, paths.www, settings.tld, settings.phpRuntime), settings);
  const activeSites = sites.filter(site => site.enabled !== false).map(site => {
    const runtime = services.get(site.php);
    if (runtime?.kind !== 'php') throw new Error('PHP chưa được đăng ký cho site ' + site.name);
    const phpDir = runtime.installDir ? configPath(path.resolve(paths.root, runtime.installDir)) : `${configPath(paths.bin)}/php/${site.php}`;
    return { ...site, phpDir };
  });
  const defaultRuntime = services.get(settings.phpRuntime);
  const defaultPhpDir = defaultRuntime?.installDir ? configPath(path.resolve(paths.root, defaultRuntime.installDir)) : `${configPath(paths.bin)}/php/${settings.phpRuntime}`;
  const content = renderVhosts([{ name: 'localhost', host: 'localhost', docroot: paths.www, php: settings.phpRuntime, phpDir: defaultPhpDir }, ...activeSites], settings, paths.bin, certificates ?? existingCertificates(paths, activeSites)) + '\n';
  const file = path.join(paths.runtime, 'apache', 'vhosts.conf');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const previous = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (previous !== content) {
    const temporary = file + '.tmp';
    try { fs.writeFileSync(temporary, content); fs.renameSync(temporary, file); }
    finally { fs.rmSync(temporary, { force: true }); }
  }
  return { sites, content };
}

module.exports = { renderVhost, renderSslVhost, renderVhosts, hostsBlock, updateHosts, hostsStatus, writeVhosts, validHost, configPath };
