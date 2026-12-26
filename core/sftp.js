const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { parseListOutput } = require('./ftp');

function escapeBatchArg(val) {
  return `"${String(val ?? '').replace(/\\/g, '/').replace(/"/g, '\\"')}"`;
}

function normalizePosix(remotePath, fallback = '/') {
  const normalized = path.posix.normalize('/' + String(remotePath || fallback).replace(/\\/g, '/')).replace(/\/+$/, '');
  return normalized || '/';
}

function createAskPassScript(password) {
  const id = crypto.randomBytes(6).toString('hex');
  const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-sftp-'));
  const pwFile = path.join(scriptDir, `pw_${id}.txt`);
  fs.writeFileSync(pwFile, String(password ?? ''), { encoding: 'utf8', mode: 0o600 });
  if (process.platform === 'win32') {
    const batFile = path.join(scriptDir, `ask_${id}.cmd`);
    const lines = [
      '@echo off',
      `type "${pwFile}"`
    ];
    fs.writeFileSync(batFile, lines.join('\r\n'), 'utf8');
    return { scriptDir, scriptPath: batFile };
  }
  const shFile = path.join(scriptDir, `ask_${id}.sh`);
  fs.writeFileSync(shFile, `#!/bin/sh\ncat "${pwFile}"\n`, { encoding: 'utf8', mode: 0o700 });
  return { scriptDir, scriptPath: shFile };
}

class SftpClient {
  constructor(options = {}) {
    this.host = String(options.host || '').trim();
    this.port = Number(options.port) || 22;
    this.user = String(options.user || '').trim();
    this.password = String(options.password || '');
    this.timeout = Number(options.timeout) || 30000;
    this.sftpBin = process.platform === 'win32' ? 'sftp.exe' : 'sftp';
    this.verifiedDirs = new Set();
  }

  runBatch(commands, { allowFailure = false } = {}) {
    return new Promise((resolve, reject) => {
      if (!this.host || !this.user) {
        reject(new Error('Vui lòng nhập đầy đủ SFTP Host và User.'));
        return;
      }
      const batchFile = path.join(os.tmpdir(), `mystack-sftp-batch-${crypto.randomBytes(6).toString('hex')}.txt`);
      fs.writeFileSync(batchFile, `${commands.join('\n')}\n`, 'utf8');

      let ask = null;
      const env = { ...process.env };
      if (this.password) {
        ask = createAskPassScript(this.password);
        env.SSH_ASKPASS = ask.scriptPath;
        env.SSH_ASKPASS_REQUIRE = 'force';
        env.DISPLAY = env.DISPLAY || 'mystack:0';
      }

      const args = [
        '-P', String(this.port),
        '-o', 'StrictHostKeyChecking=accept-new',
        '-o', 'ConnectTimeout=15',
        '-o', this.password ? 'BatchMode=no' : 'BatchMode=yes',
        '-b', batchFile,
        `${this.user}@${this.host}`
      ];

      execFile(this.sftpBin, args, { env, timeout: this.timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
        fs.rmSync(batchFile, { force: true });
        if (ask) fs.rmSync(ask.scriptDir, { recursive: true, force: true });
        if (err && !allowFailure) {
          const detail = String(stderr || err.message || '').trim();
          const outErr = new Error(detail || 'Lỗi thực thi lệnh SFTP.');
          if (/No such file|not found/i.test(detail)) outErr.notFound = true;
          reject(outErr);
          return;
        }
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || ''), error: err || null });
      });
    });
  }

  async connect() {
    await this.runBatch(['pwd']);
    return this;
  }

  async ensureDir(remoteDir) {
    const normalized = normalizePosix(remoteDir, '/');
    if (this.verifiedDirs.has(normalized)) return;
    if (normalized === '/') {
      this.verifiedDirs.add('/');
      return;
    }
    const parts = normalized.split('/').filter(Boolean);
    let current = '';
    const cmds = [];
    for (const part of parts) {
      current += '/' + part;
      if (this.verifiedDirs.has(current)) continue;
      cmds.push(`-mkdir ${escapeBatchArg(current)}`);
      this.verifiedDirs.add(current);
    }
    if (cmds.length) await this.runBatch(cmds);
  }

  async uploadBuffer(buffer, remoteFilePath) {
    const tmp = path.join(os.tmpdir(), `mystack-sftp-up-${crypto.randomBytes(6).toString('hex')}`);
    fs.writeFileSync(tmp, buffer);
    try {
      await this.uploadFile(tmp, remoteFilePath);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }

  async uploadFile(localPath, remoteFilePath) {
    const posixPath = normalizePosix(remoteFilePath, '/');
    await this.ensureDir(path.posix.dirname(posixPath));
    await this.runBatch([`put ${escapeBatchArg(localPath)} ${escapeBatchArg(posixPath)}`]);
  }

  async downloadBuffer(remoteFilePath) {
    const tmp = path.join(os.tmpdir(), `mystack-sftp-dl-${crypto.randomBytes(6).toString('hex')}`);
    try {
      await this.downloadFile(remoteFilePath, tmp);
      return fs.readFileSync(tmp);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }

  async downloadFile(remoteFilePath, localDestPath) {
    const posixPath = normalizePosix(remoteFilePath, '/');
    fs.mkdirSync(path.dirname(localDestPath), { recursive: true });
    await this.runBatch([`get ${escapeBatchArg(posixPath)} ${escapeBatchArg(localDestPath)}`]);
    const size = fs.existsSync(localDestPath) ? fs.statSync(localDestPath).size : 0;
    return { path: localDestPath, size };
  }

  async listDir(remoteDir = '/') {
    const normalized = normalizePosix(remoteDir, '/');
    const res = await this.runBatch([`ls -la ${escapeBatchArg(normalized)}`]);
    const lines = res.stdout.split(/\r?\n/).filter(line => !line.startsWith('sftp>'));
    return {
      currentPath: normalized,
      entries: parseListOutput(lines.join('\n'))
    };
  }

  async fileExists(remoteFilePath) {
    const posixPath = normalizePosix(remoteFilePath, '/');
    const dir = path.posix.dirname(posixPath);
    const base = path.posix.basename(posixPath);
    try {
      const listing = await this.listDir(dir);
      const found = listing.entries.find(e => !e.isDirectory && e.name === base);
      return found ? { exists: true, size: found.size } : { exists: false, size: 0 };
    } catch {
      return { exists: false, size: 0 };
    }
  }

  async deleteFile(remoteFilePath) {
    const posixPath = normalizePosix(remoteFilePath, '/');
    await this.runBatch([`rm ${escapeBatchArg(posixPath)}`]);
  }

  async deleteDir(remoteDir) {
    const posixPath = normalizePosix(remoteDir, '/');
    await this.runBatch([`rmdir ${escapeBatchArg(posixPath)}`]);
    this.verifiedDirs.delete(posixPath);
  }

  async close() {}
}

module.exports = { SftpClient };
