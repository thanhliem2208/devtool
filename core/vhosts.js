const fs = require('node:fs');

function normalizeSite(site) {
  if (!site.name || !site.host || !site.docroot) throw new Error('site requires name, host, and docroot');
  return site;
}

function renderVhost(site, settings, runtimeRoot) {
  const value = normalizeSite(site);
  const php = value.php ? `\n    FcgidInitialEnv PHPRC "${runtimeRoot}/${value.php}"\n    FcgidWrapper "${runtimeRoot}/${value.php}/php-cgi.exe" .php\n    AddHandler fcgid-script .php` : '';
  return `<VirtualHost 127.0.0.1:${settings.apachePort}>\n    ServerName ${value.host}\n    DocumentRoot "${value.docroot.replaceAll('\\', '/')}"\n    <Directory "${value.docroot.replaceAll('\\', '/')}">\n        AllowOverride All\n        Require all granted\n    </Directory>${php}\n</VirtualHost>`;
}

function renderVhosts(sites, settings, runtimeRoot) {
  return sites.map(site => renderVhost(site, settings, runtimeRoot)).join('\n\n');
}

function hostsBlock(sites, address = '127.0.0.1') {
  return [`# >>> MyStack`, ...sites.map(site => `${address} ${site.host}`), '# <<< MyStack'].join('\n');
}

function updateHosts(content, sites, address = '127.0.0.1') {
  const block = hostsBlock(sites, address);
  const pattern = /# >>> MyStack[\s\S]*?# <<< MyStack/g;
  return pattern.test(content) ? content.replace(pattern, block) : `${content.replace(/[\r\n]*$/, '')}\n${block}\n`;
}

module.exports = { renderVhost, renderVhosts, hostsBlock, updateHosts };
