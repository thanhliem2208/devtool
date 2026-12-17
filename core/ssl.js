const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { randomBytes, X509Certificate, createPrivateKey, createPublicKey } = require('node:crypto');
const { validName } = require('./sites');
const { render } = require('./template');

function run(executable, args, options = {}) {
  return new Promise((resolve, reject) => execFile(executable, args, { cwd: options.cwd, timeout: 30000, windowsHide: true }, (error, stdout, stderr) => error ? reject(new Error(stderr.trim() || error.message)) : resolve(stdout)));
}

function sslConfig(paths, host) {
  const file = path.join(paths.templates, 'ssl', 'openssl.cnf.tpl');
  return render(fs.readFileSync(file, 'utf8'), { host });
}

function findOpenSSL(paths, configured) {
  const candidates = [configured, path.join(paths.bin, 'apache', 'apache24', 'bin', 'openssl.exe'), path.join(paths.bin, 'apache', 'bin', 'openssl.exe')].filter(Boolean);
  const found = candidates.find(file => fs.existsSync(file));
  if (!found) throw new Error('Thiếu OpenSSL. Cài Apache Lounge có bin/openssl.exe trước khi bật HTTPS.');
  return found;
}

function certificatePaths(paths, site) {
  if (!validName(site.name) || typeof site.host !== 'string' || site.host.length > 253 || !site.host.split('.').every(validName)) throw new Error('Tên site hoặc hostname SSL không hợp lệ.');
  const directory = path.join(paths.data, 'ssl', 'sites', site.name, site.host);
  return { directory, key: path.join(directory, 'site.key'), cert: path.join(directory, 'site.crt'), caDirectory: path.join(paths.data, 'ssl', 'ca'), caKey: path.join(paths.data, 'ssl', 'ca', 'ca.key'), caCert: path.join(paths.data, 'ssl', 'ca', 'ca.crt') };
}

function existingCertificates(paths, sites) {
  const certificates = new Map();
  for (const site of sites.filter(site => site.https)) {
    const value = certificatePaths(paths, site);
    if (fs.existsSync(value.cert) && fs.existsSync(value.key)) certificates.set(site.name, { ...value, host: site.host });
  }
  return certificates;
}

async function ensureCA(paths, openssl) {
  const target = certificatePaths(paths, { name: 'ca', host: 'localhost' });
  if (fs.existsSync(target.caDirectory)) {
    if (!validCertificate(target.caCert, target.caKey, null, true)) throw new Error('CA bị thiếu, hỏng hoặc sắp hết hạn. Sao lưu data/ssl và tạo CA mới, rồi nhập lại CA vào trình duyệt.');
    return target;
  }
  fs.mkdirSync(path.dirname(target.caDirectory), { recursive: true });
  const staging = fs.mkdtempSync(path.join(path.dirname(target.caDirectory), '.ca-'));
  try {
    fs.writeFileSync(path.join(staging, 'openssl.cnf'), sslConfig(paths, 'localhost'));
    await run(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.crt', '-sha256', '-days', '3650', '-config', 'openssl.cnf', '-section', 'ca_req'], { cwd: staging });
    fs.chmodSync(path.join(staging, 'ca.key'), 0o600);
    fs.renameSync(staging, target.caDirectory);
  } finally { fs.rmSync(staging, { recursive: true, force: true }); }
  return target;
}

function validCertificate(cert, key, ca, isCA = false, host) {
  try {
    const certificate = new X509Certificate(fs.readFileSync(cert));
    const privateKey = createPrivateKey(fs.readFileSync(key));
    return certificate.ca === isCA && Date.parse(certificate.validFrom) <= Date.now() && Date.parse(certificate.validTo) > Date.now() + 30 * 86400000
      && certificate.publicKey.export({ type: 'spki', format: 'pem' }) === createPublicKey(privateKey).export({ type: 'spki', format: 'pem' })
      && (!host || certificate.checkHost(host) === host)
      && certificate.verify(ca ? new X509Certificate(fs.readFileSync(ca)).publicKey : certificate.publicKey);
  } catch { return false; }
}

async function prepareSiteCertificate(paths, site, configuredOpenSSL) {
  const target = certificatePaths(paths, site);
  const openssl = findOpenSSL(paths, configuredOpenSSL);
  const ca = await ensureCA(paths, openssl);
  fs.mkdirSync(target.directory, { recursive: true });
  if (validCertificate(target.cert, target.key, ca.caCert, false, site.host)) return target;
  const staging = fs.mkdtempSync(path.join(target.directory, '.issue-'));
  try {
    const config = path.join(staging, 'openssl.cnf');
    fs.writeFileSync(config, sslConfig(paths, site.host));
    const key = path.join(staging, 'site.key');
    const cert = path.join(staging, 'site.crt');
    await run(openssl, ['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'site.key', '-out', 'site.csr', '-config', 'openssl.cnf', '-section', 'site_req'], { cwd: staging });
    await run(openssl, ['x509', '-req', '-in', 'site.csr', '-CA', path.relative(staging, ca.caCert), '-CAkey', path.relative(staging, ca.caKey), '-set_serial', '0x' + randomBytes(16).toString('hex'), '-out', 'site.crt', '-days', '365', '-sha256', '-extfile', 'openssl.cnf', '-extensions', 'server_cert'], { cwd: staging });
    if (!validCertificate(cert, key, ca.caCert, false, site.host)) throw new Error('Không xác minh được chứng chỉ mới.');
    fs.chmodSync(key, 0o600);
    fs.renameSync(key, target.key);
    fs.renameSync(cert, target.cert);
  } finally { fs.rmSync(staging, { recursive: true, force: true }); }
  return { ...target, host: site.host };
}

async function prepareCertificates(paths, sites) {
  const certificates = new Map();
  for (const site of sites.filter(site => site.https)) certificates.set(site.name, await prepareSiteCertificate(paths, site));
  return certificates;
}

async function trustCA(paths, configuredOpenSSL) {
  const openssl = findOpenSSL(paths, configuredOpenSSL);
  const ca = await ensureCA(paths, openssl);
  if (process.platform !== 'win32') throw new Error('Nhập CA tự động chỉ hỗ trợ Windows.');
  await run('certutil.exe', ['-addstore', '-user', 'Root', ca.caCert]);
  return ca.caCert;
}

module.exports = { certificatePaths, existingCertificates, ensureCA, prepareSiteCertificate, prepareCertificates, trustCA, findOpenSSL };
