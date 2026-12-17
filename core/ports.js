const net = require('node:net');
const { execFile } = require('node:child_process');

function parseNetstat(output) {
  return output.split(/\r?\n/).map(line => {
    const match = line.match(/^\s*TCP\s+[^:]+:(\d+)\s+[^\s]+\s+LISTENING\s+(\d+)/i);
    return match ? { port: Number(match[1]), pid: Number(match[2]) } : null;
  }).filter(Boolean);
}

function listListeningPorts() {
  return new Promise((resolve, reject) => execFile('netstat', ['-ano', '-p', 'tcp'], { windowsHide: true }, (error, stdout) => error ? reject(error) : resolve(parseNetstat(stdout))));
}

function checkPort(port, host = '127.0.0.1') {
  return new Promise(resolve => {
    const server = net.createServer().once('error', () => resolve(false)).once('listening', () => server.close(() => resolve(true))).listen(port, host);
  });
}

function waitForPort(port, timeout = 10000, host = '127.0.0.1') {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => checkPort(port, host).then(open => {
      if (!open) return resolve(true);
      if (Date.now() - started >= timeout) return reject(new Error(`Timed out waiting for port ${port}`));
      setTimeout(check, 100);
    }).catch(reject);
    check();
  });
}

module.exports = { parseNetstat, listListeningPorts, checkPort, waitForPort };
