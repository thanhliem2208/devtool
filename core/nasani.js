const fs = require('node:fs');
const path = require('node:path');
const { getDirectorySizeSafe } = require('./telemetry');
const { parseEnvMap, readProjectEnv, writeProjectEnv } = require('./projects');
const { renderEnv } = require('./scaffold');
const { escapeSqlString } = require('./database');

function inspectProject(directory) {
  if (!directory || !fs.existsSync(directory)) {
    throw new Error('Không tìm thấy thư mục dự án.');
  }
  const envData = readProjectEnv(directory);
  const env = envData.parsed;
  const appConfigPath = path.join(directory, 'config', 'app.php');
  let activeLangs = [];
  let hasNasaniCore = false;
  let coreMarker = '';
  if (fs.existsSync(appConfigPath)) {
    try {
      const txt = fs.readFileSync(appConfigPath, 'utf8');
      hasNasaniCore = /NASANICORE|nasani/i.test(txt);
      const langsMatch = txt.match(/'langs'\s*=>\s*\[([\s\S]*?)\]/);
      if (langsMatch) {
        const cleanBody = langsMatch[1].replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
        for (const m of cleanBody.matchAll(/'([a-z]{2,5})'\s*=>/g)) {
          activeLangs.push(m[1]);
        }
      }
      const verMatch = txt.match(/'version'\s*=>\s*['"]([^'"]+)['"]/);
      if (verMatch) coreMarker = verMatch[1];
    } catch {}
  }
  const configDir = path.join(directory, 'config');
  const typeConfigs = fs.existsSync(configDir)
    ? fs.readdirSync(configDir).filter(f => /^type-.*\.php$/i.test(f)).sort()
    : [];
  const thumbsDir = path.join(directory, 'thumbs');
  const cachesDir = path.join(directory, 'caches');
  const uploadDir = path.join(directory, 'upload');
  const hasUpload = fs.existsSync(uploadDir);
  const hasThumbs = fs.existsSync(thumbsDir);
  const thumbSubfolders = hasThumbs
    ? fs.readdirSync(thumbsDir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name)
    : [];
  return {
    directory,
    isNasani: hasNasaniCore || typeConfigs.length > 0,
    coreVersion: coreMarker || (hasNasaniCore ? 'NASANICORE' : ''),
    activeLangs,
    typeConfigs,
    hasEnv: envData.exists,
    env,
    hasUpload,
    hasThumbs,
    thumbSubfolders,
    sizes: {
      thumbsBytes: hasThumbs ? getDirectorySizeSafe(thumbsDir, 10000) : 0,
      cachesBytes: fs.existsSync(cachesDir) ? getDirectorySizeSafe(cachesDir, 10000) : 0,
      uploadBytes: hasUpload ? getDirectorySizeSafe(uploadDir, 15000) : 0
    }
  };
}

function clearThumbs(directory, subfolder = '') {
  if (!directory || !fs.existsSync(directory)) throw new Error('Không tìm thấy thư mục dự án.');
  const base = path.join(directory, 'thumbs');
  if (!fs.existsSync(base)) return { removedFiles: 0, target: 'thumbs' };
  const cleanSub = String(subfolder || '').trim();
  let target = base;
  if (cleanSub) {
    target = path.resolve(base, cleanSub);
    const rel = path.relative(base, target);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error('Thư mục con thumbs không hợp lệ.');
    }
  }
  if (!fs.existsSync(target)) return { removedFiles: 0, target: cleanSub || 'thumbs' };
  let removedFiles = 0;
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    if (entry.name === '.htaccess' || entry.name === '.gitkeep' || entry.name === 'index.html') continue;
    fs.rmSync(path.join(target, entry.name), { recursive: true, force: true });
    removedFiles += 1;
  }
  return { removedFiles, target: cleanSub || 'thumbs' };
}

function switchDomain(directory, { mode = 'vhost', url = '', sitePath = '/' } = {}) {
  const envData = readProjectEnv(directory);
  let targetUrl = String(url || '').trim();
  let targetPath = String(sitePath || '/').trim() || '/';
  if (!targetPath.startsWith('/')) targetPath = `/${targetPath}`;
  if (!targetPath.endsWith('/')) targetPath = `${targetPath}/`;
  if (mode === 'localhost' && !targetUrl) {
    targetUrl = 'http://localhost${SITE_PATH}';
  }
  if (!targetUrl) throw new Error('Vui lòng nhập URL đích.');
  const cleanAppUrl = targetUrl.includes('${SITE_PATH}') ? targetUrl : `${targetUrl.replace(/\/+$/, '')}\${SITE_PATH}`;
  const updated = renderEnv(envData.content, {
    sitePath: targetPath,
    appUrl: cleanAppUrl
  });
  return writeProjectEnv(directory, updated);
}

