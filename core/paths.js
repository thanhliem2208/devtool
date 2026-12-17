const path = require('node:path');
const fs = require('node:fs');

function createPaths(root) {
  const base = path.resolve(root);
  const paths = {
    root: base,
    bin: path.join(base, 'bin'),
    data: path.join(base, 'data'),
    www: path.join(base, 'www'),
    runtime: path.join(base, 'runtime'),
    logs: path.join(base, 'logs'),
    services: path.join(base, 'services'),
    servicesCustom: path.join(base, 'services.d'),
    templates: path.join(base, 'templates'),
    settings: path.join(base, 'data', 'settings.json'),
    sites: path.join(base, 'data', 'sites.json'),
    backups: path.join(base, 'data', 'backups'),
    downloads: path.join(base, 'data', 'downloads'),
    tmp: path.join(base, 'data', 'tmp')
  };
  paths.ensureData = () => {
    for (const directory of [paths.bin, paths.data, paths.www, paths.runtime, paths.logs, paths.backups, paths.downloads, paths.tmp]) fs.mkdirSync(directory, { recursive: true });
    return paths;
  };
  return paths;
}

module.exports = { createPaths };
