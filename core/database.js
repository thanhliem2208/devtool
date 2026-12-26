const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const SYSTEM_DBS = new Set(['information_schema', 'mysql', 'performance_schema', 'sys', 'phpmyadmin']);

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

function validateReadOnlySql(sql) {
  if (typeof sql !== 'string') throw new Error('Truy vấn SQL không hợp lệ.');
  const cleaned = sql.trim().replace(/;+\s*$/, '').trim();
  if (!cleaned || cleaned.length > 1000) throw new Error('Truy vấn SQL trống hoặc vượt quá 1000 ký tự.');
  if (cleaned.includes(';') || /--|\/\*/.test(cleaned)) throw new Error('Chỉ cho phép một câu lệnh SELECT/SHOW/DESCRIBE/EXPLAIN an toàn.');
  if (!/^(?:SELECT|SHOW|DESCRIBE|DESC|EXPLAIN)\b/i.test(cleaned)) throw new Error('Chỉ hỗ trợ truy vấn đọc dữ liệu (SELECT, SHOW, DESCRIBE, EXPLAIN).');
  if (/\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|REPLACE|GRANT|REVOKE|SET|CALL|EXEC|HANDLER|LOAD_FILE|INTO\s+OUTFILE|INTO\s+DUMPFILE)\b/i.test(cleaned)) {
    throw new Error('Truy vấn chứa từ khóa ghi/thay đổi dữ liệu không được phép.');
  }
  return cleaned;
}

function escapeSqlString(value) {
  return String(value ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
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

function appendDbHistory(file, entry = {}) {
  if (!file) return null;
  let list = [];
  if (fs.existsSync(file)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Array.isArray(parsed)) list = parsed;
    } catch {}
  }
  const item = {
    id: `dbh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    at: new Date().toISOString(),
    operation: String(entry.operation || 'export'),
    database: String(entry.database || ''),
    file: String(entry.file || ''),
    bytes: Number(entry.bytes || 0),
    status: entry.status === 'error' ? 'error' : 'ok',
    detail: String(entry.detail || '').slice(0, 300)
  };
  list.unshift(item);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(list.slice(0, 150), null, 2)}\n`, 'utf8');
  return item;
}

function listDbHistory(file, limit = 50) {
  if (!file || !fs.existsSync(file)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(parsed) ? parsed.slice(0, Math.max(1, Number(limit) || 50)) : [];
  } catch {
    return [];
  }
}

function parseTsv(raw) {
  const lines = String(raw || '').split(/\r?\n/).filter(l => l.length > 0);
  if (!lines.length) return { columns: [], rows: [] };
  const columns = lines[0].split('\t');
  const rows = lines.slice(1).map(line => line.split('\t'));
  return { columns, rows };
}

