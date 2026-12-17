const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { waitForPort } = require('./ports');
const { createLogger } = require('./logger');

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
      const context = { ...this.variables, ...variables, root: this.paths.root, data: this.paths.data, runtime: this.paths.runtime, logs: this.paths.logs, bin: this.paths.bin };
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
    if (service?.stop) await this.runCommand(service.stop, service, { ...this.variables, ...variables, root: this.paths.root, data: this.paths.data, runtime: this.paths.runtime, logs: this.paths.logs, bin: this.paths.bin }, this.loggers.get(id) ?? createLogger(this.paths.logs, id));
    if (child && !child.killed) await new Promise(resolve => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, service?.stopTimeout ?? 5000); child.once('exit', () => { clearTimeout(timer); resolve(); }); child.kill(); });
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
  const executable = Array.isArray(service.exe) ? service.exe.find(item => fs.existsSync(replace(item))) ?? service.exe[0] : service.exe;
  const exe = replace(executable);
  return { exe: root && !path.isAbsolute(exe) ? path.join(root, exe) : exe, args: (service.args ?? []).map(replace), cwd: service.cwd ? replace(service.cwd) : undefined, env: Object.fromEntries(Object.entries(service.env ?? {}).map(([key, value]) => [key, replace(value)])) };
}

module.exports = { ServiceManager, resolveCommand, replaceValue };
