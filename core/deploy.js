const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline');
const { spawn } = require('node:child_process');
const { FtpClient } = require('./ftp');
const { backupFilename } = require('./database');

const DEFAULT_EXCLUDES = new Set(['.git', '.svn', '.hg', '.idea', '.vscode', 'node_modules', '.DS_Store', 'Thumbs.db']);

function loadProfiles(file) {
  if (!file || !fs.existsSync(file)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function saveProfiles(file, list) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(list, null, 2)}\n`, 'utf8');
  return list;
}

function upsertProfile(file, raw) {
  const list = loadProfiles(file);
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `dp_${Date.now()}`;
  const item = {
    id,
    name: String(raw.name || raw.host || 'Host Demo').trim(),
    protocol: raw.protocol === 'ftps' ? 'ftps' : 'ftp',
    host: String(raw.host || '').trim(),
    port: Number(raw.port) || 21,
    user: String(raw.user || '').trim(),
    password: String(raw.password || ''),
    remotePath: String(raw.remotePath || '/public_html').trim() || '/public_html',
    demoUrl: String(raw.demoUrl || '').trim(),
    remoteDbHost: String(raw.remoteDbHost || 'localhost').trim() || 'localhost',
    remoteDbPort: Number(raw.remoteDbPort) || 3306,
    remoteDbName: String(raw.remoteDbName || '').trim(),
    remoteDbUser: String(raw.remoteDbUser || '').trim(),
    remoteDbPass: String(raw.remoteDbPass || ''),
    importMode: ['auto', 'php_bridge', 'direct_mysql'].includes(raw.importMode) ? raw.importMode : 'auto'
  };
  const idx = list.findIndex(p => p.id === id);
  if (idx >= 0) list[idx] = item;
  else list.push(item);
  saveProfiles(file, list);
  return item;
}

function removeProfile(file, id) {
  const list = loadProfiles(file).filter(p => p.id !== id);
  saveProfiles(file, list);
  return list;
}

function parseEnvValues(rawText) {
  const result = {};
  for (const line of String(rawText || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}

function readProjectDeployMeta(projectDir) {
  const envPath = path.join(projectDir, '.env');
  const hasEnv = fs.existsSync(envPath) && fs.statSync(envPath).isFile();
  let suggestedDb = '';
  let appUrl = '';
  if (hasEnv) {
    const parsed = parseEnvValues(fs.readFileSync(envPath, 'utf8'));
    suggestedDb = parsed.DB_DATABASE || '';
    appUrl = parsed.APP_URL || '';
  }
  return {
    hasEnv,
    suggestedDb,
    appUrl,
    hasVendor: fs.existsSync(path.join(projectDir, 'vendor'))
  };
}

function formatEnvValue(val) {
  const s = String(val ?? '');
  if (!s) return '';
  if (/[\s#"'$]/.test(s)) return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  return s;
}

function transformEnvContent(rawText, overrides = {}) {
  const map = {
    APP_ENV: 'production',
    APP_DEBUG: 'false',
    DB_PORT: '3306'
  };
  if (overrides.appUrl) map.APP_URL = overrides.appUrl;
  if (overrides.dbHost) map.DB_HOST = overrides.dbHost;
  if (overrides.dbName) map.DB_DATABASE = overrides.dbName;
  if (overrides.dbUser) map.DB_USERNAME = overrides.dbUser;
  if (overrides.dbPass !== undefined) map.DB_PASSWORD = overrides.dbPass;

  const seen = new Set();
  const lines = String(rawText || '').split(/\r?\n/).map(line => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return line;
    const eq = line.indexOf('=');
    if (eq <= 0) return line;
    const key = line.slice(0, eq).trim();
    if (Object.hasOwn(map, key)) {
      seen.add(key);
      return `${key}=${formatEnvValue(map[key])}`;
    }
    return line;
  });

  for (const [key, val] of Object.entries(map)) {
    if (!seen.has(key)) {
      lines.push(`${key}=${formatEnvValue(val)}`);
    }
  }
  return lines.join('\n');
}

function collectUploadFiles(projectDir, options = {}) {
  const includeVendor = Boolean(options.includeVendor);
  const files = [];
  let totalBytes = 0;

  function walk(dir, relPrefix) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (DEFAULT_EXCLUDES.has(entry.name)) continue;
      if (!includeVendor && entry.name === 'vendor' && relPrefix === '') continue;
      const full = path.join(dir, entry.name);
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(full, rel);
      } else if (entry.isFile()) {
        if (rel.startsWith('storage/logs/') && entry.name.endsWith('.log')) continue;
        const size = fs.statSync(full).size;
        totalBytes += size;
        files.push({ localPath: full, relativePosix: rel, size });
      }
    }
  }

  if (!fs.existsSync(projectDir)) throw new Error('Không tìm thấy thư mục dự án.');
  walk(projectDir, '');
  return { files, totalBytes };
}

async function testFtpConnection(ftpConfig) {
  const client = new FtpClient(ftpConfig);
  try {
    await client.connect();
    if (ftpConfig.remotePath) {
      await client.ensureDir(ftpConfig.remotePath);
    }
    return { ok: true, message: `Kết nối FTP thành công tới ${ftpConfig.host}:${ftpConfig.port || 21}` };
  } finally {
    await client.close();
  }
}

function sanitizeSqlLine(line) {
  let out = String(line || '').replace(/^\uFEFF/, '');
  if (/^\/\*!999999\\-.*?\*\/;?\s*$/.test(out)) return null;
  if (/^\s*CREATE\s+DATABASE\b[^;]*;\s*$/i.test(out)) return null;
  if (/^\s*USE\s+`?[^`;\s]+`?\s*;\s*$/i.test(out)) return null;
  out = out.replace(/\s*\/\*!\d+\s+DEFINER\s*=\s*`[^`]+`@`[^`]+`\s*\*\//gi, '');
  out = out.replace(/\bDEFINER\s*=\s*`[^`]+`@`[^`]+`\s*/gi, '');
  out = out.replace(/utf8mb4_0900_ai_ci/gi, 'utf8mb4_unicode_ci');
  return out;
}

function sanitizeSqlForRemoteImport(rawSql) {
  let sql = String(rawSql || '').replace(/^\uFEFF/, '');
  sql = sql.replace(/^\/\*!999999\\-.*?\*\/;?\s*$/gm, '');
  sql = sql.replace(/^\s*CREATE\s+DATABASE\b[^;]*;\s*$/gim, '');
  sql = sql.replace(/^\s*USE\s+`?[^`;\s]+`?\s*;\s*$/gim, '');
  sql = sql.replace(/\s*\/\*!\d+\s+DEFINER\s*=\s*`[^`]+`@`[^`]+`\s*\*\//gi, '');
  sql = sql.replace(/\bDEFINER\s*=\s*`[^`]+`@`[^`]+`\s*/gi, '');
  sql = sql.replace(/utf8mb4_0900_ai_ci/gi, 'utf8mb4_unicode_ci');
  return `SET NAMES utf8mb4;\nSET FOREIGN_KEY_CHECKS = 0;\n${sql.trim()}\nSET FOREIGN_KEY_CHECKS = 1;\n`;
}

async function sanitizeSqlFileStream(sourcePath, destinationPath) {
  const input = fs.createReadStream(sourcePath, { encoding: 'utf8' });
  const output = fs.createWriteStream(destinationPath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  const writeLine = text => new Promise((resolve, reject) => {
    output.write(text, err => (err ? reject(err) : resolve()));
  });
  try {
    await writeLine('SET NAMES utf8mb4;\nSET FOREIGN_KEY_CHECKS = 0;\n');
    let wroteContent = false;
    for await (const rawLine of rl) {
      const cleaned = sanitizeSqlLine(rawLine);
      if (cleaned === null) continue;
      if (!wroteContent && !cleaned.trim()) continue;
      wroteContent = true;
      await writeLine(`${cleaned}\n`);
    }
    await writeLine('SET FOREIGN_KEY_CHECKS = 1;\n');
    await new Promise((resolve, reject) => {
      output.once('finish', resolve);
      output.once('error', reject);
      output.end();
    });
  } catch (error) {
    rl.close();
    input.destroy();
    output.destroy();
    throw error;
  }
  return destinationPath;
}

function buildRemoteImporterPhp(token, sqlFilename, cleanTables = false) {
  const safeToken = String(token).replace(/'/g, '');
  const safeSql = String(sqlFilename).replace(/'/g, '');
  const cleanFlag = cleanTables ? 'true' : 'false';
  return [
    '<?php',
    '@set_time_limit(0);',
    "@ini_set('memory_limit', '512M');",
    "header('Content-Type: application/json; charset=utf-8');",
    `$expectedToken = '${safeToken}';`,
    `$sqlFilename = '${safeSql}';`,
    `$cleanTables = ${cleanFlag};`,
    '$sqlFile = __DIR__ . DIRECTORY_SEPARATOR . $sqlFilename;',
    "if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {",
    '  http_response_code(405);',
    '  echo json_encode(["ok" => false, "error" => "Method not allowed"]);',
    '  exit;',
    '}',
    "$providedToken = $_SERVER['HTTP_X_MYSTACK_TOKEN'] ?? ($_POST['token'] ?? '');",
    'if (!is_string($providedToken) || !hash_equals($expectedToken, $providedToken)) {',
    '  http_response_code(403);',
    '  echo json_encode(["ok" => false, "error" => "Forbidden"]);',
    '  exit;',
    '}',
    '$executed = 0;',
    '$dropped = 0;',
    '$db = null;',
    'try {',
    "  $host = trim((string)($_POST['db_host'] ?? 'localhost')) ?: 'localhost';",
    "  $port = (int)($_POST['db_port'] ?? 3306);",
    "  if ($port < 1 || $port > 65535) { $port = 3306; }",
    "  $name = trim((string)($_POST['db_name'] ?? ''));",
    "  $user = trim((string)($_POST['db_user'] ?? ''));",
    "  $pass = (string)($_POST['db_pass'] ?? '');",
    "  if ($name === '' || $user === '') {",
    "    throw new RuntimeException('Missing remote database credentials.');",
    '  }',
    '  if (!is_file($sqlFile)) {',
    "    throw new RuntimeException('SQL file not found on host.');",
    '  }',
    '  mysqli_report(MYSQLI_REPORT_OFF);',
    '  $db = @new mysqli($host, $user, $pass, $name, $port);',
    '  if ($db->connect_errno) {',
    '    throw new RuntimeException($db->connect_error);',
    '  }',
    "  $db->set_charset('utf8mb4');",
    "  $db->query('SET FOREIGN_KEY_CHECKS = 0');",
    '  if ($cleanTables) {',
    "    $tblRes = $db->query('SHOW TABLES');",
    '    if ($tblRes) {',
    '      while ($row = $tblRes->fetch_array()) {',
    "        $tbl = str_replace('`', '``', (string)$row[0]);",
    '        if ($db->query("DROP TABLE IF EXISTS `{$tbl}`")) {',
    '          $dropped++;',
    '        }',
    '      }',
    '      $tblRes->free();',
    '    }',
    '  }',
    "  $fh = fopen($sqlFile, 'rb');",
    '  if (!$fh) {',
    "    throw new RuntimeException('Unable to open SQL file.');",
    '  }',
    "  $stmt = '';",
    '  $inSingle = false;',
    '  $inDouble = false;',
    '  $inBacktick = false;',
    '  $inBlockComment = false;',
    '  while (($line = fgets($fh)) !== false) {',
    '    $len = strlen($line);',
    '    $i = 0;',
    '    while ($i < $len) {',
    '      $ch = $line[$i];',
    '      $next = $i + 1 < $len ? $line[$i + 1] : "";',
    '      if ($inBlockComment) {',
    "        if ($ch === '*' && $next === '/') {",
    '          $inBlockComment = false;',
    '          $i += 2;',
    '          continue;',
    '        }',
    '        $i++;',
    '        continue;',
    '      }',
    '      if (!$inSingle && !$inDouble && !$inBacktick) {',
    "        if ($ch === '#' || ($ch === '-' && $next === '-' && ($i + 2 >= $len || $line[$i + 2] === ' ' || $line[$i + 2] === \"\\t\" || $line[$i + 2] === \"\\r\" || $line[$i + 2] === \"\\n\"))) {",
    '          break;',
    '        }',
    "        if ($ch === '/' && $next === '*') {",
    "          if ($i + 2 < $len && $line[$i + 2] === '!') {",
    '            $stmt .= $ch;',
    '            $i++;',
    '            continue;',
    '          }',
    '          $inBlockComment = true;',
    '          $i += 2;',
    '          continue;',
    '        }',
    '      }',
    "      if ($ch === '\\\\' && ($inSingle || $inDouble)) {",
    '        $stmt .= $ch . $next;',
    '        $i += 2;',
    '        continue;',
    '      }',
    "      if ($ch === \"'\" && !$inDouble && !$inBacktick) { $inSingle = !$inSingle; }",
    "      elseif ($ch === '\"' && !$inSingle && !$inBacktick) { $inDouble = !$inDouble; }",
    "      elseif ($ch === '`' && !$inSingle && !$inDouble) { $inBacktick = !$inBacktick; }",
    "      if ($ch === ';' && !$inSingle && !$inDouble && !$inBacktick) {",
    '        $trimmed = trim($stmt);',
    "        $stmt = '';",
    "        if ($trimmed !== '') {",
    '          if (!$db->query($trimmed)) {',
    '            fclose($fh);',
    '            throw new RuntimeException($db->error ?: "SQL query failed");',
    '          }',
    '          $executed++;',
    '        }',
    '        $i++;',
    '        continue;',
    '      }',
    '      $stmt .= $ch;',
    '      $i++;',
    '    }',
    '    if ($stmt !== "") { $stmt .= "\\n"; }',
    '  }',
    '  fclose($fh);',
    '  $tail = trim($stmt);',
    "  if ($tail !== '') {",
    '    if (!$db->query($tail)) {',
    '      throw new RuntimeException($db->error ?: "SQL query failed");',
    '    }',
    '    $executed++;',
    '  }',
    "  $db->query('SET FOREIGN_KEY_CHECKS = 1');",
    '  echo json_encode(["ok" => true, "statements" => $executed, "droppedTables" => $dropped]);',
    '} catch (Throwable $e) {',
    '  http_response_code(500);',
    '  echo json_encode(["ok" => false, "error" => $e->getMessage(), "statements" => $executed, "droppedTables" => $dropped]);',
    '} finally {',
    '  if ($db instanceof mysqli) { @$db->close(); }',
    '  if (is_file($sqlFile)) { @unlink($sqlFile); }',
    '  @unlink(__FILE__);',
    '}'
  ].join('\n');
}

