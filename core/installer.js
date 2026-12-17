const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { render } = require('./template');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

function safeId(id) {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('Invalid service id');
  return id;
}

function extractZip(archive, destination) {
  fs.mkdirSync(destination, { recursive: true });
  return new Promise((resolve, reject) => {
    const command = process.platform === 'win32' ? 'powershell.exe' : 'unzip';
    const args = process.platform === 'win32' ? ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'Stop'; Expand-Archive -LiteralPath '${archive.replaceAll("'", "''")}' -DestinationPath '${destination.replaceAll("'", "''")}' -Force`] : ['-q', archive, '-d', destination];
    execFile(command, args, { windowsHide: true }, error => error ? reject(new Error('Không giải nén được ZIP. Hãy chọn ZIP hợp lệ, tải đủ và đúng thành phần.')) : resolve(destination));
  });
}

function findRoot(directory) {
  const entries = fs.readdirSync(directory, { withFileTypes: true });
  const files = entries.filter(entry => entry.isFile());
  const folders = entries.filter(entry => entry.isDirectory());
  return files.length ? directory : folders.length === 1 ? path.join(directory, folders[0].name) : directory;
}

async function installZip(archive, destination, options = {}) {
  if (!fs.existsSync(archive)) throw new Error('Archive does not exist');
  const target = path.resolve(destination);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const staging = fs.mkdtempSync(path.join(path.dirname(target), '.mystack-install-'));
  try {
    await extractZip(archive, staging);
    const source = options.zipRoot ? path.join(staging, options.zipRoot) : findRoot(staging);
    if (!path.resolve(source).startsWith(staging + path.sep) && source !== staging) throw new Error('Invalid archive root');
    if (!fs.existsSync(source)) throw new Error('Archive root does not exist');
    if (options.check && !options.check.some(file => fs.existsSync(path.join(source, file)))) throw new Error('ZIP không chứa binary đúng loại. Chọn gói Windows x64 tương ứng.');
    if (fs.existsSync(target) && fs.readdirSync(target).length) throw new Error('Thư mục cài đã có dữ liệu. Di chuyển bản cũ trước khi cài lại.');
    if (fs.existsSync(target)) fs.rmdirSync(target);
    if (source === staging) {
      fs.mkdirSync(target, { recursive: true });
      for (const entry of fs.readdirSync(source)) fs.renameSync(path.join(source, entry), path.join(target, entry));
    } else fs.renameSync(source, target);
    return target;
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

async function applyPostInstall(service, root, variables = {}, sourceRoot = root) {
  const context = { ...variables, root, bin: path.join(root, 'bin'), data: path.join(root, 'data'), runtime: path.join(root, 'runtime'), logs: path.join(root, 'logs'), www: path.join(root, 'www'), phpRuntime: service.id };
  for (const item of service.postInstall?.templates ?? []) {
    const source = path.resolve(sourceRoot, item.from);
    const destination = path.resolve(root, render(item.to, context));
    if (!fs.existsSync(source)) throw new Error(`Template does not exist: ${item.from}`);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    if (!fs.existsSync(destination)) fs.writeFileSync(destination, render(fs.readFileSync(source, 'utf8'), context));
  }
  for (const item of service.postInstall?.downloads ?? []) {
    const destination = path.resolve(root, render(item.to, context));
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    const response = await fetch(render(item.url, context), { signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`Download failed: ${response.status} ${response.statusText}`);
    fs.writeFileSync(destination, Buffer.from(await response.arrayBuffer()));
  }
  return context;
}

async function downloadArchive(url, destination, onProgress = () => {}) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('Dùng đường dẫn tải HTTPS trực tiếp đến ZIP');
  const partial = destination + '.part';
  try {
    const response = await fetch(parsed, { signal: AbortSignal.timeout(600000) });
    if (!response.ok || !response.body || new URL(response.url).protocol !== 'https:') throw new Error(`Tải ZIP thất bại (HTTP ${response.status})`);
    const total = Number(response.headers.get('content-length')) || 0;
    let received = 0;
    const progress = new Transform({ transform(chunk, _encoding, callback) { received += chunk.length; onProgress({ received, total }); callback(null, chunk); } });
    await pipeline(Readable.fromWeb(response.body), progress, fs.createWriteStream(partial, { flags: 'wx' }));
    fs.renameSync(partial, destination);
    return destination;
  } finally {
    fs.rmSync(partial, { force: true });
  }
}

async function installPhar(source, destination, onProgress) {
  if (fs.existsSync(destination)) throw new Error('Composer đã có dữ liệu. Di chuyển bản cũ trước khi cài lại.');
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const staging = path.join(fs.mkdtempSync(path.join(path.dirname(destination), '.phar-')), 'composer.phar');
  try {
    if (/^https?:/i.test(source)) await downloadArchive(source, staging, onProgress);
    else fs.copyFileSync(source, staging);
    const header = Buffer.alloc(512);
    const descriptor = fs.openSync(staging, 'r');
    try { fs.readSync(descriptor, header, 0, header.length, 0); } finally { fs.closeSync(descriptor); }
    if (!header.toString().includes('<?php')) throw new Error('File không phải Composer PHAR hợp lệ.');
    fs.renameSync(staging, destination);
  } finally { fs.rmSync(path.dirname(staging), { recursive: true, force: true }); }
}

module.exports = { safeId, extractZip, installZip, findRoot, applyPostInstall, downloadArchive, installPhar };
