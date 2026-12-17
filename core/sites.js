const fs = require('node:fs');
const path = require('node:path');

function validName(name) {
  return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(name);
}

function scanSites(www, tld = 'test') {
  if (!fs.existsSync(www)) return [];
  return fs.readdirSync(www, { withFileTypes: true }).filter(entry => entry.isDirectory() && validName(entry.name)).map(entry => {
    const directory = path.join(www, entry.name);
    const docroot = fs.existsSync(path.join(directory, 'public', 'index.php')) ? path.join(directory, 'public') : directory;
    return { name: entry.name, host: `${entry.name}.${tld}`, directory, docroot, type: fs.existsSync(path.join(directory, 'artisan')) ? 'laravel' : fs.existsSync(path.join(directory, 'wp-config.php')) ? 'wordpress' : 'php' };
  });
}

function load(file, www, tld) {
  const configured = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const scanned = scanSites(www, tld);
  return scanned.map(site => ({ ...site, ...(configured[site.name] ?? {}) }));
}

function save(file, sites) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(sites, null, 2)}\n`);
  return sites;
}

module.exports = { validName, scanSites, load, save };
