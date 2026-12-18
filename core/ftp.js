const fs = require('node:fs');
const net = require('node:net');
const tls = require('node:tls');
const path = require('node:path');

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

  async deleteFile(remoteFilePath) {
    const posixPath = path.posix.normalize('/' + String(remoteFilePath).replace(/\\/g, '/'));
    try {
      await this.command(`DELE ${posixPath}`);
    } catch {
      await this.command(`CWD ${path.posix.dirname(posixPath)}`);
      await this.command(`DELE ${path.posix.basename(posixPath)}`);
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

module.exports = { FtpClient, parsePasv, isPrivateIp };
