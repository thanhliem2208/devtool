const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const phpConfigMod = require('./php-config');
const { prepareTerminal } = require('./terminal');

const DEFAULT_WORKSPACE_PREFS = {
  openEditor: true,
  openTerminal: true,
  terminalMode: 'integrated',
  openUrl: true,
  openAdmin: false,
  startDatabase: true
};

const EXT_ALIASES = {
  'zend opcache': 'opcache',
  opcache: 'opcache',
  'core': 'core',
  'pdo_mysql': 'pdo_mysql',
  'pdo-mysql': 'pdo_mysql'
};

const launchSessions = new Map();

function normalizeExtName(raw) {
  const clean = String(raw || '').trim().toLowerCase().replace(/^ext-/, '').replace(/^php_/, '').replace(/\.dll$/, '');
  return EXT_ALIASES[clean] || clean;
}

function parseVersionTuple(raw) {
  const match = String(raw || '').trim().replace(/^v/i, '').match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!match) return null;
  return [
    Number(match[1]),
    match[2] !== undefined ? Number(match[2]) : null,
    match[3] !== undefined ? Number(match[3]) : null
  ];
}

function normalizeFullTuple(tuple) {
  if (!tuple) return null;
  return [tuple[0], tuple[1] ?? 0, tuple[2] ?? 0];
}

function compareTuples(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] < b[i]) return -1;
    if (a[i] > b[i]) return 1;
  }
  return 0;
}

function satisfiesSingleToken(versionTuple, rawToken) {
  const token = String(rawToken || '').trim();
  if (!token || token === '*' || token === 'x' || token === 'X') return true;
  if (/^(?:dev-|@)/i.test(token)) return true;

  if (token.startsWith('^')) {
    const base = parseVersionTuple(token.slice(1));
    if (!base) return null;
    const lower = normalizeFullTuple(base);
    let upper;
    if (base[0] > 0) upper = [base[0] + 1, 0, 0];
    else if ((base[1] ?? 0) > 0) upper = [0, (base[1] ?? 0) + 1, 0];
    else upper = [0, 0, (base[2] ?? 0) + 1];
    return compareTuples(versionTuple, lower) >= 0 && compareTuples(versionTuple, upper) < 0;
  }

  if (token.startsWith('~')) {
    const base = parseVersionTuple(token.slice(1));
    if (!base) return null;
    const lower = normalizeFullTuple(base);
    const upper = base[2] !== null
      ? [base[0], (base[1] ?? 0) + 1, 0]
      : base[1] !== null
        ? [base[0] + 1, 0, 0]
        : [base[0] + 1, 0, 0];
    return compareTuples(versionTuple, lower) >= 0 && compareTuples(versionTuple, upper) < 0;
  }

  const opMatch = token.match(/^(>=|<=|!=|<>|>|<|==|=)\s*(.+)$/);
  if (opMatch) {
    const op = opMatch[1];
    const targetRaw = opMatch[2].trim();
    const wildcard = targetRaw.match(/^(\d+)(?:\.(\d+|\*|[xX]))?(?:\.(\*|[xX]))?$/);
    const target = parseVersionTuple(targetRaw);
    if (!target) return null;
    const fullTarget = normalizeFullTuple(target);
    if (op === '>=' || op === '<=' || op === '>' || op === '<') {
      const cmp = compareTuples(versionTuple, fullTarget);
      if (op === '>=') return cmp >= 0;
      if (op === '<=') return cmp <= 0;
      if (op === '>') return cmp > 0;
      return cmp < 0;
    }
    if (wildcard && (wildcard[2] === '*' || wildcard[2] === 'x' || wildcard[2] === 'X' || wildcard[3] === '*' || wildcard[3] === 'x' || wildcard[3] === 'X')) {
      const matchMajor = versionTuple[0] === Number(wildcard[1]);
      const matchMinor = wildcard[2] === undefined || ['*', 'x', 'X'].includes(wildcard[2]) || versionTuple[1] === Number(wildcard[2]);
      const inRange = matchMajor && matchMinor;
      return op === '!=' || op === '<>' ? !inRange : inRange;
    }
    const cmp = compareTuples(versionTuple, fullTarget);
    return op === '!=' || op === '<>' ? cmp !== 0 : cmp === 0;
  }

  const wildMatch = token.match(/^v?(\d+)(?:\.(\d+|\*|[xX]))?(?:\.(\d+|\*|[xX]))?$/);
  if (wildMatch) {
    const maj = Number(wildMatch[1]);
    const min = wildMatch[2];
    const pat = wildMatch[3];
    if (min === undefined || min === '*' || min === 'x' || min === 'X') {
      return versionTuple[0] === maj;
    }
    if (pat === undefined || pat === '*' || pat === 'x' || pat === 'X') {
      return versionTuple[0] === maj && versionTuple[1] === Number(min);
    }
    return compareTuples(versionTuple, [maj, Number(min), Number(pat)]) === 0;
  }

  return null;
}

