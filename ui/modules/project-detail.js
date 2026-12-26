(() => {
  const mystack = window.MyStack;
  let currentDetail = null;
  let activeTab = 'overview';
  let logMode = 'recent';
  let logCursors = null;
  let logPollTimer = null;
  let logGroupsCache = [];
  let logUnattributedCache = [];
  let logQuery = '';
  let logLevel = 'all';

  function stopLogPolling() {
    if (logPollTimer) {
      clearInterval(logPollTimer);
      logPollTimer = null;
    }
  }

  function startLogPolling() {
    stopLogPolling();
    if (activeTab === 'logs' && logMode === 'since' && currentDetail && mystack.state.activeView === 'project-detail') {
      logPollTimer = setInterval(() => {
        if (activeTab === 'logs' && logMode === 'since' && !document.hidden && mystack.state.activeView === 'project-detail') {
          loadProjectLogs({ appendSince: true });
        }
      }, 2500);
    }
  }

  function switchTab(tab) {
    activeTab = tab;
    document.querySelectorAll('[data-pd-tab]').forEach(btn => {
      btn.classList.toggle('sub-tab--active', btn.dataset.pdTab === tab);
    });
    ['overview', 'env', 'database', 'git', 'logs', 'deploy', 'backup'].forEach(key => {
      const panel = document.querySelector(`#pd-panel-${key}`);
      if (panel) panel.hidden = key !== tab;
    });
    if (tab === 'logs') {
      loadProjectLogs({ appendSince: false });
      startLogPolling();
    } else {
      stopLogPolling();
    }
  }

  async function openCodeLocation(filePath, line = 1) {
    if (!currentDetail || !filePath) return;
    const res = await mystack.invokeData(() => window.api.projectLogsOpenLocation({
      name: currentDetail.site.name,
      filePath,
      line
    }));
    if (!res) return;
    if (!res.supportsGotoLine) {
      await navigator.clipboard?.writeText(res.copyText).catch(() => {});
      mystack.toast(`Editor không hỗ trợ nhảy dòng — đã sao chép ${res.copyText}`, 'info');
    } else {
      mystack.toast(`Đã mở ${res.filePath}:${res.line}`, 'success');
    }
  }

  function buildErrorCard(group) {
    const card = mystack.makeEl('article', `log-error-card log-error-card--${group.severity === 'warning' ? 'warning' : 'error'}`);
    const head = mystack.makeEl('div', 'log-error-card__head');
    const badges = mystack.makeEl('div', 'log-error-card__badges');
    badges.append(
      mystack.makeEl('span', `status ${group.severity === 'warning' ? 'status--warning' : 'status--danger'}`, group.type),
      mystack.makeEl('span', 'tag-badge tag-badge--accent', `×${group.count}`)
    );
    if (group.vendorOnly) {
      badges.append(mystack.makeEl('span', 'tag-badge', 'Chỉ trong thư viện (vendor)'));
    }
    if (group.target?.deleted) {
      badges.append(mystack.makeEl('span', 'tag-badge tag-badge--danger', 'Tệp đã xóa'));
    }
    if (group.sourceLabel) {
      badges.append(mystack.makeEl('span', 'tag-badge', group.sourceLabel));
    }
    head.append(badges, mystack.makeEl('span', 'log-error-card__time', group.lastSeen || '—'));
    card.append(head, mystack.makeEl('p', 'log-error-card__msg', group.message || ''));

    if (group.target?.file) {
      const locWrap = mystack.makeEl('div', 'log-error-card__location');
      const displayLoc = `${group.target.relativePath || group.target.file}:${group.target.line || 1}`;
      const copyLoc = `${group.target.file}:${group.target.line || 1}`;
      const canOpen = Boolean(group.target.inProject && group.target.exists);
      const locBtn = mystack.makeEl('button', canOpen ? 'log-location-btn' : 'log-location-btn log-location-btn--disabled', displayLoc);
      locBtn.type = 'button';
      if (canOpen) {
        locBtn.title = 'Mở đúng file và dòng trong editor đã cấu hình';
        locBtn.addEventListener('click', () => openCodeLocation(group.target.file, group.target.line || 1));
      } else {
        locBtn.disabled = true;
        locBtn.title = group.target.deleted ? 'Tệp không còn tồn tại trên máy' : 'Tệp không thuộc dự án';
      }
      const copyBtn = mystack.button('Sao chép path:dòng', () => {
        navigator.clipboard?.writeText(copyLoc).then(() => mystack.toast(`Đã sao chép ${copyLoc}`, 'success'));
      }, false, 'quiet');
      locWrap.append(locBtn, copyBtn);
      card.append(locWrap);
    }

    if (group.bladeInfo?.note) {
      card.append(mystack.makeEl('p', 'log-blade-note', group.bladeInfo.note));
      if (!group.bladeInfo.bladeLineMapped && group.bladeInfo.bladeFile && group.bladeInfo.bladeExists) {
        const bladeBtn = mystack.button('Mở file Blade nguồn (dòng 1)', () => openCodeLocation(group.bladeInfo.bladeFile, 1), false, 'quiet');
        card.append(bladeBtn);
      }
    }

    const details = mystack.makeEl('details', 'log-trace-details');
    details.append(mystack.makeEl('summary', 'log-trace-details__summary', `Stack trace (${(group.frames || []).length} khung) & log thô`));
    if ((group.frames || []).length) {
      const fList = mystack.makeEl('div', 'log-frame-list');
      for (const f of group.frames) {
        const row = mystack.makeEl('div', f.isVendor ? 'log-frame-row log-frame-row--vendor' : 'log-frame-row');
        const label = `${f.relativePath || f.file}:${f.line || 1}`;
        const canOpen = Boolean(f.inProject && f.exists);
        const fBtn = mystack.makeEl('button', canOpen ? 'log-location-btn' : 'log-location-btn log-location-btn--disabled', label);
        fBtn.type = 'button';
        if (canOpen) fBtn.addEventListener('click', () => openCodeLocation(f.file, f.line || 1));
        else fBtn.disabled = true;
        row.append(fBtn, mystack.makeEl('span', 'log-frame-row__call', f.call || ''));
        fList.append(row);
      }
      details.append(fList);
    }
    details.append(mystack.makeEl('pre', 'console-box', group.rawSample || ''));
    card.append(details);
    return card;
  }

  function mergeGroupLists(existing, incoming) {
    const map = new Map();
    for (const g of existing) map.set(g.key, { ...g });
    for (const g of incoming) {
      const prev = map.get(g.key);
      if (prev) {
        prev.count += g.count;
        if (g.lastSeen && (!prev.lastSeen || g.lastSeen >= prev.lastSeen)) {
          prev.lastSeen = g.lastSeen;
          prev.rawSample = g.rawSample;
          prev.frames = g.frames;
        }
      } else {
        map.set(g.key, { ...g });
      }
    }
    return [...map.values()].sort((a, b) => String(b.lastSeen || '').localeCompare(String(a.lastSeen || '')));
  }

  function renderProjectLogsView(meta = {}) {
    const body = document.querySelector('#pd-logs-body');
    if (!body) return;
    const q = logQuery.trim().toLowerCase();
    const filterFn = g => {
      if (logLevel !== 'all' && g.severity !== logLevel) return false;
      if (q && !`${g.type} ${g.message} ${g.target?.file || ''}`.toLowerCase().includes(q)) return false;
      return true;
    };

    const toolbar = mystack.makeEl('div', 'pd-log-toolbar');
    const sinceBtn = mystack.button(
      logMode === 'since' ? '● Đang theo dõi từ bây giờ' : 'Theo dõi từ bây giờ',
      async () => {
        if (!currentDetail) return;
        const snap = await mystack.invokeData(() => window.api.projectLogsSnapshot(currentDetail.site.name));
        if (!snap) return;
        logCursors = snap.cursors;
        logMode = 'since';
        logGroupsCache = [];
        logUnattributedCache = [];
        renderProjectLogsView({ rotatedFiles: [], ignoredOtherSites: 0 });
        startLogPolling();
        mystack.toast('Đã ghi nhớ vị trí đọc log. Sẽ chỉ hiển thị lỗi vừa phát sinh.', 'info');
      },
      false,
      logMode === 'since' ? 'primary' : ''
    );
    const recentBtn = mystack.button('Xem lịch sử gần đây', async () => {
      stopLogPolling();
      logMode = 'recent';
      logCursors = null;
      await loadProjectLogs({ appendSince: false });
    }, false, logMode === 'recent' ? 'primary' : 'quiet');
    const refreshBtn = mystack.button('↻ Làm mới', () => loadProjectLogs({ appendSince: logMode === 'since' }), false, 'quiet');
    const searchInput = mystack.makeEl('input', 'field field--compact pd-log-search');
    searchInput.type = 'search';
    searchInput.placeholder = 'Lọc lỗi, thông báo, tên file…';
    searchInput.value = logQuery;
    searchInput.addEventListener('input', () => {
      logQuery = searchInput.value;
      renderProjectLogsView(meta);
    });
    const levelSel = mystack.makeEl('select', 'field field--compact');
    levelSel.append(
      Object.assign(mystack.makeEl('option', 'field__option', 'Mọi mức độ'), { value: 'all' }),
      Object.assign(mystack.makeEl('option', 'field__option', 'Lỗi (Error/Fatal)'), { value: 'error' }),
      Object.assign(mystack.makeEl('option', 'field__option', 'Cảnh báo (Warning)'), { value: 'warning' })
    );
    levelSel.value = logLevel;
    levelSel.addEventListener('change', () => {
      logLevel = levelSel.value;
      renderProjectLogsView(meta);
    });
    const fullLogBtn = mystack.button('Mở Nhật ký đầy đủ', () => mystack.modules.logs?.openFor('php'), false, 'quiet');
    toolbar.append(sinceBtn, recentBtn, refreshBtn, searchInput, levelSel, fullLogBtn);

    const metaBar = mystack.makeEl('div', 'pd-log-meta');
    const projFiltered = logGroupsCache.filter(filterFn);
    const unattrFiltered = logUnattributedCache.filter(filterFn);
    metaBar.append(
      mystack.makeEl('span', 'tag-badge', logMode === 'since' ? 'Chế độ: Từ mốc theo dõi' : 'Chế độ: Lịch sử gần đây'),
      mystack.makeEl('span', 'tag-badge', `${projFiltered.length} nhóm lỗi dự án`),
      mystack.makeEl('span', 'tag-badge', `${unattrFiltered.length} lỗi chưa xác định dự án`)
    );
    if (meta.ignoredOtherSites) {
      metaBar.append(mystack.makeEl('span', 'tag-badge', `Đã ẩn ${meta.ignoredOtherSites} lỗi của site khác`));
    }
    if (meta.rotatedFiles?.length) {
      metaBar.append(mystack.makeEl('span', 'tag-badge tag-badge--accent', `Log xoay vòng: ${meta.rotatedFiles.join(', ')}`));
    }

    const listWrap = mystack.makeEl('div', 'log-error-list');
    if (projFiltered.length) {
      listWrap.replaceChildren(...projFiltered.map(buildErrorCard));
    } else {
      listWrap.append(mystack.makeEl('p', 'conflict-row__reason', logMode === 'since' ? 'Chưa có lỗi PHP mới nào của dự án này kể từ lúc bấm Theo dõi từ bây giờ.' : 'Chưa phát hiện lỗi PHP nào thuộc dự án này.'));
    }

    const nodes = [toolbar, metaBar, listWrap];
    if (unattrFiltered.length) {
      const unattr = mystack.makeEl('details', 'log-unattributed');
      unattr.append(mystack.makeEl('summary', 'log-unattributed__summary', `Lỗi chưa xác định dự án (${unattrFiltered.length})`));
      const unBody = mystack.makeEl('div', 'log-error-list log-unattributed__body');
      unBody.replaceChildren(...unattrFiltered.map(buildErrorCard));
      unattr.append(unBody);
      nodes.push(unattr);
    }

    body.replaceChildren(...nodes);
  }

  async function loadProjectLogs({ appendSince = false } = {}) {
    if (!currentDetail) return;
    const res = await mystack.invokeData(() => window.api.projectLogsRead({
      name: currentDetail.site.name,
      mode: logMode,
      cursors: logMode === 'since' ? logCursors : null
    }));
    if (!res) return;
    logCursors = res.nextCursors || logCursors;
    if (appendSince && logMode === 'since') {
      logGroupsCache = mergeGroupLists(logGroupsCache, res.projectGroups || []);
      logUnattributedCache = mergeGroupLists(logUnattributedCache, res.unattributedGroups || []);
    } else {
      logGroupsCache = res.projectGroups || [];
      logUnattributedCache = res.unattributedGroups || [];
    }
    renderProjectLogsView({
      ignoredOtherSites: res.ignoredOtherSites || 0,
      rotatedFiles: res.rotatedFiles || []
    });
  }

  function renderDetail(detail) {
    currentDetail = detail;
    const site = detail.site;
    document.querySelector('#pd-title').textContent = site.host;
    document.querySelector('#pd-type-badge').textContent = site.type.toUpperCase();
    const stBadge = document.querySelector('#pd-status-badge');
    stBadge.className = `status${site.enabled !== false ? ' status--running' : ''}`;
    stBadge.textContent = site.enabled !== false ? 'Đang chạy' : 'Đang tắt';
    document.querySelector('#pd-path').textContent = site.directory;
    document.querySelector('#pd-size').textContent = `Dung lượng: ${mystack.formatBytes(detail.sizeBytes)}`;
    document.querySelector('#pd-db-label').textContent = `DB: ${site.dbName || 'Chưa gắn'}`;
    document.querySelector('#pd-last-opened').textContent = `Mở cuối: ${site.lastOpenedAt ? mystack.timeAgo(site.lastOpenedAt) : '—'}`;
    document.querySelector('#pd-open-admin').hidden = !site.adminPath;
    document.querySelector('#pd-open-nasani').hidden = site.type !== 'nasani';
    document.querySelector('#pd-note-tag').value = site.tag || '';
    document.querySelector('#pd-note-color').value = site.color || '';
    document.querySelector('#pd-note-text').value = site.note || '';
    document.querySelector('#pd-env-editor').value = detail.env?.content || '';

    const dbBody = document.querySelector('#pd-database-body');
    if (site.dbName) {
      const info = mystack.makeEl('p', 'validator-item__detail', `Database liên kết: ${site.dbName} (${(detail.tables || []).length} bảng).`);
      const acts = mystack.makeEl('div', 'filter-strip');
      const port = mystack.state.current?.settings?.apachePort || 80;
      acts.append(
        mystack.button('Mở phpMyAdmin ↗', () => mystack.request(() => window.api.openUrl(`http://127.0.0.1:${port}/phpmyadmin/index.php?route=/database/structure&db=${encodeURIComponent(site.dbName)}`)), false, 'primary'),
        mystack.button('Backup Database', () => mystack.request(() => window.api.backupDatabase(site.dbName), `Đã backup ${site.dbName}.`)),
        mystack.button('Quản lý tất cả DB', () => mystack.showView('databases'), false, 'quiet')
      );
      const tblWrap = mystack.makeEl('div', 'chip-group');
      (detail.tables || []).slice(0, 60).forEach(t => tblWrap.append(mystack.makeEl('span', 'tag-badge', t)));
      dbBody.replaceChildren(info, acts, tblWrap);
    } else {
      dbBody.replaceChildren(mystack.progress.emptyState({
        title: 'Chưa phát hiện database',
        desc: 'Kiểm tra biến DB_DATABASE trong tab .env hoặc mở Database Manager.',
        actionLabel: 'Mở tab .env',
        onAction: () => switchTab('env')
      }));
    }

    const gitBody = document.querySelector('#pd-git-body');
    if (detail.gitStatus?.isRepo) {
      const info = mystack.makeEl('p', 'validator-item__detail', `Branch: ${detail.gitStatus.branch} · ${detail.gitStatus.files.length} tệp thay đổi.`);
      gitBody.replaceChildren(info, mystack.button('Mở Git Manager cho dự án này', () => mystack.modules.git?.openForSite(site.name), false, 'primary'));
    } else {
      gitBody.replaceChildren(mystack.progress.emptyState({
        title: 'Chưa phải Git repository',
        desc: 'Mở Git Manager để tạo .gitignore hoặc quản lý dự án khác.',
        actionLabel: 'Mở Git Manager',
        onAction: () => mystack.modules.git?.openForSite(site.name)
      }));
    }

    const deployBody = document.querySelector('#pd-deploy-body');
    const isVip = Boolean(mystack.state.current?.vipActive);
    deployBody.replaceChildren(mystack.progress.emptyState({
      title: isVip ? 'Triển khai lên Hosting' : 'Deploy Hosting yêu cầu Key VIP',
      desc: isVip ? `Mở trình Deploy đã chọn sẵn dự án ${site.name}.` : 'Nhập Key VIP trong Cài đặt để mở khóa Deploy Hosting.',
      actionLabel: isVip ? 'Mở Deploy Hosting' : 'Mở Cài đặt',
      onAction: () => isVip ? mystack.modules.deploy?.openForSite(site.name) : mystack.showView('settings')
    }));

    const bkBody = document.querySelector('#pd-backup-body');
    const createBkBtn = mystack.button('📦 Tạo Backup dự án này', async () => {
      const res = await mystack.invokeData(() => window.api.backupCreate({ name: site.name, type: site.dbName ? 'full' : 'source' }));
      if (res) {
        mystack.toast(`Đã tạo backup ${res.file}.`, 'success');
        open(site.name, 'backup');
      }
    }, false, 'primary');
    const bkList = mystack.makeEl('ul', 'activity-list');
    if ((detail.backups || []).length) {
      bkList.replaceChildren(...detail.backups.map(b => {
        const li = mystack.makeEl('li', 'activity-item');
        const bBody = mystack.makeEl('div', 'activity-item__body');
        bBody.append(
          mystack.makeEl('strong', 'activity-item__title', `${b.type.toUpperCase()} · ${b.file}`),
          mystack.makeEl('span', 'activity-item__meta', `${mystack.formatBytes(b.sizeBytes)} · ${mystack.timeAgo(b.createdAt)}`)
        );
        li.append(bBody, mystack.button('Mở Backup Center', () => mystack.showView('backup'), false, 'quiet'));
        return li;
      }));
    } else {
      const li = mystack.makeEl('li', 'activity-item');
      li.append(mystack.makeEl('span', 'activity-item__meta', 'Chưa có bản backup nào cho dự án này.'));
      bkList.append(li);
    }
    bkBody.replaceChildren(createBkBtn, bkList);
  }

  async function open(siteName, tab = 'overview') {
    if (mystack.state.selectedSiteDetail !== siteName) {
      stopLogPolling();
      logMode = 'recent';
      logCursors = null;
      logGroupsCache = [];
      logUnattributedCache = [];
    }
    mystack.state.selectedSiteDetail = siteName;
    mystack.showView('project-detail');
    const detail = await mystack.invokeData(() => window.api.projectDetail(siteName));
    if (detail) renderDetail(detail);
    switchTab(tab);
    window.api.projectMarkOpened(siteName).catch(() => {});
  }

  function init() {
    document.querySelector('#pd-back-btn')?.addEventListener('click', () => { stopLogPolling(); mystack.showView('sites'); });
    document.querySelector('#pd-start-work')?.addEventListener('click', () => {
      if (currentDetail) mystack.modules.projects?.openWorkspaceLaunch(currentDetail.site.name);
    });
    document.querySelectorAll('[data-pd-tab]').forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.dataset.pdTab));
    });
    document.querySelector('#pd-open-web')?.addEventListener('click', () => {
      if (!currentDetail) return;
      const s = currentDetail.site;
      const cfg = mystack.state.current.settings;
      mystack.request(() => window.api.openUrl(`${s.https ? 'https://' : 'http://'}${s.host}:${s.https ? cfg.apacheSslPort : cfg.apachePort}`));
    });
    document.querySelector('#pd-open-admin')?.addEventListener('click', () => {
      if (!currentDetail?.site?.adminPath) return;
      const s = currentDetail.site;
      const cfg = mystack.state.current.settings;
      mystack.request(() => window.api.openUrl(`${s.https ? 'https://' : 'http://'}${s.host}:${s.https ? cfg.apacheSslPort : cfg.apachePort}${s.adminPath}`));
    });
    document.querySelector('#pd-open-editor')?.addEventListener('click', () => {
      if (currentDetail) mystack.request(() => window.api.openEditor(currentDetail.site.name));
    });
    document.querySelector('#pd-open-terminal')?.addEventListener('click', () => {
      if (currentDetail) mystack.modules.terminal?.openForSite(currentDetail.site.name);
    });
    document.querySelector('#pd-open-pma')?.addEventListener('click', () => {
      if (!currentDetail) return;
      const port = mystack.state.current?.settings?.apachePort || 80;
      const db = currentDetail.site.dbName;
      const url = db
        ? `http://127.0.0.1:${port}/phpmyadmin/index.php?route=/database/structure&db=${encodeURIComponent(db)}`
        : `http://127.0.0.1:${port}/phpmyadmin/`;
      mystack.request(() => window.api.openUrl(url));
    });
    document.querySelector('#pd-clear-cache')?.addEventListener('click', async () => {
      if (!currentDetail) return;
      const res = await mystack.invokeData(() => window.api.clearSiteCache(currentDetail.site.name));
      if (res) mystack.toast(`Đã dọn ${res.removedFiles} mục cache.`, 'success');
    });
    document.querySelector('#pd-backup-btn')?.addEventListener('click', () => switchTab('backup'));
    document.querySelector('#pd-deploy-btn')?.addEventListener('click', () => {
      if (currentDetail && mystack.state.current?.vipActive) mystack.modules.deploy?.openForSite(currentDetail.site.name);
      else mystack.toast('Cần kích hoạt Key VIP trong Cài đặt.', 'warning');
    });
    document.querySelector('#pd-save-meta')?.addEventListener('click', async () => {
      if (!currentDetail) return;
      await mystack.mutate(() => window.api.setSite({
        name: currentDetail.site.name,
        tag: document.querySelector('#pd-note-tag').value.trim(),
        color: document.querySelector('#pd-note-color').value,
        note: document.querySelector('#pd-note-text').value
      }), 'Đã lưu ghi chú dự án.');
    });
    document.querySelector('#pd-save-env')?.addEventListener('click', async () => {
      if (!currentDetail) return;
      const res = await mystack.invokeData(() => window.api.projectEnvWrite(currentDetail.site.name, document.querySelector('#pd-env-editor').value));
      if (res) mystack.toast('Đã lưu .env (tự động sao lưu .env.bak).', 'success');
    });
    document.querySelector('#pd-open-nasani')?.addEventListener('click', () => {
      if (currentDetail) mystack.modules.nasani?.openForSite(currentDetail.site.name);
    });
    document.querySelector('#pd-rename-btn')?.addEventListener('click', () => {
      if (!currentDetail) return;
      mystack.modal.promptText({
        title: `Đổi tên ${currentDetail.site.name}`,
        label: 'Tên dự án mới',
        defaultValue: currentDetail.site.name,
        confirmLabel: 'Đổi tên',
        onSubmit: async newName => {
          const res = await mystack.mutate(() => window.api.projectRename({ oldName: currentDetail.site.name, newName, renameFolder: false }), `Đã đổi tên thành ${newName}.`);
          if (res?.newName) open(res.newName, activeTab);
        }
      });
    });
  }

  mystack.modules.projectDetail = { init, open, switchTab };
})();