function createDatabaseApi(options) {
  const mariadb = executable(options.mariadb ?? 'mariadb.exe');
  const dump = executable(options.dump ?? 'mariadb-dump.exe');
  const port = options.port ?? 3306;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Cổng database không hợp lệ.');
  const common = ['--no-defaults', '--protocol=TCP', '--default-character-set=utf8mb4', '--host=127.0.0.1', `--port=${port}`, `--user=${options.user ?? 'root'}`];
  return {
    list: async () => (await run(mariadb, [...common, '--batch', '--skip-column-names', '-e', 'SHOW DATABASES'])).split(/\r?\n/).filter(Boolean),
    listDetailed: async () => {
      const sql = 'SELECT s.SCHEMA_NAME, COALESCE(COUNT(t.TABLE_NAME), 0) AS tbl_count, COALESCE(SUM(t.DATA_LENGTH + t.INDEX_LENGTH), 0) AS size_bytes FROM information_schema.SCHEMATA s LEFT JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = s.SCHEMA_NAME GROUP BY s.SCHEMA_NAME ORDER BY s.SCHEMA_NAME';
      const raw = await run(mariadb, [...common, '--batch', '--skip-column-names', '-e', sql]);
      return raw.split(/\r?\n/).filter(Boolean).map(line => {
        const [name, tableCount, sizeBytes] = line.split('\t');
        return {
          name,
          tableCount: Number(tableCount || 0),
          sizeBytes: Number(sizeBytes || 0),
          isSystem: SYSTEM_DBS.has(String(name || '').toLowerCase())
        };
      });
    },
    exists: async name => {
      const valid = validateName(name);
      const list = (await run(mariadb, [...common, '--batch', '--skip-column-names', '-e', 'SHOW DATABASES'])).split(/\r?\n/).filter(Boolean);
      return list.some(item => item.toLowerCase() === valid.toLowerCase());
    },
    tables: async name => (await run(mariadb, [...common, '--batch', '--skip-column-names', '-e', `SHOW TABLES FROM \`${validateName(name)}\``])).split(/\r?\n/).filter(Boolean),
    queryReadOnly: async (name, sql) => {
      const validName = validateName(name);
      const validSql = validateReadOnlySql(sql);
      const raw = await run(mariadb, [...common, '--batch', validName, '-e', validSql]);
      const lines = raw.split(/\r?\n/).filter(Boolean);
      let truncated = lines.length > 31;
      let text = lines.slice(0, 31).join('\n');
      if (text.length > 4000) {
        text = text.slice(0, 4000);
        truncated = true;
      }
      return truncated ? `${text}\n… (đã cắt bớt kết quả)` : text;
    },
    executeQuery: async (name, sql, { allowWrite = false, limit = 200 } = {}) => {
      const validName = validateName(name);
      const trimmed = String(sql || '').trim();
      if (!trimmed) throw new Error('Truy vấn SQL không được để trống.');
      const queryToRun = allowWrite ? trimmed : validateReadOnlySql(trimmed);
      const started = Date.now();
      const raw = await run(mariadb, [...common, '--batch', validName, '-e', queryToRun]);
      const durationMs = Date.now() - started;
      const parsed = parseTsv(raw);
      const truncated = parsed.rows.length > limit;
      return {
        columns: parsed.columns,
        rows: parsed.rows.slice(0, limit),
        rowCount: parsed.rows.length,
        truncated,
        durationMs,
        raw: raw.slice(0, 8000)
      };
    },
    create: name => run(mariadb, [...common, '-e', `CREATE DATABASE \`${validateName(name)}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`]),
    recreate: async name => {
      const valid = validateName(name);
      await run(mariadb, [...common, '-e', `DROP DATABASE IF EXISTS \`${valid}\``]);
      return run(mariadb, [...common, '-e', `CREATE DATABASE \`${valid}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`]);
    },
    drop: (name, confirmation = '') => {
      const valid = validateName(name);
      if (confirmation !== valid) throw new Error('Nhập đúng tên database để xác nhận xoá.');
      return run(mariadb, [...common, '-e', `DROP DATABASE \`${valid}\``]);
    },
    cloneDatabase: async (source, target, onProgress) => {
      const validSrc = validateName(source);
      const validDst = validateName(target);
      if (validSrc === validDst) throw new Error('Database đích phải khác database nguồn.');
      await run(mariadb, [...common, '-e', `CREATE DATABASE IF NOT EXISTS \`${validDst}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`]);
      const tmpSql = path.join(require('node:os').tmpdir(), `mystack-clone-${Date.now()}.sql`);
      try {
        let bytes = 0;
        const outStream = fs.createWriteStream(tmpSql);
        await run(dump, [...common, '--single-transaction', validSrc], {
          outputStream: outStream,
          captureStdout: false,
          onStdout: chunk => { bytes += chunk.length; onProgress?.({ stage: 'dump', bytes }); }
        });
        const total = fs.statSync(tmpSql).size;
        let restored = 0;
        const inStream = fs.createReadStream(tmpSql);
        inStream.on('data', chunk => { restored += chunk.length; onProgress?.({ stage: 'import', bytes: restored, total }); });
        await run(mariadb, [...common, validDst], { inputStream: inStream });
        return { source: validSrc, target: validDst, bytes: total };
      } finally {
        fs.rmSync(tmpSql, { force: true });
      }
    },
    exportDatabase: async (name, destination, opts = {}, onProgress) => {
      const valid = validateName(name);
      const mode = ['both', 'schema', 'data'].includes(opts.mode) ? opts.mode : 'both';
      const file = path.resolve(destination);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const temporary = file + '.part';
      const extraArgs = [];
      if (mode === 'schema') extraArgs.push('--no-data');
      if (mode === 'data') extraArgs.push('--no-create-info');
      let bytes = 0;
      try {
        fs.rmSync(temporary, { force: true });
        const outputStream = fs.createWriteStream(temporary);
        await run(dump, [...common, ...extraArgs, '--databases', valid], {
          outputStream,
          captureStdout: false,
          onStdout: chunk => { bytes += chunk.length; onProgress?.({ bytes }); }
        });
        fs.renameSync(temporary, file);
        return { file, bytes, mode };
      } finally { fs.rmSync(temporary, { force: true }); }
    },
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
      const total = fs.statSync(file).size;
      let bytes = 0;
      const inputStream = fs.createReadStream(file);
      inputStream.on('data', chunk => { bytes += chunk.length; onProgress?.({ bytes, total }); });
      await run(mariadb, [...common, valid], { inputStream });
      return valid;
    },
    compareSchemas: async (dbA, dbB) => {
      const validA = validateName(dbA);
      const validB = validateName(dbB);
      const fetchCols = async dbName => {
        const sql = `SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${escapeSqlString(dbName)}' ORDER BY TABLE_NAME, ORDINAL_POSITION`;
        const raw = await run(mariadb, [...common, '--batch', '--skip-column-names', '-e', sql]);
        const map = {};
        for (const line of raw.split(/\r?\n/).filter(Boolean)) {
          const [tbl, col, colType, nullable] = line.split('\t');
          if (!map[tbl]) map[tbl] = {};
          map[tbl][col] = `${colType}|${nullable}`;
        }
        return map;
      };
      const [schemaA, schemaB] = await Promise.all([fetchCols(validA), fetchCols(validB)]);
      const tablesA = Object.keys(schemaA);
      const tablesB = Object.keys(schemaB);
      const onlyInA = tablesA.filter(t => !schemaB[t]);
      const onlyInB = tablesB.filter(t => !schemaA[t]);
      const diffs = [];
      for (const tbl of tablesA) {
        if (!schemaB[tbl]) continue;
        const colsA = schemaA[tbl];
        const colsB = schemaB[tbl];
        const missingInB = Object.keys(colsA).filter(c => !colsB[c]);
        const missingInA = Object.keys(colsB).filter(c => !colsA[c]);
        const typeDiffs = Object.keys(colsA)
          .filter(c => colsB[c] && colsA[c] !== colsB[c])
          .map(c => ({ column: c, a: colsA[c], b: colsB[c] }));
        if (missingInB.length || missingInA.length || typeDiffs.length) {
          diffs.push({ table: tbl, missingInB, missingInA, typeDiffs });
        }
      }
      return { dbA: validA, dbB: validB, onlyInA, onlyInB, diffs };
    },
    previewDomainReplace: async (name, oldDomain, newDomain) => {
      const valid = validateName(name);
      const oldStr = String(oldDomain || '').trim();
      const newStr = String(newDomain || '').trim();
      if (!oldStr) throw new Error('Nhập chuỗi/domain cũ cần tìm.');
      const colSql = `SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${escapeSqlString(valid)}' AND DATA_TYPE IN ('char','varchar','tinytext','text','mediumtext','longtext')`;
      const rawCols = await run(mariadb, [...common, '--batch', '--skip-column-names', '-e', colSql]);
      const cols = rawCols.split(/\r?\n/).filter(Boolean).map(l => {
        const [table, column] = l.split('\t');
        return { table, column };
      });
      const escapedLike = escapeSqlString(oldStr).replace(/%/g, '\\%').replace(/_/g, '\\_');
      const matches = [];
      let totalRows = 0;
      for (const item of cols) {
        const countSql = `SELECT COUNT(*) FROM \`${valid}\`.\`${item.table}\` WHERE \`${item.column}\` LIKE '%${escapedLike}%'`;
        const cntRaw = await run(mariadb, [...common, '--batch', '--skip-column-names', '-e', countSql]).catch(() => '0');
        const count = Number(cntRaw.trim() || 0);
        if (count > 0) {
          matches.push({ table: item.table, column: item.column, count });
          totalRows += count;
        }
      }
      return { database: valid, oldDomain: oldStr, newDomain: newStr, totalRows, matches };
    },
    replaceDomain: async (name, oldDomain, newDomain) => {
      const preview = await createDatabaseApi(options).previewDomainReplace(name, oldDomain, newDomain);
      const valid = preview.database;
      const escOld = escapeSqlString(preview.oldDomain);
      const escNew = escapeSqlString(preview.newDomain);
      let updatedColumns = 0;
      for (const m of preview.matches) {
        const sql = `UPDATE \`${valid}\`.\`${m.table}\` SET \`${m.column}\` = REPLACE(\`${m.column}\`, '${escOld}', '${escNew}') WHERE \`${m.column}\` LIKE '%${escOld.replace(/%/g, '\\%').replace(/_/g, '\\_')}%'`;
        await run(mariadb, [...common, valid, '-e', sql]);
        updatedColumns += 1;
      }
      return { ...preview, updatedColumns };
    }
  };
}

module.exports = {
  validateName,
  validateSqlFile,
  validateReadOnlySql,
  escapeSqlString,
  backupFilename,
  connectionOptions,
  appendDbHistory,
  listDbHistory,
  createDatabaseApi
};