function satisfiesAndClause(versionTuple, clause) {
  const cleaned = String(clause || '').trim().replace(/(>=|<=|!=|<>|>|<|=)\s+/g, '$1');
  if (!cleaned) return true;

  const hyphen = cleaned.match(/^v?(\d+(?:\.\d+){0,2})\s+-\s+v?(\d+(?:\.\d+){0,2})$/);
  if (hyphen) {
    const low = parseVersionTuple(hyphen[1]);
    const high = parseVersionTuple(hyphen[2]);
    if (!low || !high) return null;
    const lowFull = normalizeFullTuple(low);
    const highCmp = high[1] === null
      ? compareTuples(versionTuple, [high[0] + 1, 0, 0]) < 0
      : high[2] === null
        ? compareTuples(versionTuple, [high[0], high[1] + 1, 0]) < 0
        : compareTuples(versionTuple, normalizeFullTuple(high)) <= 0;
    return compareTuples(versionTuple, lowFull) >= 0 && highCmp;
  }

  const tokens = cleaned.split(/[\s,]+/).filter(Boolean);
  let hasUnknown = false;
  for (const tok of tokens) {
    const cleanedTok = tok.replace(/\s+as\s+.+$/i, '');
    const res = satisfiesSingleToken(versionTuple, cleanedTok);
    if (res === false) return false;
    if (res === null) hasUnknown = true;
  }
  return hasUnknown ? null : true;
}

function satisfiesConstraint(version, constraint) {
  const vTuple = normalizeFullTuple(parseVersionTuple(version));
  if (!vTuple) return null;
  const raw = String(constraint || '').trim();
  if (!raw || raw === '*') return true;
  const orClauses = raw.split(/\s*(?:\|\||\|)\s*/).filter(Boolean);
  if (!orClauses.length) return true;
  let hasUnknown = false;
  for (const clause of orClauses) {
    const res = satisfiesAndClause(vTuple, clause);
    if (res === true) return true;
    if (res === null) hasUnknown = true;
  }
  return hasUnknown ? null : false;
}

function pushPlatformEntries(target, sourceName, packageVersion, reqMap, dev = false) {
  if (!reqMap || typeof reqMap !== 'object' || Array.isArray(reqMap)) return;
  for (const [reqKey, constraint] of Object.entries(reqMap)) {
    const key = String(reqKey || '').trim().toLowerCase();
    if (key === 'php' || key.startsWith('ext-')) {
      target.push({
        source: String(sourceName || 'composer.json'),
        packageVersion: String(packageVersion || ''),
        requirement: key,
        constraint: String(constraint || '*').trim(),
        dev: Boolean(dev)
      });
    }
  }
}