function resolveImportMethod(importMode, demoUrl, dbHost) {
  if (importMode === 'direct_mysql') return 'direct_mysql';
  if (importMode === 'php_bridge') return 'php_bridge';
  if (typeof demoUrl === 'string' && demoUrl.trim()) return 'php_bridge';
  const host = String(dbHost || '').trim().toLowerCase();
  if (host && host !== 'localhost' && host !== '127.0.0.1') return 'direct_mysql';
  return 'php_bridge';
}

function runClientSql(clientExe, conn, database, sqlInput, sqlFilePath = '') {
  return new Promise((resolve, reject) => {
    const args = [
      '--no-defaults',
      '--protocol=TCP',
      '--default-character-set=utf8mb4',
      `--host=${conn.host}`,
      `--port=${conn.port}`,
      `--user=${conn.user}`,
      database
    ];
    const env = { ...process.env };
    if (conn.pass) env.MYSQL_PWD = conn.pass;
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
    if (sqlFilePath) {
      fs.createReadStream(sqlFilePath).once('error', fail).pipe(child.stdin).once('error', fail);
    } else {
      child.stdin.end(sqlInput, 'utf8');
    }
  });
}

async function importSqlDirectMySql({ clientExe, dbConfig, sanitizedSql = '', sanitizedSqlFile = '', cleanTables = false }) {
  if (!clientExe) throw new Error('Không tìm thấy mysql/mariadb client để kết nối trực tiếp.');
  const host = String(dbConfig?.host || '').trim();
  const name = String(dbConfig?.name || '').trim();
  const user = String(dbConfig?.user || '').trim();
  const port = Number(dbConfig?.port) || 3306;
  const pass = String(dbConfig?.pass ?? '');
  if (!host || !name || !user) {
    throw new Error('Thiếu thông tin DB Host / DB Name / DB User để nhập trực tiếp.');
  }
  if (/[\r\n\0]/.test(host) || /[\r\n\0]/.test(user)) {
    throw new Error('Thông tin kết nối database host demo không hợp lệ.');
  }

  let droppedTables = 0;
  if (cleanTables) {
    const tablesRaw = await runClientSql(clientExe, { host, port, user, pass }, name, 'SET SESSION group_concat_max_len = 1048576; SHOW TABLES;');
    const tables = tablesRaw.split(/\r?\n/).map(t => t.trim()).filter(Boolean);
    if (tables.length) {
      const drops = tables.map(t => `DROP TABLE IF EXISTS \`${t.replace(/`/g, '``')}\`;`).join('\n');
      await runClientSql(clientExe, { host, port, user, pass }, name, `SET FOREIGN_KEY_CHECKS = 0;\n${drops}\nSET FOREIGN_KEY_CHECKS = 1;\n`);
      droppedTables = tables.length;
    }
  }

  await runClientSql(clientExe, { host, port, user, pass }, name, sanitizedSql, sanitizedSqlFile);
  return { method: 'direct_mysql', statements: 0, droppedTables };
}

