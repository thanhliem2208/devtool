const fs = require('node:fs');
const path = require('node:path');

function readDirectory(directory, errors) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory).filter(file => file.endsWith('.json')).map(file => {
    const filename = path.join(directory, file);
    try {
      const manifest = JSON.parse(fs.readFileSync(filename, 'utf8'));
      if (!manifest.id || !/^[a-zA-Z0-9_-]+$/.test(manifest.id)) throw new Error('manifest id is required');
      return { ...manifest, source: filename };
    } catch (error) {
      errors.push({ file: filename, error: error.message });
      return null;
    }
  }).filter(Boolean);
}

function load(paths) {
  const errors = [];
  const entries = [...readDirectory(paths.services, errors), ...readDirectory(paths.servicesCustom, errors)];
  const byId = new Map();
  for (const entry of entries) byId.set(entry.id, entry);
  return { services: [...byId.values()].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)), errors };
}

function listByKind(registry, kind) {
  return registry.services.filter(service => service.kind === kind);
}

module.exports = { load, listByKind };