function readComposerRequirements(projectDir) {
  const composerJsonPath = path.join(projectDir, 'composer.json');
  const composerLockPath = path.join(projectDir, 'composer.lock');
  const requirements = [];
  const unknowns = [];
  let hasComposerJson = false;
  let hasComposerLock = false;
  let platformConfig = {};

  if (!fs.existsSync(composerJsonPath)) {
    unknowns.push('Dự án chưa có file composer.json nên không xác định được yêu cầu PHP và extension.');
  } else {
    hasComposerJson = true;
    try {
      const parsed = JSON.parse(fs.readFileSync(composerJsonPath, 'utf8'));
      pushPlatformEntries(requirements, 'composer.json', '', parsed.require, false);
      pushPlatformEntries(requirements, 'composer.json (require-dev)', '', parsed['require-dev'], true);
      if (parsed?.config?.platform && typeof parsed.config.platform === 'object') {
        platformConfig = parsed.config.platform;
      }
    } catch (err) {
      unknowns.push(`Không đọc được composer.json: ${err.message}`);
    }
  }

  if (!fs.existsSync(composerLockPath)) {
    if (hasComposerJson) {
      unknowns.push('Chưa có composer.lock — chỉ kiểm tra được yêu cầu khai báo trong composer.json.');
    }
  } else {
    hasComposerLock = true;
    try {
      const lock = JSON.parse(fs.readFileSync(composerLockPath, 'utf8'));
      if (Array.isArray(lock.packages)) {
        for (const pkg of lock.packages) {
          pushPlatformEntries(requirements, pkg?.name || 'package', pkg?.version || '', pkg?.require, false);
        }
      }
      if (Array.isArray(lock['packages-dev'])) {
        for (const pkg of lock['packages-dev']) {
          pushPlatformEntries(requirements, pkg?.name || 'package-dev', pkg?.version || '', pkg?.require, true);
        }
      }
      if (lock.platform && typeof lock.platform === 'object') {
        pushPlatformEntries(requirements, 'composer.lock (platform)', '', lock.platform, false);
      }
      if (lock['platform-dev'] && typeof lock['platform-dev'] === 'object') {
        pushPlatformEntries(requirements, 'composer.lock (platform-dev)', '', lock['platform-dev'], true);
      }
    } catch (err) {
      unknowns.push(`Không đọc được composer.lock: ${err.message}`);
    }
  }

  const hasPhpReq = requirements.some(r => r.requirement === 'php');
  if (hasComposerJson && !hasPhpReq) {
    unknowns.push('Không tìm thấy ràng buộc phiên bản PHP trong composer.json hoặc composer.lock.');
  }

  return {
    hasComposerJson,
    hasComposerLock,
    platformConfig,
    requirements,
    unknowns
  };
}

function getPhpDirectory(phpId, runtimeMeta, rootDir, binDir) {
  if (runtimeMeta?.installDir) {
    return path.resolve(rootDir, runtimeMeta.installDir);
  }
  return path.join(binDir || path.join(rootDir, 'bin'), 'php', phpId);
}

function probePhpRuntime(phpId, runtimeMeta, rootDir, binDir = '', probeFn = null) {
  const phpDir = getPhpDirectory(phpId, runtimeMeta, rootDir, binDir);
  const phpExe = path.join(phpDir, 'php.exe');
  const phpCgiExe = path.join(phpDir, 'php-cgi.exe');
  const phpIni = path.join(phpDir, 'php.ini');
  const installed = fs.existsSync(phpExe) || fs.existsSync(phpCgiExe);

  if (!installed) {
    return Promise.resolve({
      id: phpId,
      name: runtimeMeta?.name || phpId,
      phpDir,
      phpExe,
      phpIni,
      installed: false,
      version: '',
      loadedIni: '',
      loadedExtensions: [],
      dllExtensions: [],
      disabledExtensions: [],
      probeError: 'Chưa cài đặt PHP runtime này.'
    });
  }

  let dllExtensions = [];
  let disabledExtensions = [];
  try {
    const extList = phpConfigMod.listPhpExtensions(phpDir);
    dllExtensions = extList.filter(e => e.installed).map(e => normalizeExtName(e.name));
    disabledExtensions = extList.filter(e => e.installed && !e.enabled).map(e => normalizeExtName(e.name));
  } catch {}

  if (typeof probeFn === 'function') {
    return Promise.resolve(probeFn({ id: phpId, name: runtimeMeta?.name || phpId, phpDir, phpExe, phpIni, dllExtensions, disabledExtensions })).then(res => ({
      id: phpId,
      name: runtimeMeta?.name || phpId,
      phpDir,
      phpExe,
      phpIni,
      installed: true,
      version: String(res?.version || ''),
      loadedIni: String(res?.ini || (fs.existsSync(phpIni) ? phpIni : '')),
      loadedExtensions: [...new Set((res?.extensions || []).map(normalizeExtName))],
      dllExtensions,
      disabledExtensions,
      probeError: String(res?.error || '')
    }));
  }

  if (!fs.existsSync(phpExe)) {
    return Promise.resolve({
      id: phpId,
      name: runtimeMeta?.name || phpId,
      phpDir,
      phpExe,
      phpIni,
      installed: true,
      version: '',
      loadedIni: fs.existsSync(phpIni) ? phpIni : '',
      loadedExtensions: [],
      dllExtensions,
      disabledExtensions,
      probeError: 'Thiếu php.exe để kiểm tra CLI.'
    });
  }

  const args = fs.existsSync(phpIni) ? ['-c', phpIni] : [];
  args.push('-r', 'echo json_encode(["version"=>PHP_VERSION,"ini"=>php_ini_loaded_file(),"extensions"=>get_loaded_extensions()]);');

  return new Promise(resolve => {
    execFile(phpExe, args, { env: { ...process.env, PHPRC: phpDir }, windowsHide: true, timeout: 4000 }, (err, stdout) => {
      if (err) {
        resolve({
          id: phpId,
          name: runtimeMeta?.name || phpId,
          phpDir,
          phpExe,
          phpIni,
          installed: true,
          version: '',
          loadedIni: fs.existsSync(phpIni) ? phpIni : '',
          loadedExtensions: [],
          dllExtensions,
          disabledExtensions,
          probeError: err.message || 'Không chạy được php.exe để kiểm tra phiên bản.'
        });
        return;
      }
      try {
        const parsed = JSON.parse(String(stdout || '').trim());
        resolve({
          id: phpId,
          name: runtimeMeta?.name || phpId,
          phpDir,
          phpExe,
          phpIni,
          installed: true,
          version: String(parsed.version || ''),
          loadedIni: String(parsed.ini || ''),
          loadedExtensions: [...new Set((parsed.extensions || []).map(normalizeExtName))],
          dllExtensions,
          disabledExtensions,
          probeError: ''
        });
      } catch (parseErr) {
        resolve({
          id: phpId,
          name: runtimeMeta?.name || phpId,
          phpDir,
          phpExe,
          phpIni,
          installed: true,
          version: '',
          loadedIni: fs.existsSync(phpIni) ? phpIni : '',
          loadedExtensions: [],
          dllExtensions,
          disabledExtensions,
          probeError: `Không phân tích được kết quả từ php.exe: ${parseErr.message}`
        });
      }
    });
  });
}

