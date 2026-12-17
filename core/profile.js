const fs = require('node:fs');
const path = require('node:path');
const { defaults, validate: validateSettings } = require('./settings');
const { validName, resolveDocroot } = require('./sites');
const { validateManifest } = require('./registry');

const format = 'mystack-profile';

function exportProfile(file, data) {
  const profile = { format, version: 1, exportedAt: new Date().toISOString(), settings: data.settings, sites: data.sites ?? {}, services: data.services ?? [] };
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(profile, null, 2)}\n`);
  return profile;
}

function importProfile(file) {
  if (fs.statSync(file).size > 1024 * 1024) throw new Error('Profile vượt quá giới hạn 1 MB.');
  const profile = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!profile || profile.format !== format || profile.version !== 1) throw new Error('Unsupported MyStack profile');
  if (!profile.settings || typeof profile.settings !== 'object' || Array.isArray(profile.settings) || !Array.isArray(profile.services)) throw new Error('Invalid MyStack profile');
  if (profile.sites !== undefined && (!profile.sites || typeof profile.sites !== 'object' || Array.isArray(profile.sites))) throw new Error('Invalid MyStack sites');
  if (profile.services.some(service => typeof service !== 'string' && (!service || typeof service !== 'object' || typeof service.id !== 'string'))) throw new Error('Invalid MyStack service');
  return validateProfile(profile);
}

function validateProfile(profile) {
  validateSettings({ ...defaults, ...profile.settings });
  for (const [name, value] of Object.entries(profile.sites || {})) {
    if (!validName(name) || ['__proto__', 'constructor', 'prototype'].includes(name) || !value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Tên/cấu hình site trong profile không hợp lệ.');
    if (Object.keys(value).some(key => !['php', 'https', 'docroot'].includes(key))) throw new Error('Trường site không hợp lệ.');
    if (value.php !== undefined && (typeof value.php !== 'string' || !/^[a-zA-Z0-9_-]*$/.test(value.php))) throw new Error('PHP site không hợp lệ.');
    if (value.https !== undefined && typeof value.https !== 'boolean') throw new Error('HTTPS site không hợp lệ.');
    if (value.docroot !== undefined && (typeof value.docroot !== 'string' || /[\\\x00-\x1f:"<>|?*]/.test(value.docroot) || value.docroot.split('/').some(part => part === '..' || part === '') && value.docroot !== '')) throw new Error('Document root profile phải là thư mục con tương đối.');
  }
  const ids = new Set();
  for (const item of profile.services) {
    const service = typeof item === 'string' ? { id: item } : item;
    validateManifest(service);
    if (ids.has(service.id)) throw new Error('Profile có id dịch vụ trùng.');
    ids.add(service.id);
  }
  return profile;
}

function previewProfile(profile, registered = new Set()) {
  const services = profile.services.map(service => typeof service === 'string' ? { id: service } : service);
  return {
    settings: profile.settings,
    sites: profile.sites ?? {},
    services: services.map((service, index) => ({ id: service.id, installed: registered.has(service.id), manifest: service, requiresApproval: typeof profile.services[index] === 'object' })),
    needsInstall: services.filter(service => !registered.has(service.id)).map(service => service.id)
  };
}

function approvedServices(profile, approved = []) {
  const allowed = new Set(approved);
  return profile.services.filter(service => {
    const item = typeof service === 'string' ? { id: service } : service;
    return typeof service === 'string' || allowed.has(item.id);
  });
}

function applyProfile(paths, currentSettings, profile, approved) {
  validateProfile(profile);
  const selected = approvedServices(profile, approved);
  const next = validateSettings({ ...currentSettings, ...profile.settings, autostart: [] });
  const writes = new Map([[paths.settings, next]]);
  const existing = fs.existsSync(paths.sites) ? JSON.parse(fs.readFileSync(paths.sites, 'utf8')) : {};
  writes.set(paths.sites, { ...existing, ...profile.sites });
  for (const service of selected) if (typeof service !== 'string') writes.set(path.join(paths.servicesCustom, service.id + '.json'), service);
  for (const [name, value] of Object.entries(profile.sites || {})) {
    const directory = path.join(paths.www, name);
    if (fs.existsSync(directory)) resolveDocroot(paths.www, name);
    if (value.docroot && fs.existsSync(path.join(directory, value.docroot))) resolveDocroot(directory, value.docroot);
    if (value.docroot) {
      let target = path.join(directory, value.docroot);
      while (!fs.existsSync(target)) target = path.dirname(target);
      resolveDocroot(paths.www, path.relative(paths.www, target));
    }
  }
  const previous = new Map([...writes.keys()].map(file => [file, fs.existsSync(file) ? fs.readFileSync(file) : null]));
  const created = [];
  try {
    for (const [name, value] of Object.entries(profile.sites || {})) {
      const target = path.join(paths.www, name, value.docroot || '');
      const missing = [];
      let directory = target;
      while (!fs.existsSync(directory)) { missing.unshift(directory); directory = path.dirname(directory); }
      for (const directory of missing) { fs.mkdirSync(directory); created.push(directory); }
    }
    for (const [file, value] of writes) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file + '.tmp', JSON.stringify(value, null, 2) + '\n');
      fs.renameSync(file + '.tmp', file);
    }
  } catch (error) {
    for (const [file, value] of previous) { if (value === null) fs.rmSync(file, { force: true }); else fs.writeFileSync(file, value); }
    for (const directory of created.reverse()) fs.rmdirSync(directory);
    throw error;
  } finally { for (const file of writes.keys()) fs.rmSync(file + '.tmp', { force: true }); }
  return next;
}

module.exports = { format, exportProfile, importProfile, previewProfile, approvedServices, validateProfile, applyProfile };
