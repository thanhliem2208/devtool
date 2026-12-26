const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

function isFile(filePath) {
  return Boolean(filePath && fs.statSync(filePath, { throwIfNoEntry: false })?.isFile());
}

function findInPath(env, exes) {
  const lower = new Set(exes.map(e => e.toLowerCase()));
  for (const entry of (env.PATH || '').split(path.delimiter)) {
    const dir = entry.replace(/^"|"$/g, '');
    if (!path.isAbsolute(dir)) continue;
    for (const exe of exes) {
      const direct = path.join(dir, exe);
      if (isFile(direct)) return direct;
      if (path.basename(dir).toLowerCase() === 'bin') {
        const parent = path.join(path.dirname(dir), exe);
        if (isFile(parent)) return parent;
      }
    }
    if (lower.has('phpstorm64.exe')) {
      const p = path.join(dir, 'phpstorm64.exe');
      if (isFile(p)) return p;
    }
  }
  return '';
}

function findCode(env = process.env) {
  const roots = [
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs'),
    env.ProgramFiles,
    env['ProgramFiles(x86)']
  ].filter(Boolean);
  const candidates = roots.map(root => path.join(root, 'Microsoft VS Code', 'Code.exe'));
  const found = candidates.find(isFile);
  if (found) return found;
  return findInPath(env, ['Code.exe', 'code.cmd']);
}

function findEditorExecutable(editorId = 'vscode', customPath = '', env = process.env) {
  if (editorId === 'custom' && customPath && isFile(customPath)) {
    return customPath;
  }
  const roots = [
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs'),
    env.ProgramFiles,
    env['ProgramFiles(x86)']
  ].filter(Boolean);
  const map = {
    vscode: {
      dirs: ['Microsoft VS Code'],
      exes: ['Code.exe']
    },
    cursor: {
      dirs: ['cursor', 'Cursor'],
      exes: ['Cursor.exe']
    },
    windsurf: {
      dirs: ['Windsurf', 'windsurf'],
      exes: ['Windsurf.exe']
    },
    antigravity: {
      dirs: ['Antigravity', 'antigravity'],
      exes: ['Antigravity.exe']
    },
    phpstorm: {
      dirs: ['JetBrains'],
      exes: ['phpstorm64.exe', 'phpstorm.exe']
    }
  };
  const spec = map[editorId] || map.vscode;
  for (const root of roots) {
    for (const dirName of spec.dirs) {
      const base = path.join(root, dirName);
      for (const exe of spec.exes) {
        const direct = path.join(base, exe);
        if (isFile(direct)) return direct;
        const bin = path.join(base, 'bin', exe);
        if (isFile(bin)) return bin;
      }
      if (editorId === 'phpstorm' && fs.existsSync(base)) {
        try {
          for (const sub of fs.readdirSync(base)) {
            if (!/phpstorm/i.test(sub)) continue;
            const candidate = path.join(base, sub, 'bin', 'phpstorm64.exe');
            if (isFile(candidate)) return candidate;
          }
        } catch {}
      }
    }
  }
  const fromPath = findInPath(env, spec.exes);
  if (fromPath) return fromPath;
  if (editorId !== 'vscode') return findCode(env);
  return '';
}

function isInsidePath(parentDir, targetPath) {
  const normParent = process.platform === 'win32' ? parentDir.toLowerCase() : parentDir;
  const normTarget = process.platform === 'win32' ? targetPath.toLowerCase() : targetPath;
  const rel = path.relative(normParent, normTarget);
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
}

function verifyFileInsideProject(projectDir, targetFile) {
  if (!projectDir || !fs.existsSync(projectDir)) {
    return { ok: false, exists: false, insideProject: false, resolvedPath: '', error: 'Thư mục dự án không còn tồn tại.' };
  }
  const rawFile = String(targetFile || '').trim();
  if (!rawFile || /[\0\r\n]/.test(rawFile)) {
    return { ok: false, exists: false, insideProject: false, resolvedPath: '', error: 'Đường dẫn tệp không hợp lệ.' };
  }
  const realProject = fs.realpathSync(projectDir);
  const candidate = path.isAbsolute(rawFile) || path.win32.isAbsolute(rawFile)
    ? path.resolve(rawFile)
    : path.resolve(realProject, rawFile);
  const rawInside = isInsidePath(realProject, candidate);
  if (!fs.existsSync(candidate)) {
    return {
      ok: false,
      exists: false,
      insideProject: rawInside,
      resolvedPath: candidate,
      error: rawInside ? 'Tệp không còn tồn tại trên máy.' : 'Chỉ cho phép mở tệp đã xác minh nằm trong thư mục dự án.'
    };
  }
  const realTarget = fs.realpathSync(candidate);
  if (!isInsidePath(realProject, realTarget)) {
    return {
      ok: false,
      exists: true,
      insideProject: false,
      resolvedPath: realTarget,
      error: 'Chỉ cho phép mở tệp đã xác minh nằm trong thư mục dự án.'
    };
  }
  if (!fs.statSync(realTarget).isFile()) {
    return {
      ok: false,
      exists: true,
      insideProject: true,
      resolvedPath: realTarget,
      error: 'Đường dẫn không phải là tệp tin.'
    };
  }
  return { ok: true, exists: true, insideProject: true, resolvedPath: realTarget };
}

