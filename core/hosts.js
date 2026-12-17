const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

function hostsCommand(hostsPath, payload) {
  const escapedHosts = hostsPath.replaceAll("'", "''");
  const escapedPayload = payload.replaceAll("'", "''");
  return `$ErrorActionPreference = 'Stop'
try {
  $target = '${escapedHosts}'
  $current = [IO.File]::ReadAllText($target)
  $bytes = [IO.File]::ReadAllBytes($target)
  $newline = if ($current.Contains("\x60r\x60n")) { "\x60r\x60n" } else { "\x60n" }
  $incoming = [IO.File]::ReadAllText('${escapedPayload}').Replace("\x60n", $newline)
  $pattern = '(?m)^# >>> MyStack\\r?\\n[\\s\\S]*?^# <<< MyStack(?=\\r?$)'
  $remaining = [regex]::Replace($current, $pattern, '')
  if ($remaining -match '(?m)^# (?:>>>|<<<) MyStack\\r?$') { exit 2 }
  $seen = @{ value = $false }
  $next = [regex]::Replace($current, $pattern, [System.Text.RegularExpressions.MatchEvaluator]{ param($match) if ($seen.value) { return '' }; $seen.value = $true; return $incoming })
  if (-not $seen.value) { $next = $current; if ($next.Length -gt 0 -and -not $next.EndsWith("\x60n")) { $next += $newline }; $next += $incoming + $newline }
  if ([IO.File]::ReadAllText($target) -cne $current) { exit 3 }
  $bom = $bytes.Length -ge 3 -and $bytes[0] -eq 239 -and $bytes[1] -eq 187 -and $bytes[2] -eq 191
  [IO.File]::WriteAllText($target, $next, (New-Object Text.UTF8Encoding($bom)))
  exit 0
} catch { exit 1 }
`;
}

function syncHosts(hostsPath, block) {
  if (process.platform !== 'win32') throw new Error('Đồng bộ hosts hiện chỉ hỗ trợ Windows.');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-hosts-'));
  const payload = path.join(directory, 'hosts.txt');
  try { fs.writeFileSync(payload, block, 'utf8'); }
  catch (error) { fs.rmSync(directory, { recursive: true, force: true }); throw error; }
  const encoded = Buffer.from(hostsCommand(hostsPath, payload), 'utf16le').toString('base64');
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'Stop'; $result = Start-Process powershell.exe -WindowStyle Hidden -Verb RunAs -Wait -PassThru -ArgumentList @('-NoProfile','-NonInteractive','-EncodedCommand','${encoded}'); exit $result.ExitCode`], { windowsHide: true }, (error, stdout, stderr) => {
      try { fs.rmSync(directory, { recursive: true, force: true }); }
      catch (cleanupError) { return reject(new Error('Không dọn được file hosts tạm: ' + cleanupError.message)); }
      if (error) return reject(new Error(stderr.trim() || 'Không thể cập nhật file hosts. Có thể bạn đã từ chối quyền quản trị.'));
      resolve();
    });
  });
}

module.exports = { syncHosts, hostsCommand };
