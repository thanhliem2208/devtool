const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { load, validName } = require('./sites');

function prepareTerminal(paths, settings, services, siteName) {
  if (!validName(siteName)) throw new Error('Tên site không hợp lệ.');
  const site = load(paths.sites, paths.www, settings.tld, settings.phpRuntime).find(item => item.name === siteName);
  if (!site) throw new Error('Không tìm thấy site trong www/.');
  const runtime = services.get(site.php);
  if (!runtime || runtime.kind !== 'php') throw new Error('PHP runtime của site chưa được đăng ký.');
  const phpDirectory = runtime.installDir ? path.resolve(paths.root, runtime.installDir) : path.join(paths.bin, 'php', site.php);
  const phpExe = path.join(phpDirectory, 'php.exe');
  if (!fs.existsSync(phpExe)) throw new Error('Cài PHP của site trước khi mở terminal.');
  const phpIni = path.join(phpDirectory, 'php.ini');
  const hasIni = fs.existsSync(phpIni);
  const composer = path.join(paths.bin, 'composer', 'composer.phar');
  const shimDirectory = path.join(paths.runtime, 'terminal', site.php);
  fs.mkdirSync(shimDirectory, { recursive: true });
  const cmdShim = hasIni
    ? '@"%MYSTACK_PHP_EXE%" -c "%PHPRC%\\php.ini" "%MYSTACK_COMPOSER%" %*\r\n'
    : '@"%MYSTACK_PHP_EXE%" "%MYSTACK_COMPOSER%" %*\r\n';
  fs.writeFileSync(path.join(shimDirectory, 'composer.cmd'), cmdShim);
  const psShim = hasIni
    ? '$ini = Join-Path $env:PHPRC "php.ini"\r\nif (Test-Path $ini) { & $env:MYSTACK_PHP_EXE -c $ini $env:MYSTACK_COMPOSER @args } else { & $env:MYSTACK_PHP_EXE $env:MYSTACK_COMPOSER @args }\r\n'
    : '& $env:MYSTACK_PHP_EXE $env:MYSTACK_COMPOSER @args\r\n';
  fs.writeFileSync(path.join(shimDirectory, 'composer.ps1'), psShim);
  const file = path.join(shimDirectory, 'terminal.cmd');
  fs.copyFileSync(path.join(paths.templates, 'terminal-env.cmd.tpl'), file);
  const env = {
    ...process.env,
    PHPRC: phpDirectory,
    MYSTACK_SITE: site.name,
    MYSTACK_PHP: site.php,
    MYSTACK_PHP_EXE: phpExe,
    MYSTACK_COMPOSER: composer,
    MYSTACK_TERMINAL: file
  };
  const server = settings.databaseServer ?? 'mariadb';
  if (!['mariadb', 'mysql'].includes(server)) throw new Error('Kiểu máy chủ database không hợp lệ.');
  const mysqlVer = settings.mysqlVersion || 'mysql84';
  const dbDirs = server === 'mysql' ? [path.join(paths.bin, 'mysql', mysqlVer, 'bin'), path.join(paths.bin, 'mysql', mysqlVer), path.join(paths.bin, 'mysql', 'bin'), path.join(paths.bin, 'mysql')] : [path.join(paths.bin, 'mariadb', 'mariadb11', 'bin'), path.join(paths.bin, 'mariadb', 'bin'), path.join(paths.bin, 'mariadb')];
  const directories = [phpDirectory, shimDirectory, path.join(paths.bin, 'nodejs', 'node22'), path.join(paths.bin, 'nodejs'), ...dbDirs];
  for (const key of Object.keys(env)) if (key.toLowerCase() === 'path') delete env[key];
  env.PATH = [...directories, process.env.PATH || process.env.Path || ''].join(path.delimiter);
  return { cwd: site.directory, env, phpId: site.php, phpDirectory, phpExe, composerPhar: composer };
}

async function openTerminal(paths, settings, services, siteName) {
  if (process.platform !== 'win32') throw new Error('Terminal này yêu cầu Windows.');
  const options = prepareTerminal(paths, settings, services, siteName);
  const child = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe'), ['/d', '/v:off', '/k', 'call "%MYSTACK_TERMINAL%"'], { ...options, detached: true, windowsHide: false, stdio: 'ignore' });
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  child.unref();
}

module.exports = { prepareTerminal, openTerminal };