async function importRemoteDatabase({
  client,
  remoteBase,
  hasPublicDir = false,
  demoUrl = '',
  dbConfig = {},
  sanitizedSql = '',
  sanitizedSqlFile = '',
  importMode = 'auto',
  cleanTables = false,
  clientExe = '',
  onProgress
}) {
  const name = String(dbConfig?.name || '').trim();
  const user = String(dbConfig?.user || '').trim();
  if (!name || !user) {
    throw new Error('Vui lòng nhập đầy đủ DB Name và DB User của Host Demo để tự động nhập SQL.');
  }

  const method = resolveImportMethod(importMode, demoUrl, dbConfig?.host);
  if (method === 'direct_mysql') {
    onProgress?.({ stage: 'import_db', message: `Đang nhập SQL trực tiếp tới ${dbConfig.host}:${dbConfig.port || 3306}…`, percent: 95 });
    return importSqlDirectMySql({ clientExe, dbConfig, sanitizedSql, sanitizedSqlFile, cleanTables });
  }

  const cleanUrl = String(demoUrl || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(cleanUrl)) {
    throw new Error('Để nhập SQL tự động qua PHP Bridge, vui lòng nhập URL Demo hợp lệ (http:// hoặc https://).');
  }

  const id = crypto.randomBytes(8).toString('hex');
  const token = crypto.randomBytes(24).toString('hex');
  const sqlName = `_mystack_sql_${id}.sql`;
  const phpName = `_mystack_imp_${id}.php`;
  const candidates = [remoteBase];
  if (hasPublicDir) candidates.push(path.posix.join(remoteBase, 'public'));

  const uploadedTemps = [];
  try {
    for (let i = 0; i < candidates.length; i += 1) {
      const dir = candidates[i];
      const remoteSql = path.posix.join(dir, sqlName);
      const remotePhp = path.posix.join(dir, phpName);

      onProgress?.({ stage: 'import_db', message: `Đang tải bridge & file SQL lên ${dir}…`, percent: 92 });
      if (sanitizedSqlFile) {
        await client.uploadFile(sanitizedSqlFile, remoteSql);
      } else {
        await client.uploadBuffer(Buffer.from(sanitizedSql, 'utf8'), remoteSql);
      }
      uploadedTemps.push(remoteSql);
      await client.uploadBuffer(Buffer.from(buildRemoteImporterPhp(token, sqlName, cleanTables), 'utf8'), remotePhp);
      uploadedTemps.push(remotePhp);

      const endpoint = `${cleanUrl}/${phpName}`;
      onProgress?.({ stage: 'import_db', message: `Đang thực thi nhập SQL trên ${cleanUrl}…`, percent: 96 });
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'X-MyStack-Token': token,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({
          token,
          db_host: dbConfig.host || 'localhost',
          db_port: String(dbConfig.port || 3306),
          db_name: name,
          db_user: user,
          db_pass: dbConfig.pass || ''
        })
      });

      if (res.status === 404 && i < candidates.length - 1) {
        try { await client.deleteFile(remoteSql); } catch {}
        try { await client.deleteFile(remotePhp); } catch {}
        continue;
      }

      const rawText = await res.text();
      let parsed = null;
      try { parsed = JSON.parse(rawText); } catch {}
      if (!res.ok || !parsed || !parsed.ok) {
        const reason = parsed?.error || `HTTP ${res.status}: ${rawText.slice(0, 200)}`;
        throw new Error(`Nhập SQL trên host thất bại: ${reason}`);
      }

      return {
        method: 'php_bridge',
        statements: Number(parsed.statements) || 0,
        droppedTables: Number(parsed.droppedTables) || 0
      };
    }
    throw new Error('Không thể gọi bridge nhập SQL trên URL Demo.');
  } finally {
    for (const tempFile of uploadedTemps) {
      try { await client.deleteFile(tempFile); } catch {}
    }
  }
}

