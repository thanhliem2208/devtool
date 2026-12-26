const fs = require('node:fs');
const net = require('node:net');
const tls = require('node:tls');
const path = require('node:path');

function parseListLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed || /^total\s+\d+$/i.test(trimmed)) return null;

  const unixMatch = trimmed.match(/^([dl\-cbps])([rwxstST\-]{9})\s+\d+\s+\S+\s+\S+\s+(\d+)\s+([A-Za-z]{3}\s+\d{1,2}\s+(?:\d{2}:\d{2}|\d{4}))\s+(.+)$/);
  if (unixMatch) {
    const typeChar = unixMatch[1];
    let name = unixMatch[5].trim();
    if (typeChar === 'l' && name.includes(' -> ')) {
      name = name.split(' -> ')[0].trim();
    }
    if (!name || name === '.' || name === '..') return null;
    return {
      name,
      isDirectory: typeChar === 'd' || typeChar === 'l',
      isSymlink: typeChar === 'l',
      size: Number(unixMatch[3]) || 0,
      modified: unixMatch[4].replace(/\s+/g, ' ').trim(),
      permissions: typeChar + unixMatch[2]
    };
  }

  const winMatch = trimmed.match(/^(\d{2}-\d{2}-\d{2,4}\s+\d{2}:\d{2}(?:AM|PM)?)\s+(<DIR>|\d+)\s+(.+)$/i);
  if (winMatch) {
    const isDir = winMatch[2].toUpperCase() === '<DIR>';
    const name = winMatch[3].trim();
    if (!name || name === '.' || name === '..') return null;
    return {
      name,
      isDirectory: isDir,
      isSymlink: false,
      size: isDir ? 0 : (Number(winMatch[2]) || 0),
      modified: winMatch[1].replace(/\s+/g, ' ').trim(),
      permissions: ''
    };
  }

  return null;
}

function parseListOutput(rawText) {
  const entries = [];
  for (const line of String(rawText || '').split(/\r?\n/)) {
    const parsed = parseListLine(line);
    if (parsed) entries.push(parsed);
  }
  entries.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
  return entries;
}

function isPrivateIp(ip) {
  return /^(10\.|127\.|192\.168\.|0\.0\.0\.0|172\.(1[6-9]|2\d|3[0-1])\.)/.test(ip);
}

function parsePasv(message, fallbackHost) {
  const match = message.match(/\((\d+),(\d+),(\d+),(\d+),(\d+),(\d+)\)/);
  if (!match) throw new Error(`Không phân tích được phản hồi PASV: ${message}`);
  const ip = `${match[1]}.${match[2]}.${match[3]}.${match[4]}`;
  const port = Number(match[5]) * 256 + Number(match[6]);
  const host = isPrivateIp(ip) && !isPrivateIp(fallbackHost) ? fallbackHost : ip;
  return { host, port };
}

class FtpClient {
  constructor(options = {}) {
    this.host = options.host || '';
    this.port = Number(options.port) || 21;
    this.user = options.user || 'anonymous';
    this.password = options.password || '';
    this.secure = options.protocol === 'ftps';
    this.timeout = options.timeout || 25000;
    this.socket = null;
    this.buffer = '';
    this.pending = null;
    this.verifiedDirs = new Set();
  }

  attachSocket(sock) {
    this.socket = sock;
    this.buffer = '';
    sock.setTimeout(this.timeout);
    sock.on('data', chunk => {
      this.buffer += chunk.toString('utf8');
      this.drainBuffer();
    });
    sock.on('error', err => {
      if (this.pending) {
        const { reject } = this.pending;
        this.pending = null;
        reject(err);
      }
    });
    sock.on('timeout', () => {
      if (this.pending) {
        const { reject } = this.pending;
        this.pending = null;
        reject(new Error('Kết nối FTP hết thời gian chờ (timeout).'));
      }
    });
    sock.on('close', () => {
      if (this.pending) {
        const { reject } = this.pending;
        this.pending = null;
        reject(new Error('Kết nối FTP đã bị đóng bất ngờ.'));
      }
    });
  }

  drainBuffer() {
    if (!this.pending) return;
    const lines = this.buffer.split(/\r?\n/);
    if (!this.buffer.endsWith('\n')) {
      this.buffer = lines.pop();
    } else {
      lines.pop();
      this.buffer = '';
    }
    for (const line of lines) {
      if (!line) continue;
      this.pending.lines.push(line);
      const endMatch = line.match(/^(\d{3}) (.*)$/);
      if (endMatch) {
        const code = Number(endMatch[1]);
        const full = this.pending.lines.join('\n');
        const { resolve, reject } = this.pending;
        this.pending = null;
        if (code >= 400) reject(new Error(full));
        else resolve({ code, message: full });
        return;
      }
    }
  }

