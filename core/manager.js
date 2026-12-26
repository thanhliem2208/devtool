const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { waitForPort, waitForPortFree } = require('./ports');
const { createLogger } = require('./logger');
const { render } = require('./template');
const { writeVhosts } = require('./vhosts');
const { preparePhpMyAdmin } = require('./tools');
const { prepareCertificates } = require('./ssl');
const { load: loadSites, applyHttps } = require('./sites');

class ServiceManager {
  constructor(options) {
    this.paths = options.paths;
    this.variables = options.variables ?? {};
    this.services = options.services;
    this.states = new Map();
    this.children = new Map();
    this.loggers = new Map();
    this.startedAt = new Map();
    this.crashCounts = new Map();
    this.onSpawn = options.onSpawn;
    this.onCrash = options.onCrash;
    for (const service of this.services.values ? this.services.values() : this.services) this.states.set(service.id, 'stopped');
  }

  state(id) { return this.states.get(id) ?? 'missing'; }

  getServiceRuntime(id) {
    const child = this.children.get(id);
    const startedAt = this.startedAt.get(id) || null;
    const uptimeSec = startedAt && this.state(id) === 'running' ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000)) : 0;
    return {
      pid: child && child.exitCode === null ? child.pid : null,
      startedAt,
      uptimeSec,
      crashCount: this.crashCounts.get(id) || 0
    };
  }

  async start(id, variables = {}) {
    const service = this.services.get ? this.services.get(id) : this.services.find(item => item.id === id);
    if (!service) throw new Error(`Unknown service: ${id}`);
    if (service.type && service.type !== 'service') throw new Error('Runtime components cannot be started independently');
    if (this.children.has(id)) return this.state(id);
    if (['mysql', 'mariadb'].includes(id) && this.children.has(id === 'mysql' ? 'mariadb' : 'mysql')) throw new Error('Dừng máy chủ database đang chạy trước khi chuyển MySQL/MariaDB.');
    this.states.set(id, 'starting');
    const logger = this.loggers.get(id) ?? createLogger(this.paths.logs, id);
    this.loggers.set(id, logger);
    try {
      const context = { ...this.variables, ...variables, root: this.paths.root, data: this.paths.data, runtime: this.paths.runtime, logs: this.paths.logs, bin: this.paths.bin, www: this.paths.www };
      fs.mkdirSync(path.join(this.paths.data, id), { recursive: true });
      if (id === 'apache') preparePhpMyAdmin(this.paths, context);
      let apacheConfig = null;
      if (id === 'apache') {
        const serviceMap = this.services instanceof Map ? this.services : new Map(this.services.map(item => [item.id, item]));
        const defaultPhp = serviceMap.get(context.phpRuntime);
        context.phpRuntimeDir = defaultPhp?.installDir ? path.resolve(this.paths.root, defaultPhp.installDir) : path.join(this.paths.bin, 'php', context.phpRuntime);
        const sites = applyHttps(loadSites(this.paths.sites, this.paths.www, context.tld, context.phpRuntime), context);
        const certificates = await prepareCertificates(this.paths, sites);
        apacheConfig = writeVhosts(this.paths, context, serviceMap, certificates).content;
        if (sites.some(site => site.enabled !== false && site.https)) context.sslPort = context.apacheSslPort;
      }
      const ports = [service.port, ...(service.additionalPorts ?? []), id === 'apache' && context.sslPort ? context.sslPort : null].filter(Boolean).map(port => Number(replaceValue(port, context)));
      for (const port of ports) if (!await waitForPortFree(port, 2500)) throw new Error(`Cổng ${port} đang được sử dụng. Dừng chương trình đang giữ cổng hoặc đổi cổng trong Cài đặt.`);
      prepareTemplates(service.templates, context, this.paths.root, service.source && path.dirname(service.source) === this.paths.services ? path.dirname(this.paths.templates) : this.paths.root);
      if (service.init && !fs.existsSync(path.join(this.paths.data, id, '.initialized'))) {
        if (id === 'mysql') {
          const directory = path.join(this.paths.data, id, 'data');
          if (fs.existsSync(directory) && fs.readdirSync(directory).length) throw new Error('Thư mục dữ liệu MySQL đã có dữ liệu nhưng thiếu .initialized. Kiểm tra dữ liệu trước khi khởi tạo lại.');
          fs.mkdirSync(directory, { recursive: true });
        }
        await this.runCommand(service.init, service, context, logger);
        fs.mkdirSync(path.join(this.paths.data, id), { recursive: true });
        fs.writeFileSync(path.join(this.paths.data, id, '.initialized'), '');
      }
      const command = resolveCommand(service, context, this.paths.root);
      const child = spawn(command.exe, command.args, { cwd: command.cwd, env: { ...process.env, ...command.env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      this.children.set(id, child);
      child.stdout?.on('data', data => logger.write(data));
      child.stderr?.on('data', data => logger.write(data));
      child.once('error', error => {
        logger.write(error.message);
        this.states.set(id, 'error');
        this.startedAt.delete(id);
      });
      child.once('exit', code => {
        const wasStartingOrRunning = this.state(id) === 'running';
        this.children.delete(id);
        this.startedAt.delete(id);
        if (this.state(id) !== 'stopping') {
          const crashed = code !== 0 && code !== null;
          this.states.set(id, code === 0 ? 'stopped' : 'error');
          if (crashed && wasStartingOrRunning) {
            this.crashCounts.set(id, (this.crashCounts.get(id) || 0) + 1);
            if (typeof this.onCrash === 'function') {
              try { this.onCrash(id, code); } catch {}
            }
          }
        }
      });
      await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
      if (this.onSpawn) await this.onSpawn();
      if (service.port) await Promise.race([
        Promise.all(ports.map(port => waitForPort(port, service.startTimeout ?? 10000))),
        new Promise((_, reject) => child.once('exit', code => reject(new Error(`${id} exited before startup: ${code}. Xem Log để biết chi tiết.`))))
      ]);
      else await new Promise(resolve => setTimeout(resolve, service.settleMs ?? 100));
      if (child.exitCode !== null) throw new Error(`${id} exited before startup`);
      this.states.set(id, 'running');
      this.startedAt.set(id, Date.now());
      if (id === 'apache') this.apacheConfig = apacheConfig;
      return this.state(id);
    } catch (error) {
      await this.stop(id).catch(() => {});
      this.states.set(id, 'error');
      this.startedAt.delete(id);
      throw error;
    }
  }

  async stop(id, variables = {}) {
    const service = this.services.get ? this.services.get(id) : this.services.find(item => item.id === id);
    const child = this.children.get(id);
    if (!child) return this.state(id);
    this.states.set(id, 'stopping');
    if (service?.stop) await this.runCommand(service.stop, service, { ...this.variables, ...variables, root: this.paths.root, data: this.paths.data, runtime: this.paths.runtime, logs: this.paths.logs, bin: this.paths.bin, www: this.paths.www }, this.loggers.get(id) ?? createLogger(this.paths.logs, id)).catch(error => this.loggers.get(id)?.write(error.message));
    if (child.pid && child.exitCode === null) await terminateProcess(child, service?.stopTimeout ?? 5000);
    this.children.delete(id);
    this.startedAt.delete(id);
    this.states.set(id, 'stopped');
    return this.state(id);
  }

  async restart(id, variables = {}) { await this.stop(id, variables); return this.start(id, variables); }

  async stopAll(variables = {}) { for (const id of [...this.children.keys()].reverse()) await this.stop(id, variables); }

  async runCommand(spec, service, variables, logger) {
    const command = resolveCommand({ ...service, ...spec }, variables, this.paths.root);
    await new Promise((resolve, reject) => { const child = spawn(command.exe, command.args, { cwd: command.cwd, env: { ...process.env, ...command.env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); const timer = setTimeout(() => { child.kill(); reject(new Error(`${service.id} command timed out`)); }, service.commandTimeout ?? 60000); child.stdout?.on('data', data => logger.write(data)); child.stderr?.on('data', data => logger.write(data)); child.once('error', error => { clearTimeout(timer); reject(error); }); child.once('exit', code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(`${service.id} command exited with ${code}`)); }); });
  }
}

function replaceValue(value, variables) { return String(value).replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key) => variables[key] ?? ''); }

