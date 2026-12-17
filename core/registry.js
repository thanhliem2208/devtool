const fs = require('node:fs');
const path = require('node:path');

function validateManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) || typeof manifest.id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(manifest.id) || manifest.id.length > 80) throw new Error('Manifest cần id gồm chữ, số, gạch ngang hoặc gạch dưới.');
  if (manifest.type !== undefined && !['runtime', 'service', 'webapp'].includes(manifest.type)) throw new Error('Loại manifest không hợp lệ.');
  for (const key of ['name', 'command', 'cwd', 'kind', 'check', 'installDir', 'zipRoot', 'downloadUrl']) if (manifest[key] !== undefined && typeof manifest[key] !== 'string') throw new Error('Manifest sai trường ' + key);
  if (manifest.exe !== undefined && !(typeof manifest.exe === 'string' && manifest.exe || Array.isArray(manifest.exe) && manifest.exe.length && manifest.exe.every(value => typeof value === 'string' && value))) throw new Error('Manifest exe không hợp lệ.');
  for (const key of ['args', 'requires', 'additionalPorts']) if (manifest[key] !== undefined && (!Array.isArray(manifest[key]) || manifest[key].some(value => typeof value !== 'string' && (key !== 'additionalPorts' || typeof value !== 'number')))) throw new Error('Manifest sai trường ' + key);
  if (manifest.env !== undefined && (!manifest.env || typeof manifest.env !== 'object' || Array.isArray(manifest.env) || Object.values(manifest.env).some(value => typeof value !== 'string'))) throw new Error('Manifest env không hợp lệ.');
  for (const key of ['startTimeout', 'stopTimeout', 'settleMs', 'commandTimeout', 'order']) if (manifest[key] !== undefined && (!Number.isFinite(manifest[key]) || manifest[key] < 0)) throw new Error('Manifest sai trường ' + key);
  for (const key of ['init', 'stop']) if (manifest[key] !== undefined) validateManifest({ ...manifest[key], id: manifest.id });
  for (const templates of [manifest.templates, manifest.postInstall?.templates]) if (templates !== undefined && (!Array.isArray(templates) || templates.some(item => !item || typeof item.from !== 'string' || typeof item.to !== 'string'))) throw new Error('Manifest templates không hợp lệ.');
  return manifest;
}

function readDirectory(directory, errors) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory).filter(file => file.endsWith('.json')).map(file => {
    const filename = path.join(directory, file);
    try {
      const manifest = JSON.parse(fs.readFileSync(filename, 'utf8'));
      validateManifest(manifest);
      return { ...manifest, source: filename };
    } catch (error) {
      errors.push({ file: filename, error: error.message });
      return null;
    }
  }).filter(Boolean);
}

function discoverPhp(paths, byId) {
  const phpRoot = path.join(paths.bin, 'php');
  if (!fs.existsSync(phpRoot)) return [];
  const discovered = [];
  for (const entry of fs.readdirSync(phpRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.includes('..') || !/^[a-zA-Z0-9._-]+$/.test(entry.name)) continue;
    const exe = path.join(phpRoot, entry.name, 'php-cgi.exe');
    if (!fs.existsSync(exe)) continue;
    const alreadyRegistered = [...byId.values()].some(s => s.kind === 'php' && (s.id === entry.name || s.installDir === 'bin/php/' + entry.name));
    if (alreadyRegistered) continue;
    const id = entry.name.replaceAll('.', '_');
    if (byId.has(id)) continue;
    discovered.push({
      id,
      name: entry.name,
      type: 'runtime',
      kind: 'php',
      installDir: 'bin/php/' + entry.name,
      exe: 'bin/php/' + entry.name + '/php-cgi.exe',
      check: 'bin/php/' + entry.name + '/php-cgi.exe',
      order: 5
    });
  }
  return discovered;
}

function load(paths) {
  const errors = [];
  const entries = [...readDirectory(paths.services, errors), ...readDirectory(paths.servicesCustom, errors)];
  const byId = new Map();
  for (const entry of entries) byId.set(entry.id, entry);
  for (const entry of discoverPhp(paths, byId)) byId.set(entry.id, entry);
  return { services: [...byId.values()].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)), errors };
}

function listByKind(registry, kind) {
  return registry.services.filter(service => service.kind === kind);
}

module.exports = { load, listByKind, validateManifest };