  readReply() {
    return new Promise((resolve, reject) => {
      this.pending = { lines: [], resolve, reject };
      this.drainBuffer();
    });
  }

  async command(cmd) {
    if (!this.socket) throw new Error('Chưa kết nối tới máy chủ FTP.');
    const wait = this.readReply();
    this.socket.write(`${cmd}\r\n`, 'utf8');
    return wait;
  }

  async connect() {
    if (!this.host) throw new Error('Vui lòng nhập địa chỉ FTP host.');
    await new Promise((resolve, reject) => {
      const sock = net.connect({ host: this.host, port: this.port });
      const onErr = err => reject(err);
      sock.once('error', onErr);
      sock.once('connect', () => {
        sock.removeListener('error', onErr);
        this.attachSocket(sock);
        resolve();
      });
    });

    await this.readReply();

    if (this.secure) {
      await this.command('AUTH TLS');
      const tlsSocket = await new Promise((resolve, reject) => {
        const raw = this.socket;
        raw.removeAllListeners('data');
        raw.removeAllListeners('error');
        raw.removeAllListeners('timeout');
        raw.removeAllListeners('close');
        const upgraded = tls.connect({
          socket: raw,
          servername: net.isIP(this.host) ? undefined : this.host,
          rejectUnauthorized: false
        });
        upgraded.once('error', reject);
        upgraded.once('secureConnect', () => resolve(upgraded));
      });
      this.attachSocket(tlsSocket);
      await this.command('PBSZ 0');
      await this.command('PROT P');
    }

    const userRes = await this.command(`USER ${this.user}`);
    if (userRes.code === 331) {
      await this.command(`PASS ${this.password}`);
    }
    await this.command('TYPE I');
    try {
      await this.command('OPTS UTF8 ON');
    } catch {}
    return this;
  }

  async openDataSocket() {
    const pasvRes = await this.command('PASV');
    const target = parsePasv(pasvRes.message, this.host);
    return new Promise((resolve, reject) => {
      const opts = { host: target.host, port: target.port };
      const sock = this.secure
        ? tls.connect({ ...opts, servername: net.isIP(this.host) ? undefined : this.host, rejectUnauthorized: false })
        : net.connect(opts);
      sock.setTimeout(this.timeout);
      sock.once('error', reject);
      sock.once('timeout', () => reject(new Error('Kết nối dữ liệu FTP timeout.')));
      sock.once(this.secure ? 'secureConnect' : 'connect', () => resolve(sock));
    });
  }

  async ensureDir(remoteDir) {
    const normalized = path.posix.normalize('/' + String(remoteDir || '').replace(/\\/g, '/')).replace(/\/+$/, '') || '/';
    if (this.verifiedDirs.has(normalized)) return;
    if (normalized === '/') {
      await this.command('CWD /');
      this.verifiedDirs.add('/');
      return;
    }
    const parts = normalized.split('/').filter(Boolean);
    let current = '';
    for (const part of parts) {
      current += '/' + part;
      if (this.verifiedDirs.has(current)) continue;
      try {
        await this.command(`CWD ${current}`);
      } catch {
        await this.command(`MKD ${current}`);
        await this.command(`CWD ${current}`);
      }
      this.verifiedDirs.add(current);
    }
  }

  async uploadBuffer(buffer, remoteFilePath) {
    const posixPath = path.posix.normalize('/' + String(remoteFilePath).replace(/\\/g, '/'));
    const dir = path.posix.dirname(posixPath);
    const base = path.posix.basename(posixPath);
    await this.ensureDir(dir);

    const dataSock = await this.openDataSocket();
    const storPromise = this.command(`STOR ${base}`);
    const preReply = await storPromise;
    if (preReply.code !== 150 && preReply.code !== 125) {
      dataSock.destroy();
      throw new Error(preReply.message);
    }

    const doneReply = this.readReply();
    await new Promise((resolve, reject) => {
      dataSock.once('error', reject);
      dataSock.end(buffer, resolve);
    });
    await doneReply;
  }

  async uploadFile(localPath, remoteFilePath) {
    const posixPath = path.posix.normalize('/' + String(remoteFilePath).replace(/\\/g, '/'));
    const dir = path.posix.dirname(posixPath);
    const base = path.posix.basename(posixPath);
    await this.ensureDir(dir);

    const dataSock = await this.openDataSocket();
    const preReply = await this.command(`STOR ${base}`);
    if (preReply.code !== 150 && preReply.code !== 125) {
      dataSock.destroy();
      throw new Error(preReply.message);
    }

    const doneReply = this.readReply();
    await new Promise((resolve, reject) => {
      const stream = fs.createReadStream(localPath);
      stream.once('error', reject);
      dataSock.once('error', reject);
      dataSock.once('finish', resolve);
      stream.pipe(dataSock);
    });
    await doneReply;
  }