function resolveCommand(service, variables, root) {
  const replace = value => replaceValue(value, variables);
  if (service.command) return { exe: process.platform === 'win32' ? process.env.ComSpec || 'cmd.exe' : '/bin/sh', args: process.platform === 'win32' ? ['/d', '/s', '/c', replace(service.command)] : ['-c', replace(service.command)], cwd: service.cwd ? replace(service.cwd) : root, env: Object.fromEntries(Object.entries(service.env ?? {}).map(([key, value]) => [key, replace(value)])) };
  const executable = Array.isArray(service.exe) ? service.exe.find(item => fs.existsSync(resolvePath(replace(item), root))) ?? service.exe[0] : service.exe;
  const exe = replace(executable);
  return { exe: root && !service.system && !path.isAbsolute(exe) ? path.join(root, exe) : exe, args: (service.args ?? []).map(replace), cwd: service.cwd ? replace(service.cwd) : undefined, env: Object.fromEntries(Object.entries(service.env ?? {}).map(([key, value]) => [key, replace(value)])) };
}

function resolvePath(value, root) { return root && !path.isAbsolute(value) ? path.join(root, value) : value; }

function prepareTemplates(templates, variables, root, sourceRoot = root) {
  for (const item of templates ?? []) {
    const source = resolvePath(item.from, sourceRoot);
    const destination = resolvePath(replaceValue(item.to, variables), root);
    if (!fs.existsSync(source)) throw new Error(`Template does not exist: ${item.from}`);
    if (item.once && fs.existsSync(destination)) continue;
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, render(fs.readFileSync(source, 'utf8'), variables));
  }
}

function terminateProcess(child, timeout) {
  return new Promise(resolve => {
    if (child.exitCode !== null) return resolve();
    let settled = false;
    let exited = false;
    let killed = !(process.platform === 'win32' && child.pid);
    const finish = () => {
      if (settled || !exited || !killed) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      if (process.platform === 'win32' && child.pid) execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => resolve());
      else { child.kill('SIGKILL'); resolve(); }
    }, timeout);
    child.once('exit', () => { exited = true; finish(); });
    if (process.platform === 'win32' && child.pid) {
      execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => { killed = true; finish(); });
    } else child.kill();
  });
}

module.exports = { ServiceManager, resolveCommand, replaceValue, prepareTemplates };
