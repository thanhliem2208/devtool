const fs = require('node:fs');
const path = require('node:path');

function listPhpExtensions(phpDir) {
  if (!phpDir || !fs.existsSync(phpDir)) {
    throw new Error('Không tìm thấy thư mục PHP runtime.');
  }
  const iniPath = path.join(phpDir, 'php.ini');
  const extDir = path.join(phpDir, 'ext');
  const iniText = fs.existsSync(iniPath) ? fs.readFileSync(iniPath, 'utf8') : '';
  const enabledSet = new Set();
  for (const line of iniText.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:zend_)?extension\s*=\s*"?([^";\r\n]+)"?/i);
    if (!m) continue;
    let raw = m[1].trim().toLowerCase();
    raw = raw.replace(/^php_/, '').replace(/\.dll$/, '');
    enabledSet.add(raw);
  }
  const result = [];
  const seen = new Set();
  if (fs.existsSync(extDir)) {
    for (const entry of fs.readdirSync(extDir, { withFileTypes: true })) {
      if (!entry.isFile() || !/^php_.*\.dll$/i.test(entry.name)) continue;
      const name = entry.name.replace(/^php_/i, '').replace(/\.dll$/i, '').toLowerCase();
      seen.add(name);
      result.push({
        name,
        dll: entry.name,
        enabled: enabledSet.has(name),
        installed: true
      });
    }
  }
  for (const name of enabledSet) {
    if (seen.has(name)) continue;
    result.push({
      name,
      dll: `php_${name}.dll`,
      enabled: true,
      installed: false
    });
  }
  result.sort((a, b) => a.name.localeCompare(b.name));
  return result;
}

function setPhpExtension(phpDir, extName, enabled) {
  const cleanName = String(extName || '').trim().toLowerCase().replace(/^php_/, '').replace(/\.dll$/, '');
  if (!/^[a-z0-9_]+$/.test(cleanName)) throw new Error('Tên extension không hợp lệ.');
  const iniPath = path.join(phpDir, 'php.ini');
  if (!fs.existsSync(iniPath)) throw new Error('Chưa tìm thấy file php.ini cho runtime này.');
  const original = fs.readFileSync(iniPath, 'utf8');
  fs.writeFileSync(`${iniPath}.bak`, original, 'utf8');
  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  const lines = original.split(/\r?\n/);
  const activeRe = new RegExp(`^\\s*extension\\s*=\\s*"?(?:php_)?${cleanName}(?:\\.dll)?"?\\s*$`, 'i');
  const commentRe = new RegExp(`^\\s*;+\\s*extension\\s*=\\s*"?(?:php_)?${cleanName}(?:\\.dll)?"?\\s*$`, 'i');
  let touched = false;
  const updated = lines.map(line => {
    if (enabled && commentRe.test(line)) {
      touched = true;
      return `extension=${cleanName}`;
    }
    if (!enabled && activeRe.test(line)) {
      touched = true;
      return `;extension=${cleanName}`;
    }
    if (enabled && activeRe.test(line)) {
      touched = true;
    }
    return line;
  });
  if (!touched && enabled) {
    updated.push(`extension=${cleanName}`);
  }
  fs.writeFileSync(iniPath, updated.join(eol), 'utf8');
  return listPhpExtensions(phpDir);
}

function readEditableConfig(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error('Không tìm thấy tệp cấu hình.');
  }
  return {
    path: filePath,
    content: fs.readFileSync(filePath, 'utf8'),
    hasBackup: fs.existsSync(`${filePath}.bak`)
  };
}

function writeEditableConfig(filePath, content) {
  if (!filePath) throw new Error('Thiếu đường dẫn tệp cấu hình.');
  if (typeof content !== 'string') throw new Error('Nội dung cấu hình không hợp lệ.');
  if (fs.existsSync(filePath)) {
    fs.copyFileSync(filePath, `${filePath}.bak`);
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
  return { path: filePath, savedAt: new Date().toISOString(), bytes: Buffer.byteLength(content, 'utf8') };
}

module.exports = {
  listPhpExtensions,
  setPhpExtension,
  readEditableConfig,
  writeEditableConfig
};
