const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

function safeId(id) {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('Invalid service id');
  return id;
}

function extractZip(archive, destination) {
  fs.mkdirSync(destination, { recursive: true });
  return new Promise((resolve, reject) => {
    const command = process.platform === 'win32' ? 'powershell.exe' : 'unzip';
    const args = process.platform === 'win32' ? ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${archive.replaceAll("'", "''")}' -DestinationPath '${destination.replaceAll("'", "''")}' -Force`] : ['-q', archive, '-d', destination];
    execFile(command, args, { windowsHide: true }, error => error ? reject(error) : resolve(destination));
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
  const staging = fs.mkdtempSync(path.join(path.dirname(target), '.mystack-install-'));
  try {
    await extractZip(archive, staging);
    const source = options.zipRoot ? path.join(staging, options.zipRoot) : findRoot(staging);
    if (!fs.existsSync(source)) throw new Error('Archive root does not exist');
    fs.mkdirSync(target, { recursive: true });
    fs.cpSync(source, target, { recursive: true });
    return target;
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

module.exports = { safeId, extractZip, installZip, findRoot };
