const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { resolveCommand, replaceValue } = require('./manager');
const { checkPort, listListeningPorts } = require('./ports');
const { load: loadSites, applyHttps } = require('./sites');
const run = promisify(execFile);
const vcUrl = 'https://aka.ms/vs/17/release/vc_redist.x64.exe';
const requiredExtensions = ['curl', 'openssl', 'mbstring', 'pdo_mysql', 'fileinfo'];

async function checkVisualCpp(execute = run) {
  if (process.platform !== 'win32') return { ok: true, detail: 'Chỉ áp dụng trên Windows.' };
  try {
    const { stdout } = await execute('reg.exe', ['query', 'HKLM\\SOFTWARE\\Microsoft\\VisualStudio\\14.0\\VC\\Runtimes\\x64', '/v', 'Installed', '/reg:64'], { windowsHide: true, timeout: 10000 });
    return { ok: /Installed\s+REG_DWORD\s+0x1\b/i.test(stdout), detail: 'Visual C++ 2015–2022 x64', url: vcUrl };
  } catch { return { ok: false, detail: 'Chưa tìm thấy Visual C++ 2015–2022 x64. Tải và cài trước khi chạy Apache/PHP/database.', url: vcUrl }; }
}

function checkHosts(file) {
  try { fs.accessSync(file, fs.constants.R_OK | fs.constants.W_OK); return { ok: true, detail: 'Có quyền đọc/ghi hosts.' }; }
  catch { return { ok: false, detail: 'Không có quyền ghi trực tiếp hosts. Dùng nút Đồng bộ hosts để cấp quyền qua UAC.' }; }
}

function parsePhp(output, id) {
  const info = JSON.parse(output.slice(output.indexOf('{')));
  if (typeof info.version !== 'string' || !Array.isArray(info.extensions)) throw new Error('PHP trả về thông tin không hợp lệ.');
  const modules = new Set(info.extensions.map(value => value.toLowerCase()));
  const missing = requiredExtensions.filter(name => !modules.has(name));
  const expected = /^php(\d)(\d+)$/.exec(id);
  const mismatch = Boolean(expected && !info.version.startsWith(`${expected[1]}.${expected[2]}.`));
  return { ok: !missing.length && !mismatch, version: info.version, missing, mismatch, detail: [`PHP ${info.version}`, missing.length ? 'Thiếu extension: ' + missing.join(', ') + '. Bật trong php.ini rồi kiểm tra lại.' : 'Đủ extension bắt buộc.', mismatch ? `Phiên bản không khớp ${id}; cài đúng ZIP vào thư mục runtime.` : ''].filter(Boolean).join(' · ') };
}

async function runHealth({ paths, settings, services, manager, hostsPath }, dependencies = {}) {
  const execute = dependencies.run || run;
  const results = [{ id: 'visualCpp', title: 'Visual C++ x64', ...await checkVisualCpp(execute) }, { id: 'hosts', title: 'Quyền ghi hosts', ...checkHosts(hostsPath) }];
  let configured = [];
  try { configured = applyHttps(loadSites(paths.sites, paths.www, settings.tld, settings.phpRuntime), settings); }
  catch (error) { results.push({ id: 'sites', title: 'Cấu hình site', ok: false, detail: error.message }); }
  const usedPhp = new Set([settings.phpRuntime, ...configured.map(site => site.php)]);
  let listeners = [];
  try { listeners = await (dependencies.listeners || listListeningPorts)(); } catch {}
  for (const service of services) {
    let command;
    try { command = resolveCommand(service, settings, paths.root); } catch { continue; }
    if (service.kind === 'php') {
      if (!fs.existsSync(command.exe)) {
        if (usedPhp.has(service.id)) results.push({ id: service.id, title: service.name || service.id, ok: false, detail: 'Chưa cài PHP được site/cài đặt chọn. Cài trong Dịch vụ.' });
        continue;
      }
      try {
        const cli = path.join(path.dirname(command.exe), 'php.exe');
        const { stdout } = await execute(cli, ['-c', path.dirname(cli), '-r', 'echo json_encode(["version"=>PHP_VERSION,"extensions"=>get_loaded_extensions()]);'], { cwd: path.dirname(cli), windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024 });
        results.push({ id: service.id, title: service.name || service.id, ...parsePhp(stdout, service.id) });
      } catch (error) { results.push({ id: service.id, title: service.name || service.id, ok: false, detail: 'Không kiểm tra được PHP. Kiểm tra Visual C++, php.ini và binary: ' + error.message }); }
    }
    if ((service.type || 'service') !== 'service' || ['mysql', 'mariadb'].includes(service.id) && service.id !== settings.databaseServer) continue;
    const ports = [service.port, ...(service.additionalPorts || []), service.id === 'apache' && configured.some(site => site.https) ? settings.apacheSslPort : null].filter(Boolean).map(port => Number(replaceValue(port, settings)));
    for (const port of ports) {
      const running = manager?.state(service.id) === 'running';
      const free = Number.isInteger(port) && port > 0 && port <= 65535 && await (dependencies.checkPort || checkPort)(port);
      const pid = listeners.find(item => item.port === port)?.pid;
      results.push({ id: `${service.id}:${port}`, title: `${service.name || service.id} · cổng ${port}`, ok: running || free, detail: running ? 'Dịch vụ đang chạy trong MyStack.' : free ? 'Cổng sẵn sàng.' : `Cổng bị chiếm${pid ? ' bởi PID ' + pid : ''}. Dừng chương trình đó hoặc đổi cổng.` });
    }
  }
  for (const id of usedPhp) if (!services.some(service => service.id === id && service.kind === 'php')) results.push({ id, title: id, ok: false, detail: 'Thiếu manifest PHP được cấu hình. Khôi phục manifest hoặc chọn PHP khác.' });
  return { checkedAt: new Date().toISOString(), results };
}

module.exports = { checkVisualCpp, checkHosts, parsePhp, requiredExtensions, runHealth, vcUrl };