async function exportAndSanitizeSql(databaseApi, localDbName, destFile) {
  const rawFile = await databaseApi.backup(localDbName, destFile);
  const tempSanitized = `${rawFile}.sanitized`;
  try {
    await sanitizeSqlFileStream(rawFile, tempSanitized);
    fs.renameSync(tempSanitized, rawFile);
  } finally {
    fs.rmSync(tempSanitized, { force: true });
  }
  return rawFile;
}

async function deployProject({ projectDir, ftpConfig, dbConfig, options = {}, databaseApi, backupsDir, clientExe = '', onProgress }) {
  const startedAt = Date.now();
  const remoteBase = path.posix.normalize('/' + String(ftpConfig.remotePath || '/public_html').replace(/\\/g, '/')).replace(/\/+$/, '') || '/';
  let exportedSqlFile = '';
  let remoteSqlPath = '';
  let dbImportResult = null;

  if (options.exportDb && options.localDbName) {
    onProgress?.({ stage: 'export_db', message: `Đang export database ${options.localDbName}…`, percent: 5 });
    const sqlName = backupFilename(options.localDbName);
    const destFile = path.join(backupsDir, sqlName);
    exportedSqlFile = await exportAndSanitizeSql(databaseApi, options.localDbName, destFile);
  }

  onProgress?.({ stage: 'scan', message: 'Đang quét danh sách tệp dự án…', percent: 10 });
  const { files, totalBytes } = collectUploadFiles(projectDir, { includeVendor: options.includeVendor });
  const shouldUploadSqlOnly = Boolean(exportedSqlFile && !options.autoImportDb && options.uploadSql !== false);
  const totalFiles = files.length + (shouldUploadSqlOnly ? 1 : 0);

  const client = new FtpClient(ftpConfig);
  let uploadedFiles = 0;
  let uploadedBytes = 0;

  try {
    onProgress?.({ stage: 'connect', message: `Đang kết nối FTP ${ftpConfig.host}…`, percent: 12 });
    await client.connect();
    await client.ensureDir(remoteBase);

    for (const file of files) {
      const remoteFile = path.posix.join(remoteBase, file.relativePosix);
      if (options.autoConfigEnv && file.relativePosix === '.env') {
        const rawEnv = fs.readFileSync(file.localPath, 'utf8');
        const transformed = transformEnvContent(rawEnv, {
          appUrl: ftpConfig.demoUrl || '',
          dbHost: dbConfig?.host || 'localhost',
          dbName: dbConfig?.name || '',
          dbUser: dbConfig?.user || '',
          dbPass: dbConfig?.pass ?? ''
        });
        await client.uploadBuffer(Buffer.from(transformed, 'utf8'), remoteFile);
      } else {
        await client.uploadFile(file.localPath, remoteFile);
      }
      uploadedFiles += 1;
      uploadedBytes += file.size;
      const pct = totalFiles ? Math.min(90, 15 + Math.round((uploadedFiles / totalFiles) * 75)) : 90;
      onProgress?.({
        stage: 'upload',
        message: `Đang đẩy (${uploadedFiles}/${totalFiles}): ${file.relativePosix}`,
        uploadedFiles,
        totalFiles,
        currentFile: file.relativePosix,
        percent: pct
      });
    }

    if (exportedSqlFile && options.autoImportDb) {
      const hasPublicDir = fs.existsSync(path.join(projectDir, 'public', 'index.php'));
      dbImportResult = await importRemoteDatabase({
        client,
        remoteBase,
        hasPublicDir,
        demoUrl: ftpConfig.demoUrl || '',
        dbConfig,
        sanitizedSqlFile: exportedSqlFile,
        importMode: options.importMode || 'auto',
        cleanTables: Boolean(options.cleanTables),
        clientExe,
        onProgress
      });
    } else if (shouldUploadSqlOnly) {
      const sqlBase = path.basename(exportedSqlFile);
      remoteSqlPath = path.posix.join(remoteBase, sqlBase);
      onProgress?.({
        stage: 'upload_sql',
        message: `Đang đẩy file SQL: ${sqlBase}`,
        uploadedFiles,
        totalFiles,
        percent: 97
      });
      await client.uploadFile(exportedSqlFile, remoteSqlPath);
      uploadedFiles += 1;
    }

    onProgress?.({ stage: 'done', message: 'Hoàn tất đẩy dự án & dữ liệu lên Host Demo!', percent: 100 });
    return {
      uploadedFiles,
      totalFiles,
      totalBytes,
      exportedSqlFile,
      remoteSqlPath,
      dbImportResult,
      demoUrl: ftpConfig.demoUrl || '',
      durationMs: Date.now() - startedAt
    };
  } finally {
    await client.close();
  }
}

