const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { validateName, connectionOptions } = require('./database');

const STANDARD_PREFIXES = [
  'name', 'desc', 'description', 'title', 'content', 'noidung', 'mota',
  'ten', 'slug', 'summary', 'keywords', 'h1', 'h2', 'h3',
  'parameter', 'incentives', 'promotion'
];

const ROW_CLONE_COLUMNS = ['lang', 'language', 'lang_code', 'locale'];

const COMMON_SOURCE_LANGS = ['vi', 'en', 'cn'];
const COMMON_TARGET_LANGS = ['en', 'cn', 'ja', 'ko', 'th', 'ru', 'fr', 'de', 'lo', 'cam', 'es'];
const SYSTEM_DATABASES = new Set(['information_schema', 'performance_schema', 'mysql', 'sys']);

function validateLangKey(key, label = 'Mã ngôn ngữ') {
  if (typeof key !== 'string' || !/^[a-z0-9_]{1,20}$/.test(key)) {
    throw new Error(`${label} chỉ được chứa chữ thường a-z, số 0-9 và dấu gạch dưới (_), tối đa 20 ký tự.`);
  }
  return key;
}

function validateConnection(raw = {}) {
  const host = typeof raw.host === 'string' && raw.host.trim() ? raw.host.trim() : '127.0.0.1';
  if (!/^[a-zA-Z0-9._-]+$/.test(host)) throw new Error('Host database không hợp lệ.');
  const port = raw.port === undefined || raw.port === '' ? 3306 : Number(raw.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Cổng database không hợp lệ.');
  const user = typeof raw.user === 'string' && raw.user.trim() ? raw.user.trim() : 'root';
  if (/[\r\n\0]/.test(user)) throw new Error('User database không hợp lệ.');
  const password = typeof raw.password === 'string' ? raw.password : '';
  if (/[\r\n\0]/.test(password)) throw new Error('Mật khẩu database không hợp lệ.');
  return { host, port, user, password };
}

function validateTableName(name) {
  if (typeof name !== 'string' || !/^[a-zA-Z0-9_$]+$/.test(name) || name.length > 64) {
    throw new Error('Tên bảng không hợp lệ.');
  }
  return name;
}

function validateColumnName(name) {
  if (typeof name !== 'string' || !/^[a-zA-Z0-9_$]+$/.test(name) || name.length > 64) {
    throw new Error('Tên cột không hợp lệ.');
  }
  return name;
}

function resolveClientExecutable(paths, settings) {
  const opts = connectionOptions(paths, settings);
  const found = opts.mariadb.find(file => fs.existsSync(file));
  if (!found) throw new Error('Không tìm thấy client MariaDB/MySQL. Hãy cài đặt dịch vụ database trước.');
  return found;
}

function runSql(clientExe, conn, sql, database = '') {
  return new Promise((resolve, reject) => {
    const args = [
      '--no-defaults',
      '--protocol=TCP',
      '--default-character-set=utf8mb4',
      `--host=${conn.host}`,
      `--port=${conn.port}`,
      `--user=${conn.user}`,
      '--batch',
      '--raw',
      '--skip-column-names'
    ];
    if (database) args.push(validateName(database));
    const env = { ...process.env };
    if (conn.password) env.MYSQL_PWD = conn.password;
    else delete env.MYSQL_PWD;

    const child = spawn(clientExe, args, {
      env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const fail = error => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    };
    child.stdout.on('data', chunk => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', chunk => { stderr += chunk.toString('utf8'); });
    child.once('error', fail);
    child.once('exit', code => {
      if (code === 0) {
        settled = true;
        resolve(stdout);
      } else {
        fail(new Error(stderr.trim() || `Database client exited with code ${code}`));
      }
    });
    child.stdin.end(sql, 'utf8');
  });
}

function suggestDatabase(databases) {
  const nasani = databases.find(db => db.toLowerCase().includes('nasani'));
  if (nasani) return nasani;
  const core = databases.find(db => db.toLowerCase().includes('core'));
  if (core) return core;
  return databases[0] || '';
}

async function listDatabases(clientExe, rawConn) {
  const conn = validateConnection(rawConn);
  const output = await runSql(clientExe, conn, 'SHOW DATABASES;');
  const all = output.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const filtered = all.filter(name => !SYSTEM_DATABASES.has(name.toLowerCase()));
  const databases = filtered.length ? filtered : all;
  return {
    databases,
    suggested: suggestDatabase(databases)
  };
}

function detectTableLanguageColumns(tableName, columns, sourceLang = 'vi') {
  const lang = validateLangKey(sourceLang, 'Ngôn ngữ gốc');
  const dupColumns = [];
  const rowCloneColumns = [];

  for (const col of columns) {
    const colName = col.name;
    const lower = colName.toLowerCase();

    if (ROW_CLONE_COLUMNS.includes(lower)) {
      rowCloneColumns.push({
        name: colName,
        type: col.type || 'varchar(20)',
        nullable: col.nullable !== false
      });
    }

    if (lower.endsWith('_' + lang) && lower.length > lang.length + 1) {
      dupColumns.push({
        name: colName,
        type: col.type || 'varchar(255)',
        nullable: col.nullable !== false,
        prefix: colName.slice(0, colName.length - lang.length - 1),
        separator: '_',
        lang
      });
      continue;
    }

    if (lower.endsWith(lang) && lower.length > lang.length) {
      const prefixLower = lower.slice(0, lower.length - lang.length);
      if (STANDARD_PREFIXES.includes(prefixLower)) {
        dupColumns.push({
          name: colName,
          type: col.type || 'varchar(255)',
          nullable: col.nullable !== false,
          prefix: colName.slice(0, prefixLower.length),
          separator: '',
          lang
        });
      }
    }
  }

  if (dupColumns.length > 0) {
    return {
      table: tableName,
      mode: 'column_duplicate',
      columns: dupColumns,
      allColumnNames: columns.map(c => c.name)
    };
  }

  if (rowCloneColumns.length > 0) {
    return {
      table: tableName,
      mode: 'row_clone',
      columns: rowCloneColumns,
      allColumnNames: columns.map(c => c.name)
    };
  }

  return null;
}

function parseSqlSchema(sqlContent) {
  const tables = new Map();
  const headerRegex = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?([a-zA-Z0-9_$]+)`?\s*\(/gi;
  let match;
  while ((match = headerRegex.exec(sqlContent)) !== null) {
    const tableName = match[1];
    let idx = headerRegex.lastIndex;
    let depth = 1;
    let inSingle = false;
    let inDouble = false;
    let escaped = false;

    while (idx < sqlContent.length && depth > 0) {
      const ch = sqlContent[idx];
      if (escaped) {
        escaped = false;
      } else if (ch === '\\' && (inSingle || inDouble)) {
        escaped = true;
      } else if (ch === "'" && !inDouble) {
        inSingle = !inSingle;
      } else if (ch === '"' && !inSingle) {
        inDouble = !inDouble;
      } else if (!inSingle && !inDouble) {
        if (ch === '(') depth += 1;
        else if (ch === ')') depth -= 1;
      }
      idx += 1;
    }

    if (depth !== 0) continue;
    const body = sqlContent.slice(headerRegex.lastIndex, idx - 1);
    headerRegex.lastIndex = idx;

    const cols = [];
    const lines = body.split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim().replace(/,$/, '');
      if (!line) continue;
      if (/^(PRIMARY|UNIQUE|KEY|INDEX|FULLTEXT|SPATIAL|CONSTRAINT|FOREIGN)\b/i.test(line)) continue;
      const colMatch = line.match(/^`([a-zA-Z0-9_$]+)`\s+([a-zA-Z0-9]+(?:\s*\([^)]*\))?(?:\s+unsigned)?)/i);
      if (colMatch) {
        cols.push({
          name: colMatch[1],
          type: colMatch[2].replace(/\s+/g, ' ').trim(),
          nullable: !/\bNOT\s+NULL\b/i.test(line)
        });
      }
    }
    if (cols.length) tables.set(tableName, cols);
  }
  return tables;
}

function scanTablesFromMap(tableMap, sourceLang) {
  const detected = [];
  for (const [tableName, columns] of tableMap.entries()) {
    const entry = detectTableLanguageColumns(tableName, columns, sourceLang);
    if (entry) detected.push(entry);
  }
  return detected;
}

async function fetchDatabaseColumnsMap(clientExe, conn, database) {
  const validDb = validateName(database);
  const safeDb = validDb.replace(/'/g, "''");
  const sql = `SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, EXTRA, COLUMN_KEY FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = '${safeDb}' ORDER BY TABLE_NAME, ORDINAL_POSITION;`;
  const output = await runSql(clientExe, conn, sql);
  const tableMap = new Map();
  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const [tableName, columnName, columnType, isNullable, extra = '', columnKey = ''] = parts;
    if (!tableMap.has(tableName)) tableMap.set(tableName, []);
    tableMap.get(tableName).push({
      name: columnName,
      type: columnType,
      nullable: isNullable !== 'NO',
      autoIncrement: /auto_increment/i.test(extra),
      columnKey
    });
  }
  return tableMap;
}

async function scanLanguageFields({ clientExe, conn: rawConn, database, sourceLang = 'vi', fallbackSqlPath = '' }) {
  const lang = validateLangKey(sourceLang, 'Ngôn ngữ gốc');
  const conn = validateConnection(rawConn);

  if (database && clientExe) {
    try {
      const validDb = validateName(database);
      const tableMap = await fetchDatabaseColumnsMap(clientExe, conn, validDb);
      const tables = scanTablesFromMap(tableMap, lang);
      return {
        source: 'database',
        database: validDb,
        sourceLang: lang,
        tables
      };
    } catch (error) {
      if (fallbackSqlPath && fs.existsSync(fallbackSqlPath)) {
        const sqlContent = fs.readFileSync(fallbackSqlPath, 'utf8');
        const tableMap = parseSqlSchema(sqlContent);
        const tables = scanTablesFromMap(tableMap, lang);
        return {
          source: 'sql_fallback',
          database: database || '',
          fallbackFile: path.basename(fallbackSqlPath),
          warning: `Không kết nối được CSDL trực tiếp (${error.message}). Đã quét cấu trúc dự phòng từ ${path.basename(fallbackSqlPath)}.`,
          sourceLang: lang,
          tables
        };
      }
      throw error;
    }
  }

  if (fallbackSqlPath && fs.existsSync(fallbackSqlPath)) {
    const sqlContent = fs.readFileSync(fallbackSqlPath, 'utf8');
    const tableMap = parseSqlSchema(sqlContent);
    const tables = scanTablesFromMap(tableMap, lang);
    return {
      source: 'sql_fallback',
      database: database || '',
      fallbackFile: path.basename(fallbackSqlPath),
      warning: `Chưa kết nối CSDL trực tiếp. Đã quét cấu trúc từ ${path.basename(fallbackSqlPath)}.`,
      sourceLang: lang,
      tables
    };
  }

  throw new Error('Vui lòng chọn hoặc nhập tên CSDL để quét.');
}

async function executeMultiLanguage({ clientExe, conn: rawConn, database, sourceLang, targetLang, selectedTables }) {
  const conn = validateConnection(rawConn);
  const validDb = validateName(database);
  const src = validateLangKey(sourceLang, 'Ngôn ngữ gốc');
  const tgt = validateLangKey(targetLang, 'Mã ngôn ngữ đích');
  if (src === tgt) throw new Error('Mã ngôn ngữ đích phải khác ngôn ngữ gốc.');
  if (!Array.isArray(selectedTables) || selectedTables.length === 0) {
    throw new Error('Vui lòng chọn ít nhất một bảng để thực thi.');
  }

  const validSelected = selectedTables.map(name => validateTableName(name));
  const tableMap = await fetchDatabaseColumnsMap(clientExe, conn, validDb);

  let columnsCreated = 0;
  let rowsUpdated = 0;
  let tablesProcessed = 0;
  const details = [];

  for (const tableName of validSelected) {
    const columns = tableMap.get(tableName);
    if (!columns) {
      details.push({ table: tableName, mode: 'unknown', skippedReason: 'Không tìm thấy bảng trong CSDL.', columns: [] });
      continue;
    }

    const detected = detectTableLanguageColumns(tableName, columns, src);
    if (!detected) {
      details.push({ table: tableName, mode: 'none', skippedReason: 'Không tìm thấy cột ngôn ngữ phù hợp.', columns: [] });
      continue;
    }

    if (detected.mode === 'row_clone') {
      const langCol = validateColumnName(detected.columns[0].name);
      const safeSrc = src.replace(/'/g, "''");
      const safeTgt = tgt.replace(/'/g, "''");
      const countSql = `SELECT COUNT(*) FROM \`${tableName}\` WHERE \`${langCol}\` = '${safeTgt}';`;
      const countOut = await runSql(clientExe, conn, countSql, validDb);
      const existingCount = Number.parseInt(countOut.trim().split(/\r?\n/).pop(), 10) || 0;

      if (existingCount > 0) {
        details.push({
          table: tableName,
          mode: 'row_clone',
          langCol,
          rowsCloned: 0,
          alreadyExists: true,
          columns: [{
            sourceCol: langCol,
            targetCol: langCol,
            created: false,
            rowsUpdated: 0
          }]
        });
        continue;
      }

      const cloneCols = columns.filter(c => !c.autoIncrement).map(c => validateColumnName(c.name));
      if (!cloneCols.length) {
        details.push({
          table: tableName,
          mode: 'row_clone',
          skippedReason: 'Không có cột hợp lệ để nhân bản.',
          columns: []
        });
        continue;
      }

      tablesProcessed += 1;
      const insertColsSql = cloneCols.map(c => `\`${c}\``).join(', ');
      const selectExprsSql = cloneCols.map(c => (c === langCol ? `'${safeTgt}'` : `\`${c}\``)).join(', ');
      const cloneSql = `INSERT INTO \`${tableName}\` (${insertColsSql}) SELECT ${selectExprsSql} FROM \`${tableName}\` WHERE \`${langCol}\` = '${safeSrc}'; SELECT ROW_COUNT();`;
      const cloneOut = await runSql(clientExe, conn, cloneSql, validDb);
      const cloned = Number.parseInt(cloneOut.trim().split(/\r?\n/).pop(), 10) || 0;
      rowsUpdated += cloned;

      details.push({
        table: tableName,
        mode: 'row_clone',
        langCol,
        rowsCloned: cloned,
        alreadyExists: false,
        columns: [{
          sourceCol: langCol,
          targetCol: `${langCol}=${tgt}`,
          created: false,
          rowsUpdated: cloned
        }]
      });
      continue;
    }

    tablesProcessed += 1;
    const existingLower = new Set(columns.map(c => c.name.toLowerCase()));
    const colResults = [];

    for (const col of detected.columns) {
      const sourceCol = validateColumnName(col.name);
      const targetCol = validateColumnName(`${col.prefix}${col.separator}${tgt}`);
      const alreadyExists = existingLower.has(targetCol.toLowerCase());
      let created = false;

      if (!alreadyExists) {
        const alterSql = `ALTER TABLE \`${tableName}\` ADD COLUMN \`${targetCol}\` ${col.type} NULL AFTER \`${sourceCol}\`;`;
        await runSql(clientExe, conn, alterSql, validDb);
        existingLower.add(targetCol.toLowerCase());
        columnsCreated += 1;
        created = true;
      }

      colResults.push({
        sourceCol,
        targetCol,
        type: col.type,
        created,
        rowsUpdated: 0
      });
    }

    details.push({
      table: tableName,
      mode: 'column_duplicate',
      columns: colResults
    });
  }

  return {
    database: validDb,
    sourceLang: src,
    targetLang: tgt,
    columnsCreated,
    rowsUpdated,
    tablesProcessed,
    details
  };
}

function syncConfigAppLangs(projectDir, targetLang, langLabel = '') {
  const tgt = validateLangKey(targetLang, 'Mã ngôn ngữ đích');
  const appConfigPath = path.join(projectDir, 'config', 'app.php');
  if (!fs.existsSync(appConfigPath)) {
    return { updated: false, reason: 'Không tìm thấy config/app.php trong thư mục site.' };
  }
  const content = fs.readFileSync(appConfigPath, 'utf8');
  const langsRegex = /(['"]langs['"]\s*=>\s*\[)([\s\S]*?)(\])/;
  const match = content.match(langsRegex);
  if (!match) {
    return { updated: false, reason: 'Không tìm thấy mảng langs trong config/app.php.' };
  }
  const body = match[2];
  const activeLines = body.split(/\r?\n/).filter(line => !/^\s*(?:\/\/|#|\*)/.test(line));
  const keyExists = activeLines.some(line => new RegExp(`['"]${tgt}['"]\\s*=>`).test(line));
  if (keyExists) {
    return { updated: false, alreadyExists: true, path: appConfigPath };
  }
  const labelMap = {
    vi: 'Tiếng Việt',
    en: 'English',
    cn: '中文',
    ja: '日本語',
    ko: '한국어',
    th: 'ภาษาไทย',
    fr: 'Français',
    de: 'Deutsch',
    es: 'Español'
  };
  const label = (langLabel || labelMap[tgt] || tgt.toUpperCase()).replace(/'/g, "\\'");
  const indentMatch = body.match(/\n([ \t]+)['"][a-z0-9_]+['"]\s*=>/i);
  const indent = indentMatch ? indentMatch[1] : '        ';
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const trimmedBody = body.replace(/[ \t]+$/, '');
  const needsComma = trimmedBody.trim().length > 0 && !trimmedBody.trimEnd().endsWith(',') && !trimmedBody.trimEnd().endsWith('[');
  const nextBody = (needsComma ? trimmedBody.replace(/(\s*)$/, ',$1') : trimmedBody) +
    `${trimmedBody.endsWith('\n') ? '' : eol}${indent}'${tgt}' => '${label}',${eol}`;
  const updatedContent = content.replace(langsRegex, `$1${nextBody}$3`);
  fs.writeFileSync(appConfigPath, updatedContent, 'utf8');
  return { updated: true, path: appConfigPath, lang: tgt, label };
}

module.exports = {
  STANDARD_PREFIXES,
  ROW_CLONE_COLUMNS,
  COMMON_SOURCE_LANGS,
  COMMON_TARGET_LANGS,
  validateLangKey,
  validateConnection,
  resolveClientExecutable,
  suggestDatabase,
  listDatabases,
  detectTableLanguageColumns,
  parseSqlSchema,
  scanLanguageFields,
  executeMultiLanguage,
  syncConfigAppLangs
};
