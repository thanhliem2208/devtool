const path = require('node:path');
const fs = require('node:fs');

function createPaths(root, bundledRoot = root) {
  const base = path.resolve(root);
  const paths = {
    root: base,
    bin: path.join(base, 'bin'),
    data: path.join(base, 'data'),
    www: path.join(base, 'www'),
    runtime: path.join(base, 'runtime'),
    logs: path.join(base, 'logs'),
    services: path.resolve(bundledRoot, 'services'),
    servicesCustom: path.join(base, 'services.d'),
    templates: path.resolve(bundledRoot, 'templates'),
    settings: path.join(base, 'data', 'settings.json'),
    sites: path.join(base, 'data', 'sites.json'),
    processes: path.join(base, 'data', 'processes.json'),
    activity: path.join(base, 'data', 'activity.json'),
    presets: path.join(base, 'data', 'scaffold-presets.json'),
    dbHistory: path.join(base, 'data', 'db-history.json'),
    deployHistory: path.join(base, 'data', 'deploy-history.json'),
    deployBackups: path.join(base, 'data', 'deploy-backups'),
    deployBaselines: path.join(base, 'data', 'deploy-baselines'),
    deploySessions: path.join(base, 'data', 'deploy-sessions'),
    workspacePrefs: path.join(base, 'data', 'workspace-prefs.json'),
    nasaniReports: path.join(base, 'data', 'nasani-reports'),
    jobs: path.join(base, 'data', 'jobs.json'),
    terminalCommands: path.join(base, 'data', 'terminal-commands.json'),
    backupSchedule: path.join(base, 'data', 'backup-schedule.json'),
    backups: path.join(base, 'data', 'backups'),
    backupRegistry: path.join(base, 'data', 'backups', 'registry.json'),
    downloads: path.join(base, 'data', 'downloads'),
    sqlSamples: path.join(base, 'data', 'sql_samples'),
    tmp: path.join(base, 'data', 'tmp')
  };
  paths.ensureData = () => {
    for (const directory of [
      paths.bin,
      paths.data,
      paths.www,
      paths.runtime,
      paths.logs,
      paths.backups,
      paths.deployBackups,
      paths.deployBaselines,
      paths.deploySessions,
      paths.nasaniReports,
      paths.downloads,
      paths.sqlSamples,
      paths.tmp
    ]) fs.mkdirSync(directory, { recursive: true });
    return paths;
  };
  return paths;
}

module.exports = { createPaths };