  async listDir(remoteDir = '/') {
    const normalized = path.posix.normalize('/' + String(remoteDir || '/').replace(/\\/g, '/')).replace(/\/+$/, '') || '/';
    try {
      await this.command(`CWD ${normalized}`);
    } catch (err) {
      if (/^550\b/.test(String(err.message || ''))) {
        err.notFound = true;
      }
      throw err;
    }
    const dataSock = await this.openDataSocket();
    const listPromise = this.command('LIST');
    const chunks = [];
    const dataDone = new Promise((resolve, reject) => {
      dataSock.on('data', chunk => chunks.push(chunk));
      dataSock.once('error', reject);
      dataSock.once('end', resolve);
      dataSock.once('close', resolve);
    });
    const preReply = await listPromise;
    if (preReply.code !== 150 && preReply.code !== 125) {
      dataSock.destroy();
      throw new Error(preReply.message);
    }
    const doneReply = this.readReply();
    await dataDone;
    await doneReply;
    const raw = Buffer.concat(chunks).toString('utf8');
    return {
      currentPath: normalized,
      entries: parseListOutput(raw)
    };
  }

  async downloadBuffer(remoteFilePath) {
    const posixPath = path.posix.normalize('/' + String(remoteFilePath).replace(/\\/g, '/'));
    const dir = path.posix.dirname(posixPath);
    const base = path.posix.basename(posixPath);
    try {
      await this.command(`CWD ${dir}`);
    } catch (err) {
      if (/^550\b/.test(String(err.message || ''))) {
        err.notFound = true;
      }
      throw err;
    }

    const dataSock = await this.openDataSocket();
    const retrPromise = this.command(`RETR ${base}`);
    const chunks = [];
    const dataDone = new Promise((resolve, reject) => {
      dataSock.on('data', chunk => chunks.push(chunk));
      dataSock.once('error', reject);
      dataSock.once('end', resolve);
      dataSock.once('close', resolve);
    });
    let preReply;
    try {
      preReply = await retrPromise;
    } catch (err) {
      dataSock.destroy();
      if (/^550\b/.test(String(err.message || ''))) {
        err.notFound = true;
      }
      throw err;
    }
    if (preReply.code !== 150 && preReply.code !== 125) {
      dataSock.destroy();
      throw new Error(preReply.message);
    }
    const doneReply = this.readReply();
    await dataDone;
    await doneReply;
    return Buffer.concat(chunks);
  }

  async downloadFile(remoteFilePath, localDestPath) {
    const buffer = await this.downloadBuffer(remoteFilePath);
    fs.mkdirSync(path.dirname(localDestPath), { recursive: true });
    fs.writeFileSync(localDestPath, buffer);
    return { path: localDestPath, size: buffer.length };
  }

  async fileExists(remoteFilePath) {
    const posixPath = path.posix.normalize('/' + String(remoteFilePath).replace(/\\/g, '/'));
    try {
      const res = await this.command(`SIZE ${posixPath}`);
      const match = res.message.match(/^213\s+(\d+)/m);
      return { exists: true, size: match ? Number(match[1]) : 0 };
    } catch (err) {
      const msg = String(err.message || '');
      if (/^550\b/.test(msg)) {
        return { exists: false, size: 0 };
      }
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
  }

  async deleteDir(remoteDir) {
    const posixPath = path.posix.normalize('/' + String(remoteDir).replace(/\\/g, '/')).replace(/\/+$/, '') || '/';
    await this.command(`RMD ${posixPath}`);
    this.verifiedDirs.delete(posixPath);
  }

  async deleteFile(remoteFilePath) {
    const posixPath = path.posix.normalize('/' + String(remoteFilePath).replace(/\\/g, '/'));
    try {
      await this.command(`DELE ${posixPath}`);
    } catch (err) {
      try {
        await this.command(`CWD ${path.posix.dirname(posixPath)}`);
        await this.command(`DELE ${path.posix.basename(posixPath)}`);
      } catch (innerErr) {
        if (/^550\b/.test(String(innerErr.message || '')) || /^550\b/.test(String(err.message || ''))) {
          innerErr.notFound = true;
        }
        throw innerErr;
      }
    }
  }

  async close() {
    if (!this.socket) return;
    try {
      await this.command('QUIT');
    } catch {}
    try {
      this.socket.destroy();
    } catch {}
    this.socket = null;
  }
}

module.exports = { FtpClient, parsePasv, isPrivateIp, parseListLine, parseListOutput };