async function syncDatabaseToHost({ projectDir = '', ftpConfig = {}, dbConfig = {}, options = {}, databaseApi, backupsDir, clientExe = '', onProgress }) {
  const startedAt = Date.now();
  if (!options.localDbName) {
    throw new Error('Vui lòng chọn Database Local cần xuất.');
  }
  if (!dbConfig?.name || !dbConfig?.user) {
    throw new Error('Vui lòng nhập đầy đủ DB Name và DB User của Host Demo.');
  }

  onProgress?.({ stage: 'export_db', message: `Đang xuất & chuẩn hóa database local ${options.localDbName}…`, percent: 25 });
  const sqlName = backupFilename(options.localDbName);
  const destFile = path.join(backupsDir, sqlName);
  const exportedSqlFile = await exportAndSanitizeSql(databaseApi, options.localDbName, destFile);

  const method = resolveImportMethod(options.importMode || 'auto', ftpConfig.demoUrl || '', dbConfig.host);
  if (method === 'direct_mysql') {
    const dbImportResult = await importRemoteDatabase({
      client: null,
      remoteBase: '/',
      demoUrl: ftpConfig.demoUrl || '',
      dbConfig,
      sanitizedSqlFile: exportedSqlFile,
      importMode: 'direct_mysql',
      cleanTables: Boolean(options.cleanTables),
      clientExe,
      onProgress
    });
    onProgress?.({ stage: 'done', message: 'Hoàn tất xuất & nhập dữ liệu lên Host Demo!', percent: 100 });
    return {
      exportedSqlFile,
      dbImportResult,
      demoUrl: ftpConfig.demoUrl || '',
      durationMs: Date.now() - startedAt
    };
  }

  const remoteBase = path.posix.normalize('/' + String(ftpConfig.remotePath || '/public_html').replace(/\\/g, '/')).replace(/\/+$/, '') || '/';
  const hasPublicDir = Boolean(projectDir && fs.existsSync(path.join(projectDir, 'public', 'index.php')));
  const client = new FtpClient(ftpConfig);
  try {
    onProgress?.({ stage: 'connect', message: `Đang kết nối FTP ${ftpConfig.host}…`, percent: 55 });
    await client.connect();
    await client.ensureDir(remoteBase);
    const dbImportResult = await importRemoteDatabase({
      client,
      remoteBase,
      hasPublicDir,
      demoUrl: ftpConfig.demoUrl || '',
      dbConfig,
      sanitizedSqlFile: exportedSqlFile,
      importMode: options.importMode || 'auto',
      cleanTables: Boolean(options.cleanTables),
      clientExe,
      onProgress
    });
    onProgress?.({ stage: 'done', message: 'Hoàn tất xuất & nhập dữ liệu lên Host Demo!', percent: 100 });
    return {
      exportedSqlFile,
      dbImportResult,
      demoUrl: ftpConfig.demoUrl || '',
      durationMs: Date.now() - startedAt
    };
  } finally {
    await client.close();
  }
}

module.exports = {
  loadProfiles,
  upsertProfile,
  removeProfile,
  parseEnvValues,
  readProjectDeployMeta,
  transformEnvContent,
  collectUploadFiles,
  testFtpConnection,
  sanitizeSqlForRemoteImport,
  sanitizeSqlFileStream,
  buildRemoteImporterPhp,
  resolveImportMethod,
  deployProject,
  syncDatabaseToHost
};
