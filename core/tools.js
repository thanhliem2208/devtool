const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { render } = require('./template');

function preparePhpMyAdmin(paths, settings) {
  if (!fs.existsSync(path.join(paths.bin, 'phpmyadmin', 'index.php'))) return;
  const directory = path.join(paths.data, 'phpmyadmin');
  const temporary = path.join(directory, 'tmp');
  fs.mkdirSync(temporary, { recursive: true });
  const secret = path.join(directory, 'secret');
  if (!fs.existsSync(secret)) fs.writeFileSync(secret, randomBytes(24).toString('base64'), { flag: 'wx' });
  const pmaSecret = fs.readFileSync(secret, 'utf8');
  if (!/^[A-Za-z0-9+/]{32}$/.test(pmaSecret)) throw new Error('Secret phpMyAdmin không hợp lệ.');
  const pmaTemp = temporary.replaceAll('\\', '/').replaceAll("'", "\\'");
  const config = render(fs.readFileSync(path.join(paths.templates, 'pma.config.tpl'), 'utf8'), { mysqlPort: settings.mysqlPort, pmaTemp, pmaSecret });
  const target = path.join(paths.bin, 'phpmyadmin', 'config.inc.php');
  const staging = target + '.tmp';
  try { fs.writeFileSync(staging, config); fs.renameSync(staging, target); }
  finally { fs.rmSync(staging, { force: true }); }
}

module.exports = { preparePhpMyAdmin };
