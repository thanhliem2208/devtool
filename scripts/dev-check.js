const { createPaths } = require('../core/paths');
const { load } = require('../core/registry');
const { load: loadSettings } = require('../core/settings');

const paths = createPaths(process.cwd());
paths.ensureData();
const registry = load(paths);
const settings = loadSettings(paths.settings);
process.stdout.write(JSON.stringify({ settings, services: registry.services.map(service => ({ id: service.id, name: service.name, type: service.type })), errors: registry.errors }, null, 2));
