(() => {
  const mystack = window.MyStack;
  let profiles = [];
  let quickMode = 'changed';
  let currentRemoteDir = '/public_html';
  let createKind = '';

  function setNotice(msg = '', isError = false) {
    const el = document.querySelector('#deploy-notice');
    if (!el) return;
    el.textContent = msg;
    el.hidden = !msg;
    el.classList.toggle('notice--error', Boolean(isError));
  }

  function readFtp() {
    return {
      id: document.querySelector('#deploy-profile-select')?.value || '',
      name: document.querySelector('#deploy-profile-name')?.value.trim() || '',
      environment: document.querySelector('#deploy-environment')?.value || 'demo',
      protocol: document.querySelector('#deploy-protocol')?.value || 'ftp',
      host: document.querySelector('#deploy-host')?.value.trim() || '',
      port: Number(document.querySelector('#deploy-port')?.value) || 21,
      user: document.querySelector('#deploy-user')?.value.trim() || '',
      password: document.querySelector('#deploy-pass')?.value || '',
      remotePath: document.querySelector('#deploy-remote-path')?.value.trim() || '/public_html',
      demoUrl: document.querySelector('#deploy-demo-url')?.value.trim() || ''
    };
  }

  function readDb() {
    return {
      host: document.querySelector('#deploy-db-host')?.value.trim() || 'localhost',
      port: Number(document.querySelector('#deploy-db-port')?.value) || 3306,
      name: document.querySelector('#deploy-db-name')?.value.trim() || '',
      user: document.querySelector('#deploy-db-user')?.value.trim() || '',
      password: document.querySelector('#deploy-db-pass')?.value || ''
    };
  }

  function readOptions() {
    return {
      quickMode,
      exportDb: document.querySelector('#deploy-export-db').checked,
      autoImportDb: document.querySelector('#deploy-auto-import-db').checked,
      autoEnv: document.querySelector('#deploy-auto-env').checked,
      cleanTables: document.querySelector('#deploy-clean-db').checked,
      includeVendor: document.querySelector('#deploy-include-vendor').checked,
      incremental: document.querySelector('#deploy-incremental').checked,
      gitOnly: document.querySelector('#deploy-git-only').checked,
      zipMode: document.querySelector('#deploy-zip-mode').checked,
      skipThumbsCache: document.querySelector('#deploy-skip-thumbs').checked,
      clearRemoteCache: document.querySelector('#deploy-clear-cache').checked,
      excludePatterns: document.querySelector('#deploy-excludes').value.trim(),
      concurrency: Number(document.querySelector('#deploy-concurrency').value) || 1,
      importMode: document.querySelector('#deploy-import-mode').value || 'auto',
      localDbName: document.querySelector('#deploy-local-db').value || ''
    };
  }

  function fillProfile(p) {
    if (!p) return;
    document.querySelector('#deploy-profile-name').value = p.name || '';
    document.querySelector('#deploy-environment').value = p.environment || 'demo';
    document.querySelector('#deploy-protocol').value = p.protocol || 'ftp';
    document.querySelector('#deploy-host').value = p.host || '';
    document.querySelector('#deploy-port').value = p.port || 21;
    document.querySelector('#deploy-user').value = p.user || '';
    document.querySelector('#deploy-pass').value = p.password || '';
    document.querySelector('#deploy-remote-path').value = p.remotePath || '/public_html';
    document.querySelector('#deploy-demo-url').value = p.demoUrl || '';
    document.querySelector('#deploy-db-host').value = p.remoteDbHost || 'localhost';
    document.querySelector('#deploy-db-port').value = p.remoteDbPort || 3306;
    document.querySelector('#deploy-db-name').value = p.remoteDbName || '';
    document.querySelector('#deploy-db-user').value = p.remoteDbUser || '';
    document.querySelector('#deploy-db-pass').value = p.remoteDbPass || '';
    document.querySelector('#deploy-import-mode').value = p.importMode || 'auto';
  }

  function renderProfiles(selectedId = '') {
    const sel = document.querySelector('#deploy-profile-select');
    if (!sel) return;
    sel.replaceChildren(
      Object.assign(mystack.makeEl('option', 'field__option', '-- Hồ sơ mới --'), { value: '' }),
      ...profiles.map(p => Object.assign(mystack.makeEl('option', 'field__option', `${p.name} [${(p.environment || 'demo').toUpperCase()}]`), { value: p.id }))
    );
    if (selectedId && profiles.some(p => p.id === selectedId)) sel.value = selectedId;
  }

  async function refreshHistory() {
    const list = document.querySelector('#deploy-history-list');
    if (!list) return;
    const res = await window.api.deployHistory().catch(() => null);
    const items = res?.ok ? res.data : [];
    if (!items.length) {
      const li = mystack.makeEl('li', 'activity-item');
      li.append(mystack.makeEl('span', 'activity-item__meta', 'Chưa có lịch sử deploy nào.'));
      list.replaceChildren(li);
      return;
    }
    list.replaceChildren(...items.map(it => {
      const li = mystack.makeEl('li', 'activity-item');
      const body = mystack.makeEl('div', 'activity-item__body');
      body.append(
        mystack.makeEl('strong', 'activity-item__title', `${it.project} → ${it.profileName} [${(it.environment || 'demo').toUpperCase()}]`),
        mystack.makeEl('span', 'activity-item__meta', `${it.uploadedFiles} file · ${it.mode}${it.dbSynced ? ' · DB' : ''} · ${(it.durationMs / 1000).toFixed(1)}s`)
      );
      li.append(body, mystack.makeEl('span', 'activity-item__time', mystack.timeAgo(it.at)));
      return li;
    }));
  }

  async function initView() {
    if (!mystack.state.current?.vipActive) return;
    const sites = mystack.state.current?.sites || [];
    const siteSel = document.querySelector('#deploy-site-select');
    const prev = siteSel.value;
    siteSel.replaceChildren(...sites.map(s => Object.assign(mystack.makeEl('option', 'field__option', s.name), { value: s.directory })));
    if (sites.some(s => s.directory === prev)) siteSel.value = prev;
    if (siteSel.value) {
      document.querySelector('#deploy-project-path').value = siteSel.value;
      document.querySelector('#deploy-env-badge').textContent = siteSel.options[siteSel.selectedIndex]?.textContent || 'Đã chọn';
    }
    const dbRes = await window.api.databases().catch(() => null);
    const dbSel = document.querySelector('#deploy-local-db');
    const dbs = dbRes?.ok ? dbRes.data : [];
    dbSel.replaceChildren(
      Object.assign(mystack.makeEl('option', 'field__option', '-- Không chọn DB --'), { value: '' }),
      ...dbs.map(d => Object.assign(mystack.makeEl('option', 'field__option', d), { value: d }))
    );
    const profRes = await window.api.deployProfilesList().catch(() => null);
    if (profRes?.ok) {
      profiles = profRes.data || [];
      renderProfiles();
    }
    refreshHistory();
  }

  function openForSite(siteName) {
    mystack.showView('deploy');
    const site = (mystack.state.current?.sites || []).find(s => s.name === siteName);
    if (site) {
      setTimeout(() => {
        const sel = document.querySelector('#deploy-site-select');
        if (sel) sel.value = site.directory;
        document.querySelector('#deploy-project-path').value = site.directory;
        if (site.dbName) document.querySelector('#deploy-local-db').value = site.dbName;
      }, 80);
    }
  }

  async function loadRemote(targetDir) {
    currentRemoteDir = targetDir || '/';
    document.querySelector('#deploy-remote-cwd').value = currentRemoteDir;
    const res = await mystack.invokeData(() => window.api.deployRemoteList(readFtp(), currentRemoteDir));
    if (!res) return;
    const tbody = document.querySelector('#deploy-remote-tbody');
    tbody.replaceChildren(...(res.entries || []).map(e => {
      const tr = mystack.makeEl('tr', 'data-table__row');
      const nameCell = mystack.makeEl('td', 'data-table__cell');
      if (e.isDirectory) {
        const btn = mystack.makeEl('button', 'item-name__link', `📁 ${e.name}`);
        btn.type = 'button';
        btn.addEventListener('click', () => loadRemote((currentRemoteDir === '/' ? '' : currentRemoteDir) + '/' + e.name));
        nameCell.append(btn);
      } else {
        nameCell.textContent = e.name;
      }
      tr.append(
        nameCell,
        mystack.makeEl('td', 'data-table__cell', e.isDirectory ? '—' : mystack.formatBytes(e.size)),
        mystack.makeEl('td', 'data-table__cell', e.date || '—'),
        Object.assign(mystack.makeEl('td', 'data-table__cell'), {})
      );
      tr.lastChild.append(mystack.button('Xóa', async () => {
        const p = (currentRemoteDir === '/' ? '' : currentRemoteDir) + '/' + e.name;
        const ok = await mystack.invokeData(() => window.api.deployRemoteDelete(readFtp(), p, e.isDirectory));
        if (ok) loadRemote(currentRemoteDir);
      }, false, 'quiet'));
      return tr;
    }));
  }

  function init() {
    document.querySelectorAll('[data-quick-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        quickMode = btn.dataset.quickMode;
        document.querySelectorAll('[data-quick-mode]').forEach(b => b.classList.toggle('preset-chip--active', b === btn));
        document.querySelector('#deploy-incremental').checked = quickMode === 'changed';
      });
    });
    document.querySelector('#deploy-site-select')?.addEventListener('change', event => {
      document.querySelector('#deploy-project-path').value = event.target.value;
    });
    document.querySelector('#deploy-pick-folder')?.addEventListener('click', async () => {
      const picked = await mystack.invokeData(() => window.api.pickFolder());
      if (picked) document.querySelector('#deploy-project-path').value = picked.path;
    });
    document.querySelector('#deploy-profile-select')?.addEventListener('change', event => {
      const p = profiles.find(item => item.id === event.target.value);
      if (p) fillProfile(p);
    });
    document.querySelector('#deploy-profile-save')?.addEventListener('click', async () => {
      const ftp = readFtp();
      const db = readDb();
      const saved = await mystack.invokeData(() => window.api.deployProfilesSave({
        ...ftp,
        remoteDbHost: db.host,
        remoteDbPort: db.port,
        remoteDbName: db.name,
        remoteDbUser: db.user,
        remoteDbPass: db.password,
        importMode: document.querySelector('#deploy-import-mode').value
      }));
      if (saved) {
        const list = await window.api.deployProfilesList();
        if (list?.ok) profiles = list.data || [];
        renderProfiles(saved.id);
        mystack.toast(`Đã lưu hồ sơ "${saved.name}".`, 'success');
      }
    });
    document.querySelector('#deploy-profile-delete')?.addEventListener('click', async () => {
      const id = document.querySelector('#deploy-profile-select').value;
      if (!id) return;
      const res = await mystack.invokeData(() => window.api.deployProfilesRemove(id));
      if (res) { profiles = res; renderProfiles(''); mystack.toast('Đã xóa hồ sơ.', 'success'); }
    });
    document.querySelector('#deploy-precheck-btn')?.addEventListener('click', async () => {
      const projectDir = document.querySelector('#deploy-project-path').value;
      const res = await mystack.invokeData(() => window.api.deployPrecheck({
        projectDir,
        profileId: document.querySelector('#deploy-profile-select').value,
        ftpConfig: readFtp(),
        dbConfig: readDb(),
        options: readOptions(),
        quickMode
      }));
      const box = document.querySelector('#deploy-precheck-box');
      if (!res || !box) return;
      box.hidden = false;
      box.replaceChildren(...res.checks.map(c => {
        const row = mystack.makeEl('div', `validator-item validator-item--${c.level}`);
        row.append(mystack.makeEl('strong', 'validator-item__title', c.title), mystack.makeEl('p', 'validator-item__detail', c.detail));
        return row;
      }));
    });
    document.querySelector('#deploy-compare-btn')?.addEventListener('click', async () => {
      const projectDir = document.querySelector('#deploy-project-path').value;
      const res = await mystack.invokeData(() => window.api.deployCompare({
        projectDir,
        profileId: document.querySelector('#deploy-profile-select').value,
        options: readOptions(),
        quickMode
      }));
      const box = document.querySelector('#deploy-preview-box');
      if (!res || !box) return;
      box.hidden = false;
      box.textContent = `So sánh Local / Manifest:\n• File mới: ${res.summary.added}\n• File ghi đè: ${res.summary.overwrite}\n• Không đổi: ${res.summary.unchanged}\n\n`
        + [...res.overwrite.slice(0, 20).map(f => `[GHI ĐÈ] ${f.relPath}`), ...res.added.slice(0, 20).map(f => `[MỚI] ${f.relPath}`)].join('\n');
    });
    document.querySelector('#deploy-preview-btn')?.addEventListener('click', async () => {
      const projectDir = document.querySelector('#deploy-project-path').value;
      const res = await mystack.invokeData(() => window.api.deployPreview({
        projectDir,
        profileId: document.querySelector('#deploy-profile-select').value,
        options: readOptions()
      }));
      const box = document.querySelector('#deploy-preview-box');
      if (!res || !box) return;
      box.hidden = false;
      box.textContent = `Xem trước: ${res.totalFiles || res.files?.length || 0} file (${mystack.formatBytes(res.totalBytes || 0)}).\n`
        + (res.files || []).slice(0, 40).map(f => f.relPath || f).join('\n');
    });
    document.querySelector('#deploy-test-btn')?.addEventListener('click', async () => {
      setNotice('Đang kiểm tra kết nối FTP…');
      const res = await mystack.invokeData(() => window.api.deployTest(readFtp()));
      if (res) setNotice(`Kết nối thành công! Thư mục hiện tại: ${res.pwd || '/'}`, false);
    });
    document.querySelector('#deploy-browse-remote-btn')?.addEventListener('click', () => {
      document.querySelector('#deploy-remote-browser').hidden = false;
      loadRemote(document.querySelector('#deploy-remote-path').value || '/public_html');
    });
    document.querySelector('#deploy-remote-up')?.addEventListener('click', () => {
      const parts = currentRemoteDir.split('/').filter(Boolean);
      parts.pop();
      loadRemote('/' + parts.join('/'));
    });
    document.querySelector('#deploy-remote-pub')?.addEventListener('click', () => loadRemote('/public_html'));
    document.querySelector('#deploy-remote-refresh')?.addEventListener('click', () => loadRemote(currentRemoteDir));
    document.querySelector('#deploy-remote-go')?.addEventListener('click', () => loadRemote(document.querySelector('#deploy-remote-cwd').value));
    document.querySelector('#deploy-remote-use-cwd')?.addEventListener('click', () => {
      document.querySelector('#deploy-remote-path').value = currentRemoteDir;
      mystack.toast(`Đã chọn ${currentRemoteDir}.`, 'success');
    });
    document.querySelector('#deploy-remote-mkdir-btn')?.addEventListener('click', () => { createKind = 'dir'; document.querySelector('#deploy-remote-create-box').hidden = false; });
    document.querySelector('#deploy-remote-mkfile-btn')?.addEventListener('click', () => { createKind = 'file'; document.querySelector('#deploy-remote-create-box').hidden = false; });
    document.querySelector('#deploy-remote-create-cancel')?.addEventListener('click', () => { document.querySelector('#deploy-remote-create-box').hidden = true; });
    document.querySelector('#deploy-remote-create-confirm')?.addEventListener('click', async () => {
      const name = document.querySelector('#deploy-remote-create-name').value.trim();
      if (!name) return;
      if (createKind === 'dir') await mystack.invokeData(() => window.api.deployRemoteMkdir(readFtp(), currentRemoteDir, name));
      else await mystack.invokeData(() => window.api.deployRemoteMkfile(readFtp(), currentRemoteDir, name, ''));
      document.querySelector('#deploy-remote-create-box').hidden = true;
      loadRemote(currentRemoteDir);
    });
    document.querySelector('#deploy-abort-btn')?.addEventListener('click', () => window.api.deployAbort());
    document.querySelector('#deploy-run-btn')?.addEventListener('click', async () => {
      const projectDir = document.querySelector('#deploy-project-path').value;
      if (!projectDir) { setNotice('Vui lòng chọn dự án cần deploy.', true); return; }
      const abortBtn = document.querySelector('#deploy-abort-btn');
      const prog = document.querySelector('#deploy-progress');
      abortBtn.hidden = false;
      prog.hidden = false;
      try {
        const res = await mystack.invokeData(() => window.api.deployRun({
          projectDir,
          profileId: document.querySelector('#deploy-profile-select').value,
          ftpConfig: readFtp(),
          dbConfig: readDb(),
          options: readOptions()
        }));
        if (res) {
          document.querySelector('#deploy-result-panel').hidden = false;
          document.querySelector('#deploy-result-log').textContent = `Đã deploy thành công!\nFile đã upload: ${res.uploadedCount || 0}\nThời gian: ${((res.durationMs || 0) / 1000).toFixed(1)}s`;
          const demoUrl = readFtp().demoUrl;
          const openBtn = document.querySelector('#deploy-open-demo');
          openBtn.hidden = !demoUrl;
          openBtn.onclick = () => mystack.request(() => window.api.openUrl(demoUrl));
          mystack.toast('Deploy hoàn tất!', 'success');
          refreshHistory();
        }
      } finally {
        abortBtn.hidden = true;
        prog.hidden = true;
      }
    });
    document.querySelector('#deploy-sync-db-btn')?.addEventListener('click', async () => {
      const res = await mystack.invokeData(() => window.api.deploySyncDb({
        projectDir: document.querySelector('#deploy-project-path').value,
        ftpConfig: readFtp(),
        dbConfig: readDb(),
        options: readOptions()
      }));
      if (res) mystack.toast('Đồng bộ database lên host thành công!', 'success');
    });
    document.querySelector('#deploy-verify-url-btn')?.addEventListener('click', async () => {
      const url = readFtp().demoUrl;
      if (!url) { mystack.toast('Nhập URL Demo trước.', 'warning'); return; }
      const res = await mystack.invokeData(() => window.api.deployVerifyUrl(url));
      if (res?.ok) mystack.toast(`Website phản hồi OK (HTTP ${res.status} · ${res.latencyMs}ms).`, 'success');
      else mystack.toast(`Website lỗi: ${res?.error || (res?.hasFatal ? 'Có PHP Fatal Error' : 'HTTP ' + res?.status)}`, 'error');
    });
    document.querySelector('#deploy-history-refresh')?.addEventListener('click', refreshHistory);
    window.api.onDeployProgress?.(p => {
      const prog = document.querySelector('#deploy-progress');
      if (prog && !prog.hidden) {
        document.querySelector('#deploy-progress-label').textContent = p.message || p.stage || 'Đang xử lý…';
        document.querySelector('#deploy-progress-bar').value = Number(p.percent || 0);
      }
    });
  }

  mystack.modules.deploy = { init, initView, openForSite, refreshHistory };
})();
