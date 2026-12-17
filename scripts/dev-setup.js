const fs = require('node:fs');
const path = require('node:path');
const { createPaths } = require('../core/paths');
const { load } = require('../core/registry');
const { render } = require('../core/template');
const { defaults } = require('../core/settings');

const paths = createPaths(process.cwd()).ensureData();
const registry = load(paths);
const variables = { ...defaults, root: paths.root, bin: paths.bin, data: paths.data, runtime: paths.runtime, logs: paths.logs, www: paths.www };
const checks = registry.services.filter(service => service.type !== 'runtime' || service.kind === 'php' || service.kind === 'apache-module').map(service => {
  const candidates = Array.isArray(service.exe) ? service.exe : [service.exe];
  const existing = candidates.filter(candidate => candidate && fs.existsSync(path.resolve(paths.root, candidate)));
  return { id: service.id, name: service.name, installed: existing.length > 0, executable: existing[0] ?? candidates[0] ?? null };
});

const apache = registry.services.find(service => service.id === 'apache');
if (apache) {
  const template = path.join(paths.root, 'templates', 'httpd.conf.tpl');
  if (fs.existsSync(template)) {
    const output = path.join(paths.runtime, 'apache', 'httpd.conf');
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, render(fs.readFileSync(template, 'utf8'), variables));
  }
}

const mariadbTemplate = path.join(paths.root, 'templates', 'my.ini.tpl');
if (fs.existsSync(mariadbTemplate)) {
  const output = path.join(paths.runtime, 'mariadb', 'my.ini');
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, render(fs.readFileSync(mariadbTemplate, 'utf8'), variables));
}

const phpTemplate = path.join(paths.root, 'templates', 'php.ini.tpl');
const mysqlTemplate = path.join(paths.templates, 'mysql.ini.tpl');
if (fs.existsSync(mysqlTemplate)) {
  const output = path.join(paths.runtime, 'mysql', 'my.ini');
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, render(fs.readFileSync(mysqlTemplate, 'utf8'), variables));
}
for (const service of registry.services.filter(item => item.kind === 'php')) {
  const output = path.join(paths.root, 'bin', service.id, 'php.ini');
  if (fs.existsSync(path.dirname(output)) && fs.existsSync(phpTemplate)) {
    fs.writeFileSync(output, render(fs.readFileSync(phpTemplate, 'utf8'), { ...variables, phpRuntime: service.id }));
  }
}

const missing = checks.filter(item => !item.installed);
process.stdout.write(`${JSON.stringify({ root: paths.root, checks, missing, generated: path.join(paths.runtime, 'apache', 'httpd.conf') }, null, 2)}\n`);
if (process.argv.includes('--strict') && missing.length) process.exitCode = 1;