function runReadOnlyComposerPlatformCheck(phpExe, phpDir, composerPhar, projectDir, hasLock) {
  if (!fs.existsSync(phpExe) || !fs.existsSync(composerPhar) || !fs.existsSync(path.join(projectDir, 'composer.json'))) {
    return Promise.resolve({ ran: false, checks: [], error: '' });
  }
  const phpIni = path.join(phpDir, 'php.ini');
  const args = [];
  if (fs.existsSync(phpIni)) args.push('-c', phpIni);
  args.push(composerPhar, 'check-platform-reqs', '--no-plugins', '--no-scripts', '--no-interaction', '--format=json');
  if (hasLock) args.push('--lock');

  return new Promise(resolve => {
    execFile(phpExe, args, { cwd: projectDir, env: { ...process.env, PHPRC: phpDir }, windowsHide: true, timeout: 10000 }, (err, stdout, stderr) => {
      const raw = String(stdout || '').trim();
      const jsonStart = raw.indexOf('[');
      if (jsonStart >= 0) {
        try {
          const parsed = JSON.parse(raw.slice(jsonStart));
          if (Array.isArray(parsed)) {
            resolve({ ran: true, checks: parsed, error: '' });
            return;
          }
        } catch {}
      }
      resolve({
        ran: false,
        checks: [],
        error: String(stderr || err?.message || 'Không chạy được composer check-platform-reqs.').trim().slice(0, 300)
      });
    });
  });
}

function evaluateRuntimeAgainstRequirements(runtime, requirements) {
  const issues = [];
  const indeterminate = [];
  const missingExts = new Set();
  const loadedSet = new Set((runtime.loadedExtensions || []).map(normalizeExtName));
  const dllSet = new Set((runtime.dllExtensions || []).map(normalizeExtName));
  let phpVersionOk = true;

  for (const req of requirements) {
    if (req.dev) continue;
    if (req.requirement === 'php') {
      if (!runtime.version) {
        indeterminate.push({
          source: req.source,
          requirement: 'php',
          constraint: req.constraint,
          reason: runtime.probeError || 'Chưa xác định được phiên bản PHP.'
        });
        continue;
      }
      const match = satisfiesConstraint(runtime.version, req.constraint);
      if (match === false) {
        phpVersionOk = false;
        issues.push({
          kind: 'php_version',
          source: req.source,
          packageVersion: req.packageVersion,
          requirement: 'php',
          constraint: req.constraint,
          actual: runtime.version,
          phpId: runtime.id,
          message: `${req.source} yêu cầu PHP ${req.constraint} nhưng ${runtime.name} đang là ${runtime.version}.`
        });
      } else if (match === null) {
        indeterminate.push({
          source: req.source,
          requirement: 'php',
          constraint: req.constraint,
          reason: `Chưa phân tích được biểu thức phiên bản "${req.constraint}".`
        });
      }
    } else if (req.requirement.startsWith('ext-')) {
      const extName = normalizeExtName(req.requirement);
      if (loadedSet.has(extName)) continue;
      missingExts.add(extName);
      const hasDll = dllSet.has(extName);
      issues.push({
        kind: 'extension',
        extension: extName,
        source: req.source,
        packageVersion: req.packageVersion,
        requirement: req.requirement,
        constraint: req.constraint,
        actual: hasDll ? 'chưa bật trong php.ini' : 'không có DLL trong ext/',
        dllAvailable: hasDll,
        canEnableInIni: hasDll && fs.existsSync(runtime.phpIni),
        phpId: runtime.id,
        message: `${req.source} cần extension ${extName} (${req.constraint}) nhưng ${runtime.name} ${hasDll ? 'chưa bật trong php.ini' : 'thiếu file DLL'}.`
      });
    }
  }

  return {
    phpVersionOk,
    fullyCompatible: runtime.installed && Boolean(runtime.version) && phpVersionOk && missingExts.size === 0 && issues.length === 0,
    missingExtensions: [...missingExts],
    issues,
    indeterminate
  };
}