function detectEditorFamily(editorId = 'vscode', executable = '') {
  const id = String(editorId || '').trim().toLowerCase();
  const base = path.basename(String(executable || '')).toLowerCase();
  if (['vscode', 'cursor', 'windsurf', 'antigravity'].includes(id)
    || ['code.exe', 'code.cmd', 'cursor.exe', 'cursor.cmd', 'windsurf.exe', 'windsurf.cmd', 'antigravity.exe', 'antigravity.cmd'].includes(base)) {
    return 'vscode';
  }
  if (id === 'phpstorm' || /phpstorm/i.test(base)) {
    return 'phpstorm';
  }
  if (base === 'subl.exe' || base === 'sublime_text.exe') {
    return 'sublime';
  }
  if (base === 'notepad++.exe') {
    return 'notepadpp';
  }
  return 'unknown';
}

function buildOpenFileArgs(editorId, executable, filePath, line = 1, column = 0) {
  const parsedLine = Number(line);
  const lineNum = Number.isInteger(parsedLine) && parsedLine > 0 ? parsedLine : 1;
  const parsedCol = Number(column);
  const colNum = Number.isInteger(parsedCol) && parsedCol > 0 ? parsedCol : 0;
  const family = detectEditorFamily(editorId, executable);
  if (family === 'vscode') {
    const loc = colNum > 0 ? `${filePath}:${lineNum}:${colNum}` : `${filePath}:${lineNum}`;
    return { family, supportsGotoLine: true, line: lineNum, args: ['--goto', loc] };
  }
  if (family === 'phpstorm') {
    return { family, supportsGotoLine: true, line: lineNum, args: ['--line', String(lineNum), filePath] };
  }
  if (family === 'sublime') {
    return { family, supportsGotoLine: true, line: lineNum, args: [`${filePath}:${lineNum}`] };
  }
  if (family === 'notepadpp') {
    return { family, supportsGotoLine: true, line: lineNum, args: [`-n${lineNum}`, filePath] };
  }
  return { family: 'unknown', supportsGotoLine: false, line: lineNum, args: [filePath] };
}

function quoteCmdArg(value) {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

async function openFileAtLine(projectDir, filePath, line = 1, settings = {}, options = {}) {
  const verified = verifyFileInsideProject(projectDir, filePath);
  if (!verified.ok) {
    throw new Error(verified.error);
  }
  const editorId = settings?.defaultEditor || 'vscode';
  const executable = options.executable || findEditorExecutable(editorId, settings?.customEditorPath || '');
  if (!executable) {
    throw new Error('Chưa tìm thấy editor đã cấu hình. Hãy cài VS Code/Cursor hoặc chọn đường dẫn editor tùy chỉnh trong Cài đặt.');
  }
  const spec = buildOpenFileArgs(editorId, executable, verified.resolvedPath, line, options.column || 0);
  const copyText = `${verified.resolvedPath}:${spec.line}`;
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  if (!options.dryRun) {
    const isBatch = process.platform === 'win32' && /\.(cmd|bat)$/i.test(executable);
    const child = isBatch
      ? spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', [executable, ...spec.args].map(quoteCmdArg).join(' ')], { env, shell: false, detached: true, windowsHide: false, stdio: 'ignore' })
      : spawn(executable, spec.args, { env, shell: false, detached: true, windowsHide: false, stdio: 'ignore' });
    await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('spawn', resolve);
    });
    child.unref();
  }
  return {
    opened: true,
    editor: editorId,
    family: spec.family,
    executable,
    filePath: verified.resolvedPath,
    line: spec.line,
    supportsGotoLine: spec.supportsGotoLine,
    args: spec.args,
    copyText
  };
}

async function openInCode(directory, settings = {}) {
  if (!fs.statSync(directory, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('Thư mục dự án không còn tồn tại.');
  }
  const editorId = settings?.defaultEditor || 'vscode';
  const executable = findEditorExecutable(editorId, settings?.customEditorPath || '');
  if (!executable) {
    throw new Error('Chưa tìm thấy editor đã cấu hình. Hãy cài VS Code/Cursor hoặc chọn đường dẫn editor tùy chỉnh trong Cài đặt.');
  }
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(executable, [directory], { env, detached: true, windowsHide: false, stdio: 'ignore' });
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('spawn', resolve);
  });
  child.unref();
  return { editor: editorId, executable };
}

module.exports = {
  findCode,
  findEditorExecutable,
  openInCode,
  verifyFileInsideProject,
  detectEditorFamily,
  buildOpenFileArgs,
  openFileAtLine
};
