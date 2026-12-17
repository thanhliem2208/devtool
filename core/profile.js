const fs = require('node:fs');
const path = require('node:path');

const format = 'mystack-profile';

function exportProfile(file, data) {
  const profile = { format, version: 1, exportedAt: new Date().toISOString(), settings: data.settings, sites: data.sites ?? {}, services: data.services ?? [] };
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(profile, null, 2)}\n`);
  return profile;
}

function importProfile(file) {
  const profile = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (profile.format !== format || profile.version !== 1) throw new Error('Unsupported MyStack profile');
  if (!profile.settings || typeof profile.settings !== 'object' || !Array.isArray(profile.services)) throw new Error('Invalid MyStack profile');
  return profile;
}

module.exports = { format, exportProfile, importProfile };
