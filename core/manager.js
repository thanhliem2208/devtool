const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { waitForPort } = require('./ports');
const { createLogger } = require('./logger');
const { render } = require('./template');

class ServiceManager {
  constructor(options) {
    this.paths = options.paths;
    this.variables = options.variables ?? {};
    this.services = options.services;
    this.states = new Map();
    this.children = new Map();
    this.loggers = new Map();
    for (const service of this.services.values ? this.services.values() : this.services) this.states.set(service.id, 'stopped');
  }

  state(id) { return this.states.get(id) ?? 'missing'; }

  async start(id, variables = {}) {
    const service = this.services.get ? this.services.get(id) : this.services.find(item => item.id === id);
    if (!service) throw new Error(`Unknown service: ${id}`);
    if (this.children.has(id)) return this.state(id);
    this.states.set(id, 'starting');
    const logger = this.loggers.get(id) ?? createLogger(this.paths.logs, id);
    this.loggers.set(id, logger);
    try {
      const context = { ...this.variables, ...variables, root: this.paths.root, data: this.paths.data, runtime: this.paths.runtime, logs: this.paths.logs, bin: this.paths.bin, www: this.paths.www };
      prepareTemplates(service.templates, context, this.paths.root);
      if (service.init && !fs.existsSync(path.join(this.paths.data, id, '.initialized'))) {
        await this.runCommand(service.init, service, context, logger);
        fs.mkdirSync(path.join(this.paths.data, id), { recursive: true });
        fs.writeFileSync(path.join(this.paths.data, id, '.initialized'), '');
      }
      const command = resolveCommand(service, context, this.paths.root);
      const child = spawn(command.exe, command.args, { cwd: command.cwd, env: { ...process.env, ...command.env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      this.children.set(id, child);
      child.stdout?.on('data', data => logger.write(data));
      child.stderr?.on('data', data => logger.write(data));
      child.once('error', error => { logger.write(error.message); this.states.set(id, 'error'); });
      child.once('exit', code => { this.children.delete(id); if (this.state(id) !== 'stopping') this.states.set(id, code === 0 ? 'stopped' : 'error'); });
      if (service.port) await waitForPort(Number(replaceValue(service.port, context)), service.startTimeout ?? 10000);
      this.states.set(id, 'running');
      return this.state(id);
    } catch (error) {
      this.states.set(id, 'error');
      await this.stop(id).catch(() => {});
      throw error;
    }
  }

  async stop(id, variables = {}) {
    const service = this.services.get ? this.services.get(id) : this.services.find(item => item.id === id);
    const child = this.children.get(id);
    this.states.set(id, 'stopping');
    if (service?.stop) await this.runCommand(service.stop, service, { ...this.variables, ...variables, root: this.paths.root, data: this.paths.data, runtime: this.paths.runtime, logs: this.paths.logs, bin: this.paths.bin, www: this.paths.www }, this.loggers.get(id) ?? createLogger(this.paths.logs, id));
    if (child && !child.killed) await terminateProcess(child, service?.stopTimeout ?? 5000);
    this.children.delete(id);
    this.states.set(id, 'stopped');
    return this.state(id);
  }

  async restart(id, variables = {}) { await this.stop(id, variables); return this.start(id, variables); }

  async stopAll(variables = {}) { for (const id of [...this.children.keys()].reverse()) await this.stop(id, variables); }

  async runCommand(spec, service, variables, logger) {
    const command = resolveCommand({ ...service, ...spec }, variables, this.paths.root);
    await new Promise((resolve, reject) => { const child = spawn(command.exe, command.args, { cwd: command.cwd, env: { ...process.env, ...command.env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); child.stdout?.on('data', data => logger.write(data)); child.stderr?.on('data', data => logger.write(data)); child.once('error', reject); child.once('exit', code => code === 0 ? resolve() : reject(new Error(`${service.id} command exited with ${code}`))); });
  }
}

function replaceValue(value, variables) { return String(value).replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key) => variables[key] ?? ''); }

function resolveCommand(service, variables, root) {
  const replace = value => replaceValue(value, variables);
  const executable = Array.isArray(service.exe) ? service.exe.find(item => fs.existsSync(resolvePath(replace(item), root))) ?? service.exe[0] : service.exe;
  const exe = replace(executable);
  return { exe: root && !path.isAbsolute(exe) ? path.join(root, exe) : exe, args: (service.args ?? []).map(replace), cwd: service.cwd ? replace(service.cwd) : undefined, env: Object.fromEntries(Object.entries(service.env ?? {}).map(([key, value]) => [key, replace(value)])) };
}

function resolvePath(value, root) { return root && !path.isAbsolute(value) ? path.join(root, value) : value; }

function prepareTemplates(templates, variables, root) {
  for (const item of templates ?? []) {
    const source = resolvePath(item.from, root);
    const destination = resolvePath(replaceValue(item.to, variables), root);
    if (!fs.existsSync(source)) throw new Error(`Template does not exist: ${item.from}`);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, render(fs.readFileSync(source, 'utf8'), variables));
  }
}

function terminateProcess(child, timeout) {
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      if (process.platform === 'win32' && child.pid) execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => resolve());
      else { child.kill('SIGKILL'); resolve(); }
    }, timeout);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
    if (process.platform === 'win32' && child.pid) {
      child.kill();
      execFile('taskkill', ['/PID', String(child.pid), '/T'], { windowsHide: true }, () => {});
    } else child.kill();
  });
}

module.exports = { ServiceManager, resolveCommand, replaceValue, prepareTemplates };
