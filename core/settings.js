const fs = require('node:fs');
const path = require('node:path');

const defaults = {
  apachePort: 80,
  apacheSslPort: 443,
  httpsAllSites: false,
  mysqlPort: 3306,
  databaseServer: 'mariadb',
  mysqlVersion: 'mysql84',
  tld: 'test',
  phpRuntime: 'php84',
  autostart: ['mariadb', 'apache'],
  closeToTray: true,
  startMinimized: false,
  launchAtLogin: false
};

function validate(settings) {
  if (settings === null || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('Settings must be an object');
  if (Object.keys(settings).some(key => !Object.hasOwn(defaults, key))) throw new Error('Unknown setting');
  for (const key of ['apachePort', 'apacheSslPort', 'mysqlPort']) {
    if (!Number.isInteger(settings[key]) || settings[key] < 1 || settings[key] > 65535) throw new Error(`${key} must be an integer between 1 and 65535`);
  }
  if (new Set([settings.apachePort, settings.apacheSslPort, settings.mysqlPort]).size !== 3) throw new Error('Mỗi dịch vụ phải dùng cổng khác nhau');
  if (typeof settings.tld !== 'string' || settings.tld.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(settings.tld)) throw new Error('tld must be a valid domain label with lowercase letters, numbers, and hyphens');
  if (!Array.isArray(settings.autostart) || settings.autostart.some(value => typeof value !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(value)) || new Set(settings.autostart).size !== settings.autostart.length) throw new Error('autostart must be an array of unique service ids');
  if (typeof settings.phpRuntime !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(settings.phpRuntime)) throw new Error('Invalid PHP runtime');
  if (!['mariadb', 'mysql'].includes(settings.databaseServer)) throw new Error('Kiểu máy chủ phải là MariaDB hoặc MySQL');
  if (typeof settings.mysqlVersion !== 'string' || settings.mysqlVersion.includes('..') || !/^[a-zA-Z0-9._-]+$/.test(settings.mysqlVersion)) throw new Error('Phiên bản MySQL không hợp lệ');
  if (typeof settings.httpsAllSites !== 'boolean') throw new Error('httpsAllSites must be a boolean');
  for (const key of ['closeToTray', 'startMinimized', 'launchAtLogin']) if (typeof settings[key] !== 'boolean') throw new Error(`${key} must be a boolean`);
  return settings;
}

function load(file) {
  if (!fs.existsSync(file)) return { ...defaults };
  const value = JSON.parse(fs.readFileSync(file, 'utf8'));
  return validate({ ...defaults, ...value });
}

function save(file, value) {
  const result = validate({ ...defaults, ...value });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
  return result;
}

module.exports = { defaults, validate, load, save };