function getAffectedSitesForPhp(phpId, allSites = [], currentSiteName = '', defaultPhpRuntime = '') {
  const affected = [];
  for (const s of (allSites || [])) {
    if (!s || s.name === currentSiteName) continue;
    const effectivePhp = s.php || defaultPhpRuntime;
    if (effectivePhp === phpId) {
      affected.push(s.name);
    }
  }
  return affected;
}

async function inspectSitePhpEnvironment({
  paths,
  settings,
  services,
  site,
  allSites = [],
  probeFn = null,
  runComposerCheck = true,
  composerCheckFn = null
}) {
  if (!site) throw new Error('Không tìm thấy dự án.');
  const reqInfo = readComposerRequirements(site.directory);
  const serviceList = services instanceof Map ? [...services.values()] : (Array.isArray(services) ? services : []);
  const phpServices = serviceList.filter(s => s?.kind === 'php');

  const probedRuntimes = [];
  for (const rt of phpServices) {
    const probed = await probePhpRuntime(rt.id, rt, paths.root, paths.bin, probeFn);
    probedRuntimes.push(probed);
  }

  let currentRuntime = probedRuntimes.find(r => r.id === site.php) || null;
  if (!currentRuntime) {
    currentRuntime = {
      id: site.php,
      name: site.php,
      phpDir: path.join(paths.bin, 'php', site.php),
      phpExe: path.join(paths.bin, 'php', site.php, 'php.exe'),
      phpIni: path.join(paths.bin, 'php', site.php, 'php.ini'),
      installed: false,
      version: '',
      loadedIni: '',
      loadedExtensions: [],
      dllExtensions: [],
      disabledExtensions: [],
      probeError: `PHP "${site.php}" chưa được đăng ký hoặc chưa cài đặt.`
    };
  }

  const isNasani = site.type === 'nasani';
  let composerCheckMode = 'static';
  const composerNotes = [];
  let composerChecks = [];
  const unknowns = [...reqInfo.unknowns];

  if (isNasani) {
    composerCheckMode = 'static_nasani';
    composerNotes.push('Dự án NASANI: chỉ đọc tĩnh composer.json và composer.lock, không tự chạy lại Composer.');
  } else if (runComposerCheck && reqInfo.hasComposerJson && currentRuntime.installed) {
    const composerPhar = path.join(paths.bin, 'composer', 'composer.phar');
    const runner = typeof composerCheckFn === 'function'
      ? composerCheckFn
      : runReadOnlyComposerPlatformCheck;
    const cc = await runner(currentRuntime.phpExe, currentRuntime.phpDir, composerPhar, site.directory, reqInfo.hasComposerLock);
    if (cc?.ran) {
      composerCheckMode = 'composer_readonly';
      composerChecks = cc.checks || [];
    } else if (cc?.error) {
      unknowns.push(`Không chạy được kiểm tra nền tảng bằng Composer: ${cc.error}`);
    }
  }

  const currentEval = evaluateRuntimeAgainstRequirements(currentRuntime, reqInfo.requirements);
  const issues = [...currentEval.issues];
  for (const ind of currentEval.indeterminate) {
    unknowns.push(`${ind.source}: ${ind.reason}`);
  }

  if (composerCheckMode === 'composer_readonly' && Array.isArray(composerChecks)) {
    for (const item of composerChecks) {
      const status = String(item?.status || '').toLowerCase();
      if (status !== 'failed') continue;
      const reqName = String(item?.name || '').toLowerCase();
      if (issues.some(i => i.requirement === reqName)) continue;
      const extName = reqName.startsWith('ext-') ? normalizeExtName(reqName) : '';
      const hasDll = extName ? currentRuntime.dllExtensions.includes(extName) : false;
      issues.push({
        kind: reqName === 'php' ? 'php_version' : 'extension',
        extension: extName,
        source: 'composer check-platform-reqs',
        packageVersion: '',
        requirement: reqName,
        constraint: String(item?.requires || ''),
        actual: String(item?.version || ''),
        dllAvailable: hasDll,
        canEnableInIni: hasDll && fs.existsSync(currentRuntime.phpIni),
        phpId: currentRuntime.id,
        message: `${reqName}: yêu cầu ${item?.requires || '?'}, hiện tại ${item?.version || 'thiếu'}.`
      });
    }
  }

  const compatibleRuntimes = [];
  for (const rt of probedRuntimes) {
    if (!rt.installed) continue;
    const ev = evaluateRuntimeAgainstRequirements(rt, reqInfo.requirements);
    if (ev.phpVersionOk) {
      compatibleRuntimes.push({
        id: rt.id,
        name: rt.name,
        version: rt.version,
        current: rt.id === site.php,
        fullyCompatible: ev.fullyCompatible,
        missingExtensions: ev.missingExtensions,
        sharedWithSites: getAffectedSitesForPhp(rt.id, allSites, site.name, settings.phpRuntime)
      });
    }
  }

  let cliCheck = { ok: false, phpId: site.php, phpExe: currentRuntime.phpExe, composerPresent: false, detail: '' };
  try {
    const prep = prepareTerminal(paths, settings, services, site.name);
    const composerPresent = fs.existsSync(prep.composerPhar);
    cliCheck = {
      ok: true,
      phpId: prep.phpId,
      phpExe: prep.phpExe,
      phprc: prep.env.PHPRC,
      composerPresent,
      detail: composerPresent
        ? `Terminal và Composer dùng ${prep.phpId} (${currentRuntime.version || 'đã sẵn sàng'}).`
        : `Terminal dùng ${prep.phpId}, nhưng chưa cài composer.phar.`
    };
  } catch (err) {
    cliCheck = {
      ok: false,
      phpId: site.php,
      phpExe: currentRuntime.phpExe,
      composerPresent: fs.existsSync(path.join(paths.bin, 'composer', 'composer.phar')),
      detail: err.message
    };
  }

  const sharedIniImpact = getAffectedSitesForPhp(site.php, allSites, site.name, settings.phpRuntime);
  const ok = currentRuntime.installed && issues.length === 0;

  return {
    ok,
    siteName: site.name,
    siteType: site.type,
    isNasani,
    sitePhp: site.php,
    defaultPhp: settings.phpRuntime,
    composerCheckMode,
    composerNotes,
    hasComposerJson: reqInfo.hasComposerJson,
    hasComposerLock: reqInfo.hasComposerLock,
    currentRuntime: {
      id: currentRuntime.id,
      name: currentRuntime.name,
      version: currentRuntime.version,
      installed: currentRuntime.installed,
      phpIni: currentRuntime.phpIni,
      loadedIni: currentRuntime.loadedIni,
      probeError: currentRuntime.probeError
    },
    issues,
    unknowns,
    compatibleRuntimes,
    sharedIniImpact,
    cliCheck
  };
}

