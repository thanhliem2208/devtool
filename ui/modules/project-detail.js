(() => {
  const mystack = window.MyStack;
  let currentDetail = null;
  let activeTab = 'overview';

  function switchTab(tab) {
    activeTab = tab;
    document.querySelectorAll('[data-pd-tab]').forEach(btn => {
      btn.classList.toggle('sub-tab--active', btn.dataset.pdTab === tab);
    });
    ['overview', 'env', 'database', 'git', 'logs', 'deploy', 'backup'].forEach(key => {
      const panel = document.querySelector(`#pd-panel-${key}`);
      if (panel) panel.hidden = key !== tab;
    });
    if (tab === 'logs') loadProjectLogs();
  }

  async function loadProjectLogs() {
    const body = document.querySelector('#pd-logs-body');
    if (!body) return;
    const res = await window.api.logs('php', 80).catch(() => null);
    const lines = res?.ok ? res.data : [];
    const pre = mystack.makeEl('pre', 'console-box', lines.length ? lines.join('\n') : 'Chưa có log PHP gần đây.');
    const btn = mystack.button('Mở Nhật ký đầy đủ', () => mystack.modules.logs?.openFor('php'), false, 'quiet');
    body.replaceChildren(btn, pre);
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
    mystack.state.selectedSiteDetail = siteName;
    mystack.showView('project-detail');
    switchTab(tab);
    window.api.projectMarkOpened(siteName).catch(() => {});
    const detail = await mystack.invokeData(() => window.api.projectDetail(siteName));
    if (detail) renderDetail(detail);
  }

  function init() {
    document.querySelector('#pd-back-btn')?.addEventListener('click', () => mystack.showView('sites'));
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
