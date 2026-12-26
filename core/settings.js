const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const VIP_OFFLINE_SECRET = 'aura-mystack-vip-2026-9f4c8e2a1b7d';
const VIP_ONLINE_VERIFY_URL = 'https://auracode.io.vn/api/verify.php';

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
  launchAtLogin: false,
  vipKey: '',
  vipVerifyUrl: '',
  theme: 'dark',
  compactMode: false,
  sidebarCollapsed: false,
  pinnedNav: [],
  defaultEditor: 'vscode',
  customEditorPath: '',
  autoRestartServices: false,
  nodeVersion: 'node22',
  backupRetention: 10,
  lastView: 'dashboard'
};

const VALID_THEMES = ['dark', 'light', 'system'];
const VALID_EDITORS = ['vscode', 'cursor', 'windsurf', 'phpstorm', 'antigravity', 'custom'];
const VALID_VIEWS = [
  'dashboard',
  'services',
  'sites',
  'databases',
  'terminal',
  'git',
  'deploy',
  'backup',
  'nasani',
  'multilang',
  'tools',
  'logs',
  'settings'
];

function hashVipKey(key) {
  return crypto.createHash('sha256').update(String(key || '').trim()).digest('hex');
}

function generateOfflineVipKey(id = 'INTERNAL') {
  const cleanId = String(id || 'INTERNAL').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cleanId.length < 2 || cleanId.length > 16) {
    throw new Error('ID key nội bộ phải từ 2 đến 16 ký tự chữ/số (A-Z, 0-9).');
  }
  const sig = crypto.createHmac('sha256', VIP_OFFLINE_SECRET).update(cleanId).digest('hex').slice(0, 12).toUpperCase();
  return `MYSTACK-${cleanId}-${sig}`;
}

function isValidOfflineVipKey(key) {
  if (typeof key !== 'string') return false;
  const trimmed = key.trim().toUpperCase();
  const match = trimmed.match(/^MYSTACK-([A-Z0-9]{2,16})-([A-F0-9]{12})$/);
  if (!match) return false;
  const expected = crypto.createHmac('sha256', VIP_OFFLINE_SECRET).update(match[1]).digest('hex').slice(0, 12).toUpperCase();
  const a = Buffer.from(match[2], 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function isValidVipKey(key) {
  return isValidOfflineVipKey(key);
}

function loadVipCache(file) {
  if (!file || !fs.existsSync(file)) return null;
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

function saveVipCache(file, cache) {
  if (!file) return null;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(cache, null, 2)}\n`, 'utf8');
  return cache;
}

function isOnlineCacheValid(vipKey, cache) {
  if (!vipKey || !cache || cache.valid !== true) return false;
  if (cache.keyHash !== hashVipKey(vipKey)) return false;
  if (cache.expiresAt) {
    const exp = Date.parse(cache.expiresAt);
    if (!Number.isNaN(exp) && exp <= Date.now()) return false;
  }
  return true;
}

async function verifyOnlineVipKey(key, verifyUrl, cacheFile = '') {
  const trimmedKey = String(key || '').trim();
  const cleanUrl = String(verifyUrl || '').trim();
  if (!trimmedKey) throw new Error('Vui lòng nhập Key VIP.');
  if (!/^https?:\/\//i.test(cleanUrl)) {
    throw new Error('URL xác thực Key VIP online phải bắt đầu bằng http:// hoặc https://');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(cleanUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: trimmedKey, app: 'mystack', platform: process.platform }),
      signal: controller.signal
    });
    const raw = await res.text();
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch {}
    const valid = Boolean(res.ok && parsed && (parsed.valid === true || parsed.ok === true));
    if (!valid) {
      throw new Error(parsed?.error || parsed?.message || `Key VIP không hợp lệ (HTTP ${res.status}).`);
    }
    const cache = {
      valid: true,
      mode: 'online',
      keyHash: hashVipKey(trimmedKey),
      plan: parsed.plan || 'vip',
      expiresAt: parsed.expiresAt || null,
      checkedAt: new Date().toISOString()
    };
    if (cacheFile) saveVipCache(cacheFile, cache);
    return cache;
  } finally {
    clearTimeout(timer);
  }
}

function getVipStatus(settings, vipCache = null) {
  const key = String(settings?.vipKey || '').trim();
  if (!key) return { active: false, mode: 'none' };
  if (isValidOfflineVipKey(key)) return { active: true, mode: 'offline' };
  if (isOnlineCacheValid(key, vipCache)) return { active: true, mode: 'online', expiresAt: vipCache.expiresAt || null };
  return { active: false, mode: 'invalid' };
}

function hasVipAccess(settings, vipCache = null) {
  return getVipStatus(settings, vipCache).active;
}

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
  for (const key of ['closeToTray', 'startMinimized', 'launchAtLogin', 'compactMode', 'sidebarCollapsed', 'autoRestartServices']) {
    if (typeof settings[key] !== 'boolean') throw new Error(`${key} must be a boolean`);
  }
  if (typeof settings.vipKey !== 'string' || settings.vipKey.length > 128) throw new Error('Key VIP không hợp lệ');
  if (typeof settings.vipVerifyUrl !== 'string' || settings.vipVerifyUrl.length > 512) throw new Error('URL xác thực Key VIP không hợp lệ');
  if (settings.vipVerifyUrl.trim() && !/^https?:\/\//i.test(settings.vipVerifyUrl.trim())) throw new Error('URL xác thực Key VIP phải bắt đầu bằng http:// hoặc https://');
  if (!VALID_THEMES.includes(settings.theme)) throw new Error('Giao diện không hợp lệ');
  if (!Array.isArray(settings.pinnedNav) || settings.pinnedNav.some(id => typeof id !== 'string' || !/^[a-z0-9-]+$/.test(id))) throw new Error('Danh sách ghim điều hướng không hợp lệ');
  if (!VALID_EDITORS.includes(settings.defaultEditor)) throw new Error('Editor mặc định không hợp lệ');
  if (typeof settings.customEditorPath !== 'string' || settings.customEditorPath.length > 512) throw new Error('Đường dẫn editor tùy chỉnh không hợp lệ');
  if (typeof settings.nodeVersion !== 'string' || settings.nodeVersion.includes('..') || !/^[a-zA-Z0-9._-]+$/.test(settings.nodeVersion)) throw new Error('Phiên bản Node.js không hợp lệ');
  if (!Number.isInteger(settings.backupRetention) || settings.backupRetention < 1 || settings.backupRetention > 100) throw new Error('Số bản backup giữ lại phải từ 1 đến 100');
  if (typeof settings.lastView !== 'string' || !VALID_VIEWS.includes(settings.lastView)) throw new Error('Tab cuối cùng không hợp lệ');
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
  fs.writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  return result;
}

module.exports = {
  VIP_OFFLINE_SECRET,
  VIP_ONLINE_VERIFY_URL,
  VALID_THEMES,
  VALID_EDITORS,
  VALID_VIEWS,
  defaults,
  validate,
  load,
  save,
  generateOfflineVipKey,
  isValidOfflineVipKey,
  isValidVipKey,
  loadVipCache,
  saveVipCache,
  verifyOnlineVipKey,
  getVipStatus,
  hasVipAccess
};