function loadWorkspacePrefs(file) {
  const empty = { defaults: { ...DEFAULT_WORKSPACE_PREFS }, bySite: {} };
  if (!file || !fs.existsSync(file)) return empty;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return empty;
    return {
      defaults: { ...DEFAULT_WORKSPACE_PREFS, ...(parsed.defaults || {}) },
      bySite: parsed.bySite && typeof parsed.bySite === 'object' ? parsed.bySite : {}
    };
  } catch {
    return empty;
  }
}

function sanitizeWorkspacePrefs(raw = {}) {
  return {
    openEditor: raw.openEditor !== false,
    openTerminal: raw.openTerminal !== false,
    terminalMode: raw.terminalMode === 'external' ? 'external' : 'integrated',
    openUrl: raw.openUrl !== false,
    openAdmin: Boolean(raw.openAdmin),
    startDatabase: raw.startDatabase !== false
  };
}

function saveWorkspacePrefs(file, { siteName = '', prefs = {}, saveAsDefault = false } = {}) {
  const doc = loadWorkspacePrefs(file);
  const clean = sanitizeWorkspacePrefs(prefs);
  if (saveAsDefault || !siteName) {
    doc.defaults = clean;
  }
  if (siteName) {
    doc.bySite[siteName] = clean;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  return siteName ? doc.bySite[siteName] : doc.defaults;
}

function getSiteWorkspacePrefs(file, siteName) {
  const doc = loadWorkspacePrefs(file);
  if (siteName && doc.bySite[siteName]) {
    return sanitizeWorkspacePrefs({ ...doc.defaults, ...doc.bySite[siteName] });
  }
  return sanitizeWorkspacePrefs(doc.defaults);
}

function buildLaunchSteps(site, prefs) {
  const steps = [
    { id: 'env_check', label: 'Kiểm tra môi trường PHP & extension', status: 'pending', detail: '', error: '', remediation: null },
    { id: 'site_enable', label: `Bật cấu hình dự án ${site.name}`, status: 'pending', detail: '', error: '', remediation: null },
    { id: 'service_apache', label: 'Khởi động Apache', status: 'pending', detail: '', error: '', remediation: null }
  ];
  if (prefs.startDatabase && site.dbName) {
    steps.push({ id: 'service_database', label: 'Khởi động máy chủ Database', status: 'pending', detail: '', error: '', remediation: null });
  }
  if (prefs.openEditor) {
    steps.push({ id: 'open_editor', label: 'Mở Editor', status: 'pending', detail: '', error: '', remediation: null });
  }
  if (prefs.openTerminal) {
    steps.push({ id: 'open_terminal', label: 'Mở Terminal đúng PHP của site', status: 'pending', detail: '', error: '', remediation: null });
  }
  if (prefs.openUrl) {
    steps.push({ id: 'open_url', label: 'Mở URL local trên trình duyệt', status: 'pending', detail: '', error: '', remediation: null });
  }
  if (prefs.openAdmin && site.adminPath) {
    steps.push({ id: 'open_admin', label: 'Mở trang Admin local', status: 'pending', detail: '', error: '', remediation: null });
  }
  return steps;
}

function createLaunchSession({ site, prefs, sessionId = '' }) {
  const id = sessionId || `ws_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const cleanPrefs = sanitizeWorkspacePrefs(prefs);
  const session = {
    sessionId: id,
    siteName: site.name,
    prefs: cleanPrefs,
    status: 'pending',
    envReport: null,
    steps: buildLaunchSteps(site, cleanPrefs),
    createdAt: new Date().toISOString()
  };
  launchSessions.set(id, session);
  return session;
}

function resetLaunchSession(sessionId) {
  return launchSessions.delete(String(sessionId || ''));
}

async function runLaunchSession(sessionId, deps = {}) {
  const session = launchSessions.get(sessionId);
  if (!session) throw new Error('Không tìm thấy phiên khởi chạy.');
  const {
    site,
    settings,
    inspectEnv,
    enableSite,
    getServiceState,
    startService,
    getPortConflicts,
    openEditor,
    openExternalTerminal,
    prepareSiteTerminal,
    openUrl,
    skipEnvCheck = false
  } = deps;

  const uiActions = [];
  session.status = 'running';
  const dbServer = settings?.databaseServer || 'mariadb';
  const scheme = site.https ? 'https' : 'http';
  const port = site.https ? (settings?.apacheSslPort || 443) : (settings?.apachePort || 80);
  const defaultPort = site.https ? 443 : 80;
  const siteUrl = `${scheme}://${site.host}${port !== defaultPort ? `:${port}` : ''}`;

  for (const step of session.steps) {
    if (step.status === 'done' || step.status === 'skipped') {
      continue;
    }
    step.status = 'running';
    step.error = '';
    step.remediation = null;

    try {
      if (step.id === 'env_check') {
        const report = await inspectEnv();
        session.envReport = report;
        if (!report.ok && !skipEnvCheck) {
          step.status = 'failed';
          step.error = report.issues.length
            ? report.issues.map(i => i.message).join(' | ')
            : (report.currentRuntime?.probeError || 'Môi trường PHP chưa đạt yêu cầu.');
          step.remediation = { type: 'php_env', envReport: report };
          session.status = 'failed';
          return {
            sessionId: session.sessionId,
            status: session.status,
            steps: session.steps,
            envReport: session.envReport,
            uiActions
          };
        }
        step.status = 'done';
        step.detail = report.ok
          ? `${report.currentRuntime?.name || report.sitePhp} (${report.currentRuntime?.version || 'OK'})`
          : 'Đã bỏ qua cảnh báo môi trường theo lựa chọn người dùng.';
      } else if (step.id === 'site_enable') {
        if (site.enabled === false) {
          await enableSite(site.name);
          step.detail = 'Đã bật site trong Apache.';
        } else {
          step.detail = 'Site đã được bật sẵn.';
        }
        step.status = 'done';
      } else if (step.id === 'service_apache') {
        if (getServiceState('apache') !== 'running') {
          try {
            await startService('apache');
            step.detail = 'Apache đã sẵn sàng.';
          } catch (err) {
            let busyPorts = [];
            try {
              const apachePort = Number(settings?.apachePort || 80);
              const ports = [apachePort];
              if (site.https) ports.push(Number(settings?.apacheSslPort || 443));
              const conflicts = await getPortConflicts?.(ports);
              busyPorts = Array.isArray(conflicts) ? conflicts.filter(c => c.busy || c.pid) : [];
            } catch {}
            step.status = 'failed';
            step.error = err.message || 'Không khởi động được Apache.';
            step.remediation = { type: 'service_apache', busyPorts };
            session.status = 'failed';
            return {
              sessionId: session.sessionId,
              status: session.status,
              steps: session.steps,
              envReport: session.envReport,
              uiActions
            };
          }
        } else {
          step.detail = 'Apache đang chạy.';
        }
        step.status = 'done';
      } else if (step.id === 'service_database') {
        if (getServiceState(dbServer) !== 'running') {
          try {
            await startService(dbServer);
            step.detail = `${dbServer === 'mysql' ? 'MySQL' : 'MariaDB'} đã sẵn sàng.`;
          } catch (err) {
            let busyPorts = [];
            try {
              const conflicts = await getPortConflicts?.([Number(settings?.mysqlPort || 3306)]);
              busyPorts = Array.isArray(conflicts) ? conflicts.filter(c => c.busy || c.pid) : [];
            } catch {}
            step.status = 'failed';
            step.error = err.message || `Không khởi động được ${dbServer}.`;
            step.remediation = { type: 'service_database', busyPorts };
            session.status = 'failed';
            return {
              sessionId: session.sessionId,
              status: session.status,
              steps: session.steps,
              envReport: session.envReport,
              uiActions
            };
          }
        } else {
          step.detail = `${dbServer === 'mysql' ? 'MySQL' : 'MariaDB'} đang chạy.`;
        }
        step.status = 'done';
      } else if (step.id === 'open_editor') {
        await openEditor(site.name);
        step.status = 'done';
        step.detail = 'Đã mở Editor.';
      } else if (step.id === 'open_terminal') {
        if (session.prefs.terminalMode === 'external') {
          await openExternalTerminal(site.name);
          step.detail = `Đã mở terminal ngoài (${site.php}).`;
        } else {
          if (typeof prepareSiteTerminal === 'function') {
            prepareSiteTerminal(site.name);
          }
          uiActions.push({ type: 'open_integrated_terminal', siteName: site.name, phpId: site.php });
          step.detail = `Đã mở tab terminal tích hợp (${site.php}).`;
        }
        step.status = 'done';
      } else if (step.id === 'open_url') {
        await openUrl(siteUrl);
        step.status = 'done';
        step.detail = siteUrl;
      } else if (step.id === 'open_admin') {
        const adminUrl = `${siteUrl}${site.adminPath}`;
        await openUrl(adminUrl);
        step.status = 'done';
        step.detail = adminUrl;
      }
    } catch (err) {
      step.status = 'failed';
      step.error = err.message || 'Bước thực thi thất bại.';
      step.remediation = { type: step.id, message: step.error };
      session.status = 'failed';
      return {
        sessionId: session.sessionId,
        status: session.status,
        steps: session.steps,
        envReport: session.envReport,
        uiActions
      };
    }
  }

  session.status = 'done';
  return {
    sessionId: session.sessionId,
    status: session.status,
    steps: session.steps,
    envReport: session.envReport,
    uiActions
  };
}

module.exports = {
  DEFAULT_WORKSPACE_PREFS,
  normalizeExtName,
  parseVersionTuple,
  satisfiesConstraint,
  readComposerRequirements,
  probePhpRuntime,
  runReadOnlyComposerPlatformCheck,
  evaluateRuntimeAgainstRequirements,
  getAffectedSitesForPhp,
  inspectSitePhpEnvironment,
  loadWorkspacePrefs,
  saveWorkspacePrefs,
  getSiteWorkspacePrefs,
  createLaunchSession,
  resetLaunchSession,
  runLaunchSession
};