function listTypeConfigs(directory) {
  const configDir = path.join(directory, 'config');
  if (!fs.existsSync(configDir)) return [];
  return fs.readdirSync(configDir, { withFileTypes: true })
    .filter(e => e.isFile() && /^type-.*\.php$/i.test(e.name))
    .map(e => {
      const full = path.join(configDir, e.name);
      const stat = fs.statSync(full);
      return { name: e.name, path: full, sizeBytes: stat.size, modifiedAt: stat.mtime.toISOString() };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function resolveTypeConfigPath(directory, name) {
  const clean = String(name || '').trim();
  if (!/^type-[a-z0-9_-]+\.php$/i.test(clean)) throw new Error('Tên file cấu hình type-*.php không hợp lệ.');
  return path.join(directory, 'config', clean);
}

function readTypeConfig(directory, name) {
  const full = resolveTypeConfigPath(directory, name);
  if (!fs.existsSync(full)) throw new Error(`Không tìm thấy file ${name}.`);
  return { name, path: full, content: fs.readFileSync(full, 'utf8'), hasBackup: fs.existsSync(`${full}.bak`) };
}

function writeTypeConfig(directory, name, content) {
  const full = resolveTypeConfigPath(directory, name);
  if (typeof content !== 'string') throw new Error('Nội dung không hợp lệ.');
  if (fs.existsSync(full)) fs.copyFileSync(full, `${full}.bak`);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  return { name, path: full, savedAt: new Date().toISOString() };
}

function parseTypeKeysFromPhp(phpContent) {
  const keys = [];
  const cleaned = String(phpContent || '').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of cleaned.matchAll(/^\s*'([a-z0-9_-]+)'\s*=>\s*\[/gm)) {
    if (!keys.includes(m[1])) keys.push(m[1]);
  }
  return keys;
}

function parseTypePhotoKinds(directory) {
  const map = {};
  const candidates = [
    path.join(directory, 'config', 'type-photo.php'),
    path.join(directory, 'config', 'type-photos.php')
  ];
  const file = candidates.find(f => fs.existsSync(f));
  if (!file) return map;
  const raw = fs.readFileSync(file, 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const blockRe = /'([a-z0-9_-]+)'\s*=>\s*\[([\s\S]*?)\n\s*\],?/g;
  for (const m of raw.matchAll(blockRe)) {
    const typeName = m[1];
    const body = m[2];
    const kindMatch = body.match(/'kind'\s*=>\s*'([a-z]+)'/);
    if (kindMatch) {
      map[typeName] = kindMatch[1];
    } else if (/'images_photo'\s*=>\s*true/.test(body) || /'title_main'\s*=>/.test(body)) {
      map[typeName] = 'static';
    }
  }
  return map;
}

function walkUploadFiles(uploadDir, baseDir = uploadDir, out = []) {
  if (!fs.existsSync(uploadDir)) return out;
  for (const entry of fs.readdirSync(uploadDir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'index.html') continue;
    const full = path.join(uploadDir, entry.name);
    let lstat;
    try { lstat = fs.lstatSync(full); } catch { continue; }
    if (lstat.isSymbolicLink()) continue;
    if (lstat.isDirectory()) {
      walkUploadFiles(full, baseDir, out);
    } else if (lstat.isFile()) {
      const rel = path.relative(baseDir, full).replaceAll('\\', '/');
      out.push({ path: rel, sizeBytes: lstat.size });
    }
  }
  return out;
}

async function safeRows(dbApi, dbName, sql) {
  try {
    const res = await dbApi.executeQuery(dbName, sql, { allowWrite: false, limit: 1000 });
    return res.rows.map(row => {
      const obj = {};
      res.columns.forEach((col, i) => { obj[col] = row[i] ?? ''; });
      return obj;
    });
  } catch {
    return null;
  }
}

async function validateProject({ directory, dbApi = null, dbName = '', phpHealth = null }) {
  const checks = [];
  let unusedUploads = [];
  const envData = readProjectEnv(directory);
  const env = envData.parsed || parseEnvMap(envData.content);
  const requiredEnvKeys = ['APP_URL', 'SITE_PATH', 'DB_DATABASE', 'DB_HOST'];
  const missingEnvKeys = requiredEnvKeys.filter(k => !String(env[k] || '').trim());
  checks.push({
    id: 'env',
    category: 'Môi trường',
    severity: !envData.exists ? 'error' : (missingEnvKeys.length ? 'warn' : 'ok'),
    title: 'Kiểm tra tệp .env',
    detail: !envData.exists
      ? 'Chưa có tệp .env trong dự án.'
      : (missingEnvKeys.length ? `Thiếu khóa: ${missingEnvKeys.join(', ')}` : 'Đủ các biến môi trường bắt buộc.'),
    fixable: false,
    items: missingEnvKeys
  });

  const uploadDir = path.join(directory, 'upload');
  const hasUpload = fs.existsSync(uploadDir);
  checks.push({
    id: 'upload-dir',
    category: 'Cấu trúc',
    severity: hasUpload ? 'ok' : 'warn',
    title: 'Thư mục upload/',
    detail: hasUpload ? 'Thư mục upload/ sẵn sàng.' : 'Chưa tìm thấy thư mục upload/.',
    fixable: false,
    items: []
  });

  if (phpHealth) {
    checks.push({
      id: 'php-health',
      category: 'PHP',
      severity: phpHealth.ok ? 'ok' : 'error',
      title: 'Kiểm tra PHP runtime',
      detail: phpHealth.detail || (phpHealth.ok ? 'PHP hợp lệ.' : 'PHP có cảnh báo.'),
      fixable: false,
      items: []
    });
  }

  const targetDb = dbName || env.DB_DATABASE || '';
  if (!dbApi || !targetDb) {
    checks.push({
      id: 'db-conn',
      category: 'Database',
      severity: 'warn',
      title: 'Kết nối Database',
      detail: !targetDb ? 'Chưa xác định DB_DATABASE.' : 'Máy chủ DB chưa chạy để quét chi tiết.',
      fixable: false,
      items: []
    });
  } else {
    let tables = [];
    try {
      tables = await dbApi.tables(targetDb);
      checks.push({
        id: 'db-conn',
        category: 'Database',
        severity: 'ok',
        title: 'Kết nối Database',
        detail: `Kết nối thành công ${targetDb} (${tables.length} bảng).`,
        fixable: false,
        items: []
      });
    } catch (err) {
      checks.push({
        id: 'db-conn',
        category: 'Database',
        severity: 'error',
        title: 'Kết nối Database',
        detail: `Không truy cập được ${targetDb}: ${err.message}`,
        fixable: false,
        items: []
      });
    }

    const tableSet = new Set(tables.map(t => t.toLowerCase()));
    const referencedPhotos = new Set();

    if (tableSet.has('table_slug')) {
      const badAct = await safeRows(dbApi, targetDb, "SELECT id, namevi, slugvi, act FROM table_slug WHERE act <> 'save'");
      if (badAct !== null) {
        checks.push({
          id: 'slug-act',
          category: 'NASANICORE',
          severity: badAct.length ? 'error' : 'ok',
          title: "table_slug.act = 'save'",
          detail: badAct.length ? `Phát hiện ${badAct.length} dòng có act khác 'save'.` : "Tất cả dòng table_slug đều có act = 'save'.",
          fixable: badAct.length > 0,
          fixId: 'fix_slug_act',
          items: badAct.map(r => `#${r.id} ${r.slugvi || r.namevi} (act='${r.act}')`)
        });
      }
      const badNs = await safeRows(dbApi, targetDb, "SELECT id, model, controller FROM table_slug WHERE (model LIKE 'NASANICORE%' AND model NOT LIKE '\\\\NASANICORE\\\\%') OR (controller LIKE 'NASANICORE%' AND controller NOT LIKE '\\\\NASANICORE\\\\%')");
      if (badNs !== null) {
        checks.push({
          id: 'slug-ns',
          category: 'NASANICORE',
          severity: badNs.length ? 'error' : 'ok',
          title: 'Dấu \\ trong namespace model/controller',
          detail: badNs.length ? `Phát hiện ${badNs.length} dòng bị mất dấu gạch chéo ngược \\ trong namespace.` : 'Namespace model/controller chuẩn xác.',
          fixable: badNs.length > 0,
          fixId: 'fix_slug_ns',
          items: badNs.map(r => `#${r.id}: ${r.model} | ${r.controller}`)
        });
      }
      const dupSlugs = await safeRows(dbApi, targetDb, "SELECT slugvi, COUNT(*) AS cnt FROM table_slug WHERE slugvi <> '' GROUP BY slugvi HAVING COUNT(*) > 1");
      if (dupSlugs !== null) {
        checks.push({
          id: 'slug-dup',
          category: 'SEO / Slug',
          severity: dupSlugs.length ? 'warn' : 'ok',
          title: 'Slug trùng lặp',
          detail: dupSlugs.length ? `Có ${dupSlugs.length} slug bị trùng trong table_slug.` : 'Không có slug trùng lặp.',
          fixable: false,
          items: dupSlugs.map(r => `${r.slugvi} (${r.cnt} lần)`)
        });
      }
    }

    if (tableSet.has('table_seo')) {
      const badSeoAct = await safeRows(dbApi, targetDb, "SELECT id, com, type, act FROM table_seo WHERE act <> 'save'");
      if (badSeoAct !== null) {
        checks.push({
          id: 'seo-act',
          category: 'NASANICORE',
          severity: badSeoAct.length ? 'error' : 'ok',
          title: "table_seo.act = 'save'",
          detail: badSeoAct.length ? `Phát hiện ${badSeoAct.length} dòng table_seo có act khác 'save'.` : "Tất cả dòng table_seo đều có act = 'save'.",
          fixable: badSeoAct.length > 0,
          fixId: 'fix_seo_act',
          items: badSeoAct.map(r => `#${r.id} ${r.com}/${r.type} (act='${r.act}')`)
        });
      }
      const emptySeo = await safeRows(dbApi, targetDb, "SELECT id, com, type FROM table_seo WHERE COALESCE(TRIM(titlevi), '') = ''");
      if (emptySeo !== null) {
        checks.push({
          id: 'seo-empty',
          category: 'SEO / Slug',
          severity: emptySeo.length ? 'warn' : 'ok',
          title: 'Dữ liệu SEO thiếu titlevi',
          detail: emptySeo.length ? `${emptySeo.length} bản ghi table_seo chưa có titlevi.` : 'Đủ tiêu đề SEO cơ bản.',
          fixable: false,
          items: emptySeo.map(r => `#${r.id} ${r.com}/${r.type}`)
        });
      }
    }

    const photoKinds = parseTypePhotoKinds(directory);
    if (tableSet.has('table_photo') && Object.keys(photoKinds).length) {
      const rows = await safeRows(dbApi, targetDb, 'SELECT id, type, com FROM table_photo');
      if (rows !== null) {
        const mismatches = [];
        for (const r of rows) {
          const kind = photoKinds[r.type];
          if (!kind) continue;
          const expectedCom = kind === 'album' ? 'photo-album' : 'photo-static';
          if (r.com !== expectedCom) {
            mismatches.push({ id: r.id, type: r.type, com: r.com, expectedCom });
          }
        }
        checks.push({
          id: 'photo-com',
          category: 'NASANICORE',
          severity: mismatches.length ? 'error' : 'ok',
          title: 'Khớp photo-album / photo-static theo kind',
          detail: mismatches.length ? `Phát hiện ${mismatches.length} dòng table_photo sai cột com.` : 'Cột com trong table_photo khớp cấu hình.',
          fixable: mismatches.length > 0,
          fixId: 'fix_photo_com',
          items: mismatches.map(m => `#${m.id} (${m.type}): '${m.com}' → '${m.expectedCom}'`),
          meta: mismatches
        });
      }
    }

    const imageIssues = [];
    const svgIssues = [];
    const bareIssues = [];
    const photoTables = ['table_photo', 'table_product', 'table_news', 'table_static'].filter(t => tableSet.has(t));
    for (const tbl of photoTables) {
      const rows = await safeRows(dbApi, targetDb, `SELECT id, photo FROM ${tbl} WHERE COALESCE(photo, '') <> ''`);
      if (!rows) continue;
      for (const r of rows) {
        const val = String(r.photo || '').trim().replace(/^\/+/, '');
        if (!val) continue;
        referencedPhotos.add(val.replaceAll('\\', '/'));
        if (!val.includes('/') && !val.includes('\\')) {
          bareIssues.push(`${tbl}#${r.id}: ${val}`);
        }
        if (/\.svg$/i.test(val)) {
          svgIssues.push(`${tbl}#${r.id}: ${val}`);
        }
        if (hasUpload && !fs.existsSync(path.join(uploadDir, val))) {
          imageIssues.push(`${tbl}#${r.id}: upload/${val}`);
        }
      }
    }
    checks.push({
      id: 'image-missing',
      category: 'Hình ảnh',
      severity: imageIssues.length ? 'error' : 'ok',
      title: 'Ảnh DB tồn tại trên upload/',
      detail: imageIssues.length ? `Thiếu ${imageIssues.length} file ảnh được tham chiếu trong DB.` : 'Mọi ảnh DB đều tồn tại trong upload/.',
      fixable: false,
      items: imageIssues.slice(0, 100)
    });
    checks.push({
      id: 'image-bare',
      category: 'Hình ảnh',
      severity: bareIssues.length ? 'warn' : 'ok',
      title: 'Đường dẫn ảnh có thư mục (không tên trần)',
      detail: bareIssues.length ? `${bareIssues.length} ảnh chỉ lưu tên file trần (sẽ lỗi thumbs).` : 'Đường dẫn cột photo đúng chuẩn.',
      fixable: false,
      items: bareIssues.slice(0, 100)
    });
    if (svgIssues.length) {
      checks.push({
        id: 'image-svg',
        category: 'Hình ảnh',
        severity: 'warn',
        title: 'File .svg trong cột photo DB',
        detail: `${svgIssues.length} bản ghi dùng .svg (nên dùng PNG/JPG để tạo thumbnail).`,
        fixable: false,
        items: svgIssues.slice(0, 50)
      });
    }

    const typeMismatchItems = [];
    const cfgPairs = [
      { tbl: 'table_product', file: 'type-products.php', alt: 'type-product.php' },
      { tbl: 'table_news', file: 'type-news.php', alt: '' },
      { tbl: 'table_static', file: 'type-static.php', alt: '' }
    ];
    for (const pair of cfgPairs) {
      if (!tableSet.has(pair.tbl)) continue;
      const cfgPath = [pair.file, pair.alt].filter(Boolean).map(f => path.join(directory, 'config', f)).find(f => fs.existsSync(f));
      if (!cfgPath) continue;
      const cfgKeys = new Set(parseTypeKeysFromPhp(fs.readFileSync(cfgPath, 'utf8')));
      if (!cfgKeys.size) continue;
      const rows = await safeRows(dbApi, targetDb, `SELECT DISTINCT type FROM ${pair.tbl} WHERE COALESCE(type, '') <> ''`);
      if (!rows) continue;
      for (const r of rows) {
        if (!cfgKeys.has(r.type)) {
          typeMismatchItems.push(`${pair.tbl}: '${r.type}' chưa có trong ${path.basename(cfgPath)}`);
        }
      }
    }
    if (typeMismatchItems.length || cfgPairs.some(p => tableSet.has(p.tbl))) {
      checks.push({
        id: 'type-sync',
        category: 'Cấu hình',
        severity: typeMismatchItems.length ? 'warn' : 'ok',
        title: 'Đồng bộ type với config/type-*.php',
        detail: typeMismatchItems.length ? `${typeMismatchItems.length} type trong DB chưa khai báo trong config.` : 'Dữ liệu type đồng bộ với config.',
        fixable: false,
        items: typeMismatchItems
      });
    }

    if (hasUpload) {
      const diskFiles = walkUploadFiles(uploadDir);
      unusedUploads = diskFiles.filter(f => !referencedPhotos.has(f.path));
    }
  }

  const errorCount = checks.filter(c => c.severity === 'error').length;
  const warnCount = checks.filter(c => c.severity === 'warn').length;
  const okCount = checks.filter(c => c.severity === 'ok').length;
  const score = checks.length ? Math.max(0, Math.round(((okCount + warnCount * 0.5) / checks.length) * 100)) : 100;

  return {
    checkedAt: new Date().toISOString(),
    directory,
    database: targetDb,
    score,
    summary: { total: checks.length, ok: okCount, warn: warnCount, error: errorCount },
    checks,
    unusedUploads
  };
}

function previewNasaniFixes(report) {
  const actions = [];
  for (const check of (report?.checks || [])) {
    if (!check.fixable || !check.fixId) continue;
    if (check.fixId === 'fix_slug_act') {
      actions.push({
        fixId: 'fix_slug_act',
        title: "Cập nhật table_slug.act = 'save'",
        sql: "UPDATE `table_slug` SET `act` = 'save' WHERE `act` <> 'save';"
      });
    }
    if (check.fixId === 'fix_slug_ns') {
      actions.push({
        fixId: 'fix_slug_ns',
        title: 'Khôi phục dấu \\ ở đầu namespace model & controller',
        sql: "UPDATE `table_slug` SET `model` = CONCAT('\\\\', `model`) WHERE `model` LIKE 'NASANICORE%'; UPDATE `table_slug` SET `controller` = CONCAT('\\\\', `controller`) WHERE `controller` LIKE 'NASANICORE%';"
      });
    }
    if (check.fixId === 'fix_seo_act') {
      actions.push({
        fixId: 'fix_seo_act',
        title: "Cập nhật table_seo.act = 'save'",
        sql: "UPDATE `table_seo` SET `act` = 'save' WHERE `act` <> 'save';"
      });
    }
    if (check.fixId === 'fix_photo_com' && Array.isArray(check.meta) && check.meta.length) {
      const statements = check.meta.map(m => `UPDATE \`table_photo\` SET \`com\` = '${escapeSqlString(m.expectedCom)}' WHERE \`id\` = ${Number(m.id)};`);
      actions.push({
        fixId: 'fix_photo_com',
        title: 'Sửa table_photo.com khớp cấu hình kind',
        sql: statements.join('\n')
      });
    }
  }
  return actions;
}

async function applyNasaniFixes({ directory, dbApi, dbName, fixIds = [], backupsDir }) {
  if (!dbApi || !dbName) throw new Error('Cần kết nối database đang chạy để sửa lỗi.');
  const report = await validateProject({ directory, dbApi, dbName });
  const preview = previewNasaniFixes(report);
  const selected = preview.filter(a => fixIds.includes(a.fixId));
  if (!selected.length) return { applied: [], backupFile: '' };

  let backupFile = '';
  if (backupsDir) {
    fs.mkdirSync(backupsDir, { recursive: true });
    backupFile = path.join(backupsDir, `pre-nasani-fix-${dbName}-${Date.now()}.sql`);
    await dbApi.backup(dbName, backupFile);
  }

  const applied = [];
  for (const act of selected) {
    await dbApi.executeQuery(dbName, act.sql, { allowWrite: true });
    applied.push(act.title);
  }
  return { applied, backupFile };
}

function cleanUnusedUploads(directory, files = []) {
  const uploadDir = path.join(directory, 'upload');
  if (!fs.existsSync(uploadDir)) throw new Error('Không tìm thấy thư mục upload/.');
  const realBase = fs.realpathSync(uploadDir);
  let removed = 0;
  let freedBytes = 0;
  for (const rel of files) {
    const cleanRel = String(rel || '').replace(/^\/+/, '');
    if (!cleanRel) continue;
    const target = path.resolve(realBase, cleanRel);
    const relative = path.relative(realBase, target);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) continue;
    if (!fs.existsSync(target)) continue;
    const stat = fs.statSync(target);
    if (!stat.isFile()) continue;
    fs.rmSync(target, { force: true });
    removed += 1;
    freedBytes += stat.size;
  }
  return { removed, freedBytes };
}

function formatValidationReport(report, format = 'markdown') {
  if (format === 'json') return JSON.stringify(report, null, 2);
  const lines = [
    `# Báo cáo kiểm tra NASANICORE`,
    `- Thời gian: ${report.checkedAt}`,
    `- Dự án: ${report.directory}`,
    `- Database: ${report.database || '(chưa xác định)'}`,
    `- Điểm chất lượng: ${report.score}/100 (${report.summary.ok} đạt, ${report.summary.warn} cảnh báo, ${report.summary.error} lỗi)`,
    ''
  ];
  for (const c of (report.checks || [])) {
    const badge = c.severity === 'ok' ? 'OK' : c.severity === 'warn' ? 'WARN' : 'ERROR';
    lines.push(`## [${badge}] ${c.title} (${c.category})`);
    lines.push(c.detail);
    if (c.items?.length) {
      lines.push('');
      for (const item of c.items.slice(0, 30)) lines.push(`- ${item}`);
    }
    lines.push('');
  }
  if (report.unusedUploads?.length) {
    lines.push(`## Ảnh có thể không sử dụng (${report.unusedUploads.length} file)`);
    for (const u of report.unusedUploads.slice(0, 30)) lines.push(`- upload/${u.path}`);
  }
  return lines.join('\n');
}

module.exports = {
  inspectProject,
  clearThumbs,
  switchDomain,
  listTypeConfigs,
  readTypeConfig,
  writeTypeConfig,
  parseTypePhotoKinds,
  validateProject,
  previewNasaniFixes,
  applyNasaniFixes,
  cleanUnusedUploads,
  formatValidationReport
};
