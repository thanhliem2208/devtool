const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

function validateName(name) {
  if (typeof name !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(name) || name.length > 64) throw new Error('Database names may contain only letters, numbers, underscores, and hyphens');
  return name;
}

function executable(bin, name) {
  const candidates = Array.isArray(bin) ? bin : [bin];
  return candidates.find(file => fs.existsSync(file)) ?? candidates[0];
}

function run(exe, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { cwd: options.cwd, env: { ...process.env, ...options.env }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; options.onStdout?.(chunk); });
    child.stderr.on('data', chunk => { stderr += chunk; options.onStderr?.(chunk); });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve(stdout) : reject(new Error(stderr.trim() || `${path.basename(exe)} exited with ${code}`)));
    if (options.input) child.stdin.end(options.input); else child.stdin.end();
  });
}

function createDatabaseApi(options) {
  const mariadb = executable(options.mariadb ?? 'mariadb.exe');
  const dump = executable(options.dump ?? 'mariadb-dump.exe');
  const common = ['--host=127.0.0.1', `--port=${Number(options.port ?? 3307)}`, `--user=${options.user ?? 'root'}`];
  return {
    list: async () => (await run(mariadb, [...common, '--batch', '--skip-column-names', '-e', 'SHOW DATABASES'])).split(/\r?\n/).filter(Boolean),
    create: name => run(mariadb, [...common, '-e', `CREATE DATABASE \`${validateName(name)}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`]),
    drop: name => run(mariadb, [...common, '-e', `DROP DATABASE \`${validateName(name)}\``]),
    backup: async (name, destination) => { validateName(name); const file = path.resolve(destination); fs.mkdirSync(path.dirname(file), { recursive: true }); await run(dump, [...common, '--databases', name], { onStdout: chunk => fs.appendFileSync(file, chunk) }); return file; },
    restore: async (name, source) => { validateName(name); const file = path.resolve(source); if (!fs.existsSync(file)) throw new Error('SQL file does not exist'); await run(mariadb, [...common, name], { input: fs.readFileSync(file) }); return name; }
  };
}

module.exports = { validateName, createDatabaseApi };
