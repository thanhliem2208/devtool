function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readRecentLogLines(fs, path, files, count) {
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
    if (lines.length) return { file: path.basename(file), lines: lines.slice(-count) };
  }
  return { file: path.basename(files[0] || ''), lines: [] };
}

function readEnvDbName(fs, path, directory) {
  const envPath = path.join(directory, '.env');
  if (!fs.existsSync(envPath)) return '';
  const match = fs.readFileSync(envPath, 'utf8').match(/^\s*DB_DATABASE\s*=\s*(.+)$/m);
  if (!match) return '';
  return match[1].split('#')[0].trim().replace(/^["']|["']$/g, '');
}

function buildAssistantContext(deps) {
  const { path, paths, settings, state, getDeploy } = deps;
  const st = state();
  const phpRuntimes = st.services.filter(s => s.kind === 'php');
  const deployProfiles = getDeploy().loadProfiles(path.join(paths.data, 'deploy-profiles.json'));
  return [
    `Dịch vụ: ${st.services.filter(s => s.type === 'service').map(s => `${s.id}=${s.state}(${s.installed ? 'cài' : 'chưa'})`).join(', ')}`,
    `PHP: ${phpRuntimes.map(p => `${p.id}[${p.name},${p.installed ? 'cài' : 'chưa'}]`).join(', ')}; mặc định=${settings.phpRuntime}`,
    `Sites (${st.sites.length}): ${st.sites.map(s => `${s.name}[${s.host},${s.enabled !== false ? 'chạy' : 'tắt'},php=${s.php}]`).join(', ') || 'trống'}`,
    `DB: ${settings.databaseServer}:${settings.mysqlPort}`,
    `Deploy profiles: ${deployProfiles.map(p => p.name).join(', ') || 'chưa có'}`
  ].join('\n');
}

function createAssistantExecutor(deps) {
  const {
    fs, path, root, paths, settings, services, registry, manager, hostsPath,
    sites, state, exclusive, startService, startAll, isInstalled,
    applySiteConfig, syncHostsAll, getConfigPathMap, resolveLogFiles,
    prepareCertificates, regenerateVhosts, trustCA, runHealth, resolveCommand,
    validateServiceId, validateUrl, databaseApi, backupFilename,
    getMultilang, getTerminal, getDeploy, shell, ai
  } = deps;

  const findSite = rawName => {
    const allSites = sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime);
    const targetName = ai.resolveSiteName(rawName, allSites);
    const site = allSites.find(item => item.name === targetName);
    if (!site) throw new Error(`Không tìm thấy site "${rawName}".`);
    return site;
  };

  const handlers = {
    get_status: async () => {
      const st = state();
      const healthRes = await runHealth({ paths, settings, services: registry.services, manager, hostsPath });
      const results = Array.isArray(healthRes?.results) ? healthRes.results : [];
      const running = st.services.filter(s => s.state === 'running').map(s => s.id);
      const issues = results.filter(c => !c.ok).map(c => `- ${c.title}: ${c.detail}`);
      return {
        type: 'result',
        tool: 'get_status',
        message: [
          `Dịch vụ đang chạy: ${running.length ? running.join(', ') : 'Không có'}`,
          `Sites: ${st.sites.length} · PHP mặc định: ${settings.phpRuntime} · DB: ${settings.databaseServer} (:${settings.mysqlPort})`,
          `Sức khỏe: ${issues.length === 0 ? 'Tốt' : `Có ${issues.length} cảnh báo`}`,
          ...issues
        ].join('\n'),
        suggestions: issues.length ? ['Chẩn đoán lỗi', 'Đồng bộ hosts'] : ['Liệt kê sites', 'Danh sách PHP']
      };
    },

    diagnose_issues: async () => {
      const st = state();
      const healthRes = await runHealth({ paths, settings, services: registry.services, manager, hostsPath });
      const results = Array.isArray(healthRes?.results) ? healthRes.results : [];
      const problems = [];
      const suggestions = [];

      for (const svc of st.services.filter(s => s.type === 'service' && s.installed)) {
        if ((svc.id === 'apache' || svc.id === settings.databaseServer) && svc.state !== 'running') {
          problems.push(`- Dịch vụ **${svc.name}** (\`${svc.id}\`) đang \`${svc.state}\`.`);
          suggestions.push('Bật tất cả dịch vụ');
        }
      }
      for (const item of results.filter(c => !c.ok)) {
        problems.push(`- **${item.title}**: ${item.detail}`);
      }
      if (st.apacheNeedsRestart) {
        problems.push('- **Apache** có thay đổi VirtualHost chưa được nạp lại.');
        suggestions.push('Khởi động lại apache');
      }

      const enabledSites = st.sites.filter(s => s.enabled !== false);
      const hostIssues = st.hosts.filter(h => h.status !== 'ready' && enabledSites.some(s => s.host === h.host));
      if (hostIssues.length) {
        problems.push(`- Có ${hostIssues.length} domain chưa đồng bộ hosts: ${hostIssues.map(h => `\`${h.host}\` (${h.status})`).join(', ')}.`);
        suggestions.push('Đồng bộ hosts');
      }
      for (const site of enabledSites) {
        const rt = services.get(site.php);
        if (!rt || rt.kind !== 'php' || !fs.existsSync(resolveCommand(rt, settings, root).exe)) {
          problems.push(`- Site **${site.name}** đang chọn PHP \`${site.php}\` nhưng chưa cài đặt.`);
        }
      }

      if (manager.state(settings.databaseServer) === 'running' && enabledSites.length) {
        try {
          const existingDbs = new Set(await databaseApi().list());
          for (const site of enabledSites) {
            const envDb = readEnvDbName(fs, path, site.directory);
            if (envDb && !existingDbs.has(envDb)) {
              problems.push(`- Site **${site.name}** cấu hình \`DB_DATABASE=${envDb}\` nhưng database chưa tồn tại.`);
              suggestions.push(`Tạo database ${envDb}`);
            }
          }
        } catch {}
      }

      const logBlocks = [];
      for (const logKey of ['apache', 'php', settings.databaseServer]) {
        const { file, lines } = readRecentLogLines(fs, path, resolveLogFiles(logKey), 40);
        const errorLines = lines.filter(line => /error|fatal|crit|alert|emerg|exception/i.test(line)).slice(-4);
        if (errorLines.length) {
          logBlocks.push(`**${file}:**\n\`\`\`log\n${errorLines.join('\n')}\n\`\`\``);
          if (logKey === 'php') suggestions.push('Xem log lỗi PHP');
          if (logKey === 'apache') suggestions.push('Xem 30 dòng log apache');
        }
      }

      const output = [
        problems.length ? `**Phát hiện ${problems.length} vấn đề:**\n${problems.join('\n')}` : '**Không phát hiện lỗi cấu hình hay dịch vụ dừng bất thường.**',
        ...(logBlocks.length ? ['\n**Lỗi gần nhất trong nhật ký:**', ...logBlocks] : [])
      ];
      return {
        type: 'result',
        tool: 'diagnose_issues',
        message: output.join('\n'),
        suggestions: [...new Set(suggestions.length ? suggestions : ['Trạng thái hệ thống', 'Liệt kê sites'])].slice(0, 3)
      };
    },

    start_all: async () => {
      await exclusive(() => startAll());
      return { type: 'result', tool: 'start_all', message: 'Đã khởi động tất cả dịch vụ đã cài đặt.', suggestions: ['Trạng thái hệ thống', 'Liệt kê sites'] };
    },

    stop_all: async () => {
      await exclusive(() => manager.stopAll());
      return { type: 'result', tool: 'stop_all', message: 'Đã dừng tất cả dịch vụ đang chạy.' };
    },

    start_service: async args => {
      const id = validateServiceId(args.id, services);
      if (['mysql', 'mariadb'].includes(id) && id !== settings.databaseServer) throw new Error('Chọn kiểu máy chủ này trong Cài đặt trước khi chạy.');
      await exclusive(() => startService(id));
      return { type: 'result', tool: 'start_service', message: `Đã khởi động dịch vụ **${id}**.` };
    },

    stop_service: async args => {
      const id = validateServiceId(args.id, services);
      await exclusive(() => manager.stop(id));
      return { type: 'result', tool: 'stop_service', message: `Đã dừng dịch vụ **${id}**.` };
    },

    restart_service: async args => {
      const id = validateServiceId(args.id, services);
      await exclusive(async () => {
        if (['mysql', 'mariadb'].includes(id) && id !== settings.databaseServer) throw new Error('Chọn kiểu máy chủ này trong Cài đặt trước khi chạy.');
        await manager.stop(id);
        return startService(id);
      });
      return { type: 'result', tool: 'restart_service', message: `Đã khởi động lại dịch vụ **${id}**.` };
    },

    get_logs: async args => {
      const rawId = String(args.id || 'apache').trim().toLowerCase();
      const count = Number.isInteger(args.count) ? Math.min(500, Math.max(5, args.count)) : 30;
      const { file, lines } = readRecentLogLines(fs, path, resolveLogFiles(rawId), count);
      return {
        type: 'result',
        tool: 'get_logs',
        message: lines.length
          ? `${lines.length} dòng gần nhất trong \`${file}\`:\n\`\`\`log\n${lines.join('\n')}\n\`\`\``
          : `Chưa có log cho ${rawId}.`,
        suggestions: lines.length ? [`Xóa log ${rawId}`, 'Chẩn đoán lỗi'] : ['Trạng thái hệ thống']
      };
    },

    clear_logs: async args => {
      const rawId = String(args.id || 'apache').trim().toLowerCase();
      let cleared = 0;
      for (const file of resolveLogFiles(rawId)) {
        if (fs.existsSync(file)) {
          fs.writeFileSync(file, '');
          cleared += 1;
        }
      }
      return {
        type: 'result',
        tool: 'clear_logs',
        message: cleared ? `Đã xóa nội dung log cho **${rawId}**.` : `Chưa có tệp log nào cho **${rawId}**.`
      };
    },

    list_php_versions: async () => {
      const st = state();
      const phps = st.services.filter(s => s.kind === 'php');
      const lines = phps.map(rt => {
        const usedBy = st.sites.filter(s => s.php === rt.id).map(s => s.name);
        const flags = [rt.installed ? 'Đã cài' : 'Chưa cài', rt.id === settings.phpRuntime ? 'Mặc định' : ''].filter(Boolean).join(', ');
        return `• \`${rt.id}\` (${rt.name}) — ${flags}${usedBy.length ? ` · Sites: ${usedBy.join(', ')}` : ''}`;
      });
      return {
        type: 'result',
        tool: 'list_php_versions',
        message: `**Danh sách phiên bản PHP (${phps.length}):**\n${lines.join('\n')}`,
        suggestions: ['Liệt kê sites']
      };
    },

    list_sites: async () => {
      const list = sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime);
      if (!list.length) return { type: 'result', tool: 'list_sites', message: 'Chưa có site nào trong thư mục www.' };
      const lines = list.map(s => `• **${s.name}** (\`${s.host}\`) · ${s.enabled !== false ? 'Đang chạy' : 'Đang tắt'} · PHP: \`${s.php}\``);
      return {
        type: 'result',
        tool: 'list_sites',
        message: `**Danh sách ${list.length} site:**\n${lines.join('\n')}`,
        suggestions: ['Danh sách PHP', 'Đồng bộ hosts']
      };
    },

    create_site: async args => {
      const result = await exclusive(async () => {
        const created = sites.create(paths.www, { name: args.name, template: args.mode === 'public' ? 'public' : 'plain' });
        sites.set(paths.sites, paths.www, settings, services, { name: created.name, enabled: false });
        const list = sites.applyHttps(sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime), settings);
        await prepareCertificates(paths, list);
        regenerateVhosts();
        return created;
      });
      return {
        type: 'result',
        tool: 'create_site',
        message: `Đã tạo site **${result.name}** ở trạng thái tắt tại \`${result.directory}\`.`,
        suggestions: [`Chạy site ${result.name}`, 'Đồng bộ hosts']
      };
    },

    toggle_site: async args => {
      const site = findSite(args.name);
      const enabled = args.enabled !== undefined ? Boolean(args.enabled) : site.enabled === false;
      await exclusive(() => applySiteConfig({ name: site.name, enabled }));
      return {
        type: 'result',
        tool: 'toggle_site',
        message: enabled ? `Đã bật site **${site.name}** (\`${site.host}\`, PHP \`${site.php}\`).` : `Đã dừng site **${site.name}**.`,
        suggestions: enabled ? [`Mở web ${site.name}`, `Xem env ${site.name}`] : [`Chạy site ${site.name}`]
      };
    },

    set_site_php: async args => {
      const site = findSite(args.name);
      const phpRuntimes = state().services.filter(s => s.kind === 'php');
      const resolvedPhp = ai.resolvePhpRuntime(args.php || '', phpRuntimes);
      const effectivePhp = resolvedPhp || settings.phpRuntime;
      const runtime = services.get(effectivePhp);
      if (runtime?.kind !== 'php' || !fs.existsSync(resolveCommand(runtime, settings, root).exe)) {
        throw new Error(`PHP "${args.php || effectivePhp}" chưa được cài đặt trong Dịch vụ.`);
      }
      await exclusive(() => applySiteConfig({ name: site.name, php: resolvedPhp }));
      const label = resolvedPhp ? `\`${resolvedPhp}\`` : `mặc định (\`${settings.phpRuntime}\`)`;
      return {
        type: 'result',
        tool: 'set_site_php',
        message: `Đã đổi PHP của site **${site.name}** sang ${label}.`,
        suggestions: site.enabled !== false ? [`Mở web ${site.name}`, `Mở terminal ${site.name}`] : [`Chạy site ${site.name}`]
      };
    },

    open_site: async args => {
      const site = findSite(args.name);
      const openErr = await shell.openPath(site.directory);
      if (openErr) throw new Error(openErr);
      return { type: 'result', tool: 'open_site', message: `Đã mở thư mục site **${site.name}**.` };
    },

    open_site_url: async args => {
      const site = sites.applyHttps([findSite(args.name)], settings)[0];
      if (site.enabled === false) {
        throw new Error(`Site "${site.name}" đang tắt. Hãy chạy site trước (gõ "chạy site ${site.name}").`);
      }
      const url = `${site.https ? 'https://' : 'http://'}${site.host}:${site.https ? settings.apacheSslPort : settings.apachePort}/`;
      await shell.openExternal(validateUrl(url));
      return { type: 'result', tool: 'open_site_url', message: `Đã mở trình duyệt tới \`${url}\`.` };
    },

    open_terminal: async args => {
      if (manager.children.size) throw new Error('Dừng các dịch vụ trước khi mở terminal.');
      const site = findSite(args.name);
      await getTerminal().openTerminal(paths, settings, services, site.name);
      return { type: 'result', tool: 'open_terminal', message: `Đã mở Terminal cho **${site.name}** với PHP \`${site.php}\`.` };
    },

    inspect_site_env: async args => {
      const site = findSite(args.name);
      const envPath = path.join(site.directory, '.env');
      if (!fs.existsSync(envPath)) {
        return { type: 'result', tool: 'inspect_site_env', message: `Site **${site.name}** chưa có file \`.env\`.` };
      }
      const lines = fs.readFileSync(envPath, 'utf8')
        .split(/\r?\n/)
        .filter(line => line.trim() && !line.trim().startsWith('#'))
        .map(line => {
          const idx = line.indexOf('=');
          if (idx <= 0) return line;
          const k = line.slice(0, idx).trim();
          const v = line.slice(idx + 1).trim();
          if (/PASS|SECRET|TOKEN|API_KEY/i.test(k) && v && v !== '""') return `${k}=***`;
          return `${k}=${v}`;
        });
      return {
        type: 'result',
        tool: 'inspect_site_env',
        message: `Cấu hình \`.env\` của **${site.name}**:\n\`\`\`env\n${lines.join('\n') || '(Trống)'}\n\`\`\``,
        suggestions: [`Mở web ${site.name}`, `Mở terminal ${site.name}`]
      };
    },

    update_site_env: async (args, confirmed) => {
      const site = findSite(args.name);
      const key = String(args.key || '').trim().toUpperCase();
      const envVal = String(args.value ?? '');
      if (!/^[A-Z0-9_]{1,64}$/.test(key)) throw new Error('Tên biến .env không hợp lệ (chỉ gồm A-Z, 0-9, _).');
      if (/[\r\n]/.test(envVal)) throw new Error('Giá trị biến .env không được chứa ký tự xuống dòng.');
      if (!confirmed) {
        return {
          type: 'confirm',
          tool: 'update_site_env',
          args: { name: site.name, key, value: envVal },
          message: `Xác nhận cập nhật biến \`${key}=${envVal}\` trong file \`.env\` của site **${site.name}**?`
        };
      }
      const envPath = path.join(site.directory, '.env');
      const rawEnv = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
      const lineRe = new RegExp(`^\\s*${key}\\s*=.*$`, 'm');
      const formatted = `${key}=${/\s/.test(envVal) && !/^".*"$/.test(envVal) ? `"${envVal}"` : envVal}`;
      const updatedEnv = lineRe.test(rawEnv)
        ? rawEnv.replace(lineRe, formatted)
        : `${rawEnv}${rawEnv && !rawEnv.endsWith('\n') ? '\n' : ''}${formatted}\n`;
      fs.writeFileSync(envPath, updatedEnv, 'utf8');
      return {
        type: 'result',
        tool: 'update_site_env',
        message: `Đã cập nhật \`${formatted}\` trong \`.env\` của **${site.name}**.`,
        suggestions: [`Xem env ${site.name}`, `Mở web ${site.name}`]
      };
    },

    sync_hosts: async () => {
      await exclusive(() => syncHostsAll());
      return { type: 'result', tool: 'sync_hosts', message: 'Đã đồng bộ file Windows hosts.' };
    },

    trust_ca: async () => {
      await exclusive(() => trustCA(paths));
      return { type: 'result', tool: 'trust_ca', message: 'Đã cài đặt và tin cậy chứng chỉ SSL gốc (CA).' };
    },

    list_databases: async () => {
      const list = await databaseApi().list();
      return {
        type: 'result',
        tool: 'list_databases',
        message: list.length ? `**Danh sách ${list.length} database:**\n${list.map(d => `• \`${d}\``).join('\n')}` : 'Chưa có database nào.',
        suggestions: list.length ? [`Xem bảng trong database ${list[0]}`, `Quét đa ngôn ngữ ${list[0]}`] : []
      };
    },

    inspect_database: async args => {
      const tables = await databaseApi().tables(args.name);
      const shown = tables.slice(0, 60).map(t => `• \`${t}\``);
      const extra = tables.length > 60 ? `\n… và ${tables.length - 60} bảng khác.` : '';
      return {
        type: 'result',
        tool: 'inspect_database',
        message: tables.length
          ? `Database **${args.name}** có ${tables.length} bảng:\n${shown.join('\n')}${extra}`
          : `Database **${args.name}** chưa có bảng nào.`,
        suggestions: [`Quét đa ngôn ngữ ${args.name}`, `Backup database ${args.name}`]
      };
    },

    run_sql_query: async args => {
      if (!args.name || !args.sql) throw new Error('Cần nêu tên database và câu lệnh SQL.');
      const out = await databaseApi().queryReadOnly(args.name, args.sql);
      return {
        type: 'result',
        tool: 'run_sql_query',
        message: out
          ? `Kết quả từ **${args.name}**:\n\`\`\`text\n${out}\n\`\`\``
          : `Truy vấn trên **${args.name}** không trả về dòng nào.`
      };
    },

    create_database: async args => {
      await exclusive(() => databaseApi().create(args.name));
      return { type: 'result', tool: 'create_database', message: `Đã tạo database **${args.name}**.` };
    },

    backup_database: async args => {
      const file = path.join(paths.backups, backupFilename(args.name));
      const res = await exclusive(() => databaseApi().backup(args.name, file));
      return { type: 'result', tool: 'backup_database', message: `Đã sao lưu database **${args.name}** tới \`${path.relative(root, res)}\`.` };
    },

    list_backups: async () => {
      const entries = [];
      for (const [dir, label] of [[paths.backups, 'backup'], [paths.sqlSamples, 'mẫu']]) {
        if (!fs.existsSync(dir)) continue;
        for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
          if (!item.isFile() || !item.name.toLowerCase().endsWith('.sql')) continue;
          const stat = fs.statSync(path.join(dir, item.name));
          entries.push({ name: item.name, label, size: formatBytes(stat.size), mtimeMs: stat.mtimeMs });
        }
      }
      entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
      if (!entries.length) {
        return { type: 'result', tool: 'list_backups', message: 'Chưa có file `.sql` nào trong `data/backups` hoặc `data/sql_samples`.' };
      }
      const lines = entries.slice(0, 30).map(e => `• \`${e.name}\` [${e.label}] — ${e.size}`);
      return {
        type: 'result',
        tool: 'list_backups',
        message: `**Danh sách ${entries.length} file SQL:**\n${lines.join('\n')}`
      };
    },

    drop_database: async (args, confirmed) => {
      if (!confirmed) {
        return {
          type: 'confirm',
          tool: 'drop_database',
          args,
          message: `Bạn có chắc chắn muốn XÓA VĨNH VIỄN database **${args.name}** không?`
        };
      }
      await exclusive(() => databaseApi().drop(args.name, args.name));
      return { type: 'result', tool: 'drop_database', message: `Đã xóa database **${args.name}**.` };
    },

    multilang_scan: async args => {
      const ml = getMultilang();
      let clientExe = '';
      try { clientExe = ml.resolveClientExecutable(paths, settings); } catch {}
      const conn = { port: settings.mysqlPort || 3306 };
      let db = args.database || '';
      if (!db && clientExe) {
        try { db = (await ml.listDatabases(clientExe, conn)).suggested; } catch {}
      }
      const scan = await ml.scanLanguageFields({
        clientExe,
        conn,
        database: db,
        sourceLang: args.sourceLang || 'vi',
        fallbackSqlPath: path.join(paths.sqlSamples, 'database_null.sql')
      });
      const summary = scan.tables.map(t => `• ${t.table} [${t.mode}] (${t.columns.length} cột)`).join('\n');
      return {
        type: 'result',
        tool: 'multilang_scan',
        message: `Nguồn: ${scan.source === 'database' ? scan.database : scan.fallbackFile} · Tìm thấy ${scan.tables.length} bảng:\n${summary || 'Không có bảng phù hợp.'}`
      };
    },

    multilang_execute: async (args, confirmed) => {
      if (!confirmed) {
        return {
          type: 'confirm',
          tool: 'multilang_execute',
          args,
          message: `Xác nhận chạy ALTER TABLE (tạo cột mới, không sao chép dữ liệu) từ "${args.sourceLang || 'vi'}" sang "${args.targetLang}" trên CSDL **${args.database}**?`
        };
      }
      const ml = getMultilang();
      const clientExe = ml.resolveClientExecutable(paths, settings);
      const conn = { port: settings.mysqlPort || 3306 };
      const scan = await ml.scanLanguageFields({
        clientExe,
        conn,
        database: args.database,
        sourceLang: args.sourceLang || 'vi'
      });
      const selectedTables = Array.isArray(args.selectedTables) && args.selectedTables.length
        ? args.selectedTables
        : scan.tables.map(t => t.table);
      const res = await exclusive(() => ml.executeMultiLanguage({
        clientExe,
        conn,
        database: args.database,
        sourceLang: args.sourceLang || 'vi',
        targetLang: args.targetLang,
        selectedTables
      }));
      return {
        type: 'result',
        tool: 'multilang_execute',
        message: `Hoàn tất đa ngôn ngữ trên **${res.database}** (${res.sourceLang} ➔ ${res.targetLang}): đã tạo ${res.columnsCreated} cột mới${res.rowsUpdated ? ` và nhân bản ${res.rowsUpdated} dòng` : ''}.`
      };
    },

    list_deploy_profiles: async () => {
      const profiles = getDeploy().loadProfiles(path.join(paths.data, 'deploy-profiles.json'));
      if (!profiles.length) {
        return { type: 'result', tool: 'list_deploy_profiles', message: 'Chưa có hồ sơ Host Demo (FTP) nào được lưu.' };
      }
      const lines = profiles.map(p => `• **${p.name}** (${String(p.protocol || 'ftp').toUpperCase()}) · \`${p.host}:${p.port || 21}\` · \`${p.remotePath || '/'}\`${p.demoUrl ? ` · ${p.demoUrl}` : ''}`);
      return { type: 'result', tool: 'list_deploy_profiles', message: `**Danh sách ${profiles.length} hồ sơ Deploy FTP:**\n${lines.join('\n')}` };
    },

    open_path: async args => {
      if (!['root', 'logs', 'www', 'downloads', 'backups', 'sqlSamples'].includes(args.key)) throw new Error('Thư mục không hợp lệ.');
      if (args.key === 'sqlSamples') fs.mkdirSync(paths.sqlSamples, { recursive: true });
      const openErr = await shell.openPath(paths[args.key]);
      if (openErr) throw new Error(openErr);
      return { type: 'result', tool: 'open_path', message: `Đã mở thư mục \`${args.key}\`.` };
    },

    open_config: async args => {
      const file = getConfigPathMap()[args.key];
      if (!file || !fs.existsSync(file)) throw new Error(`Chưa tìm thấy tệp ${args.key}.`);
      const openErr = await shell.openPath(file);
      if (openErr) throw new Error(openErr);
      return { type: 'result', tool: 'open_config', message: `Đã mở tệp cấu hình \`${args.key}\`.` };
    },

    open_url: async args => {
      const url = args.target === 'mailpit'
        ? 'http://127.0.0.1:8025'
        : `http://127.0.0.1:${settings.apachePort}/phpmyadmin/`;
      await shell.openExternal(url);
      return { type: 'result', tool: 'open_url', message: `Đã mở \`${url}\`.` };
    },

    navigate_ui: async args => ({
      type: 'result',
      tool: 'navigate_ui',
      uiAction: args,
      message: args.action === 'open_scaffold' ? 'Đã mở hộp thoại Tạo nhanh dự án.' : `Đã chuyển sang tab ${args.view}.`
    }),

    validate_nasani_project: async args => {
      const nasaniMod = require('./nasani');
      const st = state();
      const targetSite = args.name
        ? (st.sites || []).find(s => s.name === args.name)
        : (st.sites || []).find(s => s.type === 'nasani') || (st.sites || [])[0];
      if (!targetSite) {
        return { type: 'result', tool: 'validate_nasani_project', message: 'Không tìm thấy dự án nào để kiểm tra quy chuẩn NASANICORE.' };
      }
      let dbApi = null;
      try { dbApi = databaseApi(); } catch {}
      const report = await nasaniMod.validateProject({
        directory: targetSite.directory,
        dbApi,
        dbName: targetSite.dbName || ''
      });
      const lines = report.checks.map(c => `• [${c.severity.toUpperCase()}] **${c.title}**: ${c.detail}`);
      return {
        type: 'result',
        tool: 'validate_nasani_project',
        uiAction: { view: 'nasani' },
        message: `**Kiểm tra NASANICORE (${targetSite.name}) — Điểm ${report.score}/100**\n${lines.join('\n')}`
      };
    },

    pre_deploy_check: async args => {
      const deployMod = getDeploy();
      const st = state();
      const targetSite = args.name
        ? (st.sites || []).find(s => s.name === args.name)
        : (st.sites || [])[0];
      if (!targetSite) {
        return { type: 'result', tool: 'pre_deploy_check', message: 'Không tìm thấy dự án để kiểm tra trước deploy.' };
      }
      const res = deployMod.runPreDeployChecks({ projectDir: targetSite.directory, ftpConfig: {}, options: {}, files: [] });
      const lines = res.checks.map(c => `• [${c.level.toUpperCase()}] **${c.title}**: ${c.detail}`);
      return {
        type: 'result',
        tool: 'pre_deploy_check',
        uiAction: { view: 'deploy' },
        message: `**Kiểm tra trước Deploy (${targetSite.name}):**\n${lines.join('\n')}`
      };
    },

    analyze_performance: async () => {
      const telemetry = require('./telemetry');
      const sys = telemetry.getSystemMetrics(paths.root || process.cwd());
      const storage = telemetry.getStorageStats(paths);
      const mb = v => `${(v / (1024 * 1024)).toFixed(1)} MB`;
      const gb = v => `${(v / (1024 * 1024 * 1024)).toFixed(1)} GB`;
      return {
        type: 'result',
        tool: 'analyze_performance',
        message: [
          '**Phân tích tài nguyên hệ thống:**',
          `• CPU: **${sys.cpu.percent}%** (${sys.cpu.cores} nhân)`,
          `• RAM: **${sys.ram.percent}%** (${gb(sys.ram.usedBytes)} / ${gb(sys.ram.totalBytes)})`,
          `• Ổ đĩa: **${sys.disk.percent}%** (trống ${gb(sys.disk.freeBytes)})`,
          `• Thư mục \`www\`: ${mb(storage.wwwBytes)} · DB: ${mb(storage.databaseBytes)} · Backup: ${mb(storage.backupsBytes)} · Logs: ${mb(storage.logsBytes)}`
        ].join('\n')
      };
    },

    prepare_backup: async args => {
      const backupMod = require('./backup');
      const list = backupMod.listBackups(paths);
      return {
        type: 'result',
        tool: 'prepare_backup',
        uiAction: { view: 'backup' },
        message: `Đã mở **Backup Center**${args.name ? ` cho dự án **${args.name}**` : ''}. Hiện có **${list.length}** bản backup đã quản lý.`
      };
    }
  };

  return async (tool, args = {}, confirmed = false) => {
    const handler = handlers[tool];
    if (!handler) throw new Error(`Tool không hỗ trợ: ${tool}`);
    return handler(args, confirmed);
  };
}

module.exports = {
  buildAssistantContext,
  createAssistantExecutor
};
