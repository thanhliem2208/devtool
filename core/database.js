const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

function validateName(name) {
  if (typeof name !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(name) || name.length > 64) throw new Error('Database names may contain only letters, numbers, underscores, and hyphens.');
  return name;
}

function validateSqlFile(file) {
  if (typeof file !== 'string' || !file || path.extname(file).toLowerCase() !== '.sql') throw new Error('Chỉ chấp nhận file .sql.');
  const resolved = path.resolve(file);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) throw new Error('Không tìm thấy file SQL.');
  return resolved;
}

function executable(bin) {
  const candidates = Array.isArray(bin) ? bin : [bin];
  return candidates.find(file => fs.existsSync(file)) ?? candidates[0];
}

function connectionOptions(paths, settings) {
  const server = settings.databaseServer ?? 'mariadb';
  if (!['mysql', 'mariadb'].includes(server)) throw new Error('Kiểu máy chủ database không hợp lệ.');
  const client = server === 'mysql' ? 'mysql' : 'mariadb';
  const dump = server === 'mysql' ? 'mysqldump' : 'mariadb-dump';
  const mysqlVer = settings.mysqlVersion || 'mysql84';
  const bases = server === 'mysql' ? [path.join(paths.bin, 'mysql', mysqlVer), path.join(paths.bin, 'mysql')] : [path.join(paths.bin, 'mariadb', 'mariadb11'), path.join(paths.bin, 'mariadb')];
  const candidates = name => bases.flatMap(base => ['bin', ''].map(folder => path.join(base, folder, name + '.exe')));
  return { mariadb: candidates(client), dump: candidates(dump), port: settings.mysqlPort };
}

function run(exe, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { cwd: options.cwd, env: { ...process.env, ...options.env }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const capture = options.captureStdout !== false && !options.outputStream;
    const finishStream = () => {
      if (!options.outputStream) return Promise.resolve();
      return new Promise((res, rej) => {
        if (options.outputStream.writableFinished) return res();
        options.outputStream.once('finish', res);
        options.outputStream.once('error', rej);
        options.outputStream.end();
      });
    };
    const fail = error => {
      if (!settled) {
        settled = true;
        if (options.outputStream && !options.outputStream.destroyed) options.outputStream.destroy();
        reject(error);
      }
    };
    if (options.outputStream) {
      options.outputStream.once('error', fail);
      child.stdout.pipe(options.outputStream, { end: false });
    }
    child.stdout.on('data', chunk => {
      if (capture) stdout += chunk;
      options.onStdout?.(chunk);
    });
    child.stderr.on('data', chunk => { stderr += chunk; options.onStderr?.(chunk); });
    child.once('error', fail);
    child.once('close', code => {
      if (code === 0) {
        finishStream().then(() => {
          if (!settled) { settled = true; resolve(stdout); }
        }).catch(fail);
      } else {
        fail(new Error(stderr.trim() || `${path.basename(exe)} exited with ${code}`));
      }
    });
    if (options.input) child.stdin.end(options.input);
    else if (options.inputStream) options.inputStream.pipe(child.stdin).once('error', fail);
    else child.stdin.end();
  });
}

function backupFilename(name, date = new Date()) {
  const stamp = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z').replace('T', '-');
  return `${validateName(name)}-${stamp}.sql`;
}

function createDatabaseApi(options) {
  const mariadb = executable(options.mariadb ?? 'mariadb.exe');
  const dump = executable(options.dump ?? 'mariadb-dump.exe');
  const port = options.port ?? 3306;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Cổng database không hợp lệ.');
  const common = ['--no-defaults', '--protocol=TCP', '--default-character-set=utf8mb4', '--host=127.0.0.1', `--port=${port}`, `--user=${options.user ?? 'root'}`];
  return {
    list: async () => (await run(mariadb, [...common, '--batch', '--skip-column-names', '-e', 'SHOW DATABASES'])).split(/\r?\n/).filter(Boolean),
    create: name => run(mariadb, [...common, '-e', `CREATE DATABASE \`${validateName(name)}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`]),
    drop: (name, confirmation = '') => { const valid = validateName(name); if (confirmation !== valid) throw new Error('Nhập đúng tên database để xác nhận xoá.'); return run(mariadb, [...common, '-e', `DROP DATABASE \`${valid}\``]); },
    backup: async (name, destination, onProgress) => {
      const valid = validateName(name);
      const file = path.resolve(destination);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const temporary = file + '.part';
      let bytes = 0;
      try {
        fs.rmSync(temporary, { force: true });
        const outputStream = fs.createWriteStream(temporary);
        await run(dump, [...common, '--databases', valid], {
          outputStream,
          captureStdout: false,
          onStdout: chunk => { bytes += chunk.length; onProgress?.({ bytes }); }
        });
        fs.renameSync(temporary, file);
        return file;
      } finally { fs.rmSync(temporary, { force: true }); }
    },
    restore: async (name, source, onProgress) => {
      const valid = validateName(name);
      const file = validateSqlFile(source);
      let bytes = 0;
      const inputStream = fs.createReadStream(file);
      inputStream.on('data', chunk => { bytes += chunk.length; onProgress?.({ bytes, total: fs.statSync(file).size }); });
      await run(mariadb, [...common, valid], { inputStream });
      return valid;
    }
  };
}

module.exports = { validateName, validateSqlFile, backupFilename, connectionOptions, createDatabaseApi };
