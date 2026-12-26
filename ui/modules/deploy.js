(() => {
  const mystack = window.MyStack;
  let profiles = [];
  let quickMode = 'changed';
  let currentRemoteDir = '/public_html';
  let createKind = '';
  let lastDeployId = '';

  const STEP_LABELS = {
    export_db: 'Xuất & chuẩn hóa SQL',
    scan: 'Quét danh sách file',
    connect: 'Kết nối hosting',
    conflict_check: 'Kiểm tra xung đột nội dung',
    backup_remote: 'Sao lưu bản gốc trên host',
    upload: 'Tải mã nguồn lên host',
    baseline: 'Lưu mốc nội dung deploy',
    manifest: 'Cập nhật manifest',
    import_db: 'Nhập SQL lên host',
    upload_sql: 'Tải file SQL lên host',
    clear_cache: 'Xóa cache trên host',
    verify_url: 'Kiểm tra URL sau deploy',
    error: 'Gặp lỗi'
  };

  const CONFLICT_LABELS = {
    remote_modified: { text: 'Host đã sửa', cls: 'status--warning' },
    remote_deleted: { text: 'Host đã xóa', cls: 'status--danger' },
    no_baseline: { text: 'Chưa có mốc', cls: 'status--warning' },
    unreadable: { text: 'Không đọc được', cls: 'status--danger' },
    unknown: { text: 'Không rõ trạng thái', cls: 'status--danger' },
    safe_update: { text: 'Cập nhật an toàn', cls: 'status--running' },
    new_file: { text: 'File mới', cls: 'status--installed' },
    same_as_remote: { text: 'Giống hệt host', cls: 'status--installed' }
  };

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
    const pwd = document.querySelector('#deploy-db-pass')?.value || '';
    return {
      host: document.querySelector('#deploy-db-host')?.value.trim() || 'localhost',
      port: Number(document.querySelector('#deploy-db-port')?.value) || 3306,
      name: document.querySelector('#deploy-db-name')?.value.trim() || '',
      user: document.querySelector('#deploy-db-user')?.value.trim() || '',
      pass: pwd,
      password: pwd
    };
  }

  function readOptions() {
    const autoEnv = document.querySelector('#deploy-auto-env').checked;
    const zipMode = document.querySelector('#deploy-zip-mode').checked;
    return {
      quickMode,
      exportDb: document.querySelector('#deploy-export-db').checked,
      autoImportDb: document.querySelector('#deploy-auto-import-db').checked,
      autoEnv,
      autoConfigEnv: autoEnv,
      cleanTables: document.querySelector('#deploy-clean-db').checked,
      includeVendor: document.querySelector('#deploy-include-vendor').checked,
      incremental: document.querySelector('#deploy-incremental').checked,
      gitOnly: document.querySelector('#deploy-git-only').checked,
      zipMode,
      zipDeploy: zipMode,
      skipThumbsCache: document.querySelector('#deploy-skip-thumbs').checked,
      clearRemoteCache: document.querySelector('#deploy-clear-cache').checked,
      backupBeforeOverwrite: Boolean(document.querySelector('#deploy-backup-before-overwrite')?.checked),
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

  function renderSteps(steps = []) {
    const wrap = document.querySelector('#deploy-steps-list');
    if (!wrap) return;
    wrap.replaceChildren(...steps.map(st => {
      const cls = st.status === 'ok'
        ? 'step-timeline__item--ok'
        : st.status === 'warn'
          ? 'step-timeline__item--warn'
          : st.status === 'skipped'
            ? ''
            : 'step-timeline__item--error';
      const row = mystack.makeEl('div', cls ? `step-timeline__item ${cls}` : 'step-timeline__item');
      row.append(
        mystack.makeEl('span', 'step-timeline__name', STEP_LABELS[st.id] || st.id),
        mystack.makeEl('span', 'step-timeline__detail', st.detail || st.status)
      );
      return row;
    }));
  }

  async function openRollbackModal(deployId, fallbackProfileId = '') {
    const ftp = readFtp();
    if (!ftp.host && fallbackProfileId) {
      const found = profiles.find(p => p.id === fallbackProfileId);
      if (found) fillProfile(found);
    }
    const effectiveFtp = readFtp();
    if (!effectiveFtp.host) {
      mystack.toast('Chọn hồ sơ host hoặc nhập Host/User trước khi xem trước khôi phục.', 'warning');
      return;
    }
    const preview = await mystack.invokeData(() => window.api.deployRollbackPreview({
      deployId,
      ftpConfig: effectiveFtp
    }));
    if (!preview) return;

    const dialog = document.querySelector('#deploy-rollback-dialog');
    const metaEl = document.querySelector('#deploy-rollback-meta');
    metaEl.replaceChildren(
      ...[
        { label: 'Phiên deploy', value: preview.deployId },
        { label: 'Host', value: preview.host || '—' },
        { label: 'Môi trường', value: (preview.environment || 'demo').toUpperCase() },
        { label: 'Thư mục đích', value: preview.remoteBase || '—' }
      ].map(row => {
        const div = mystack.makeEl('div', 'check-row');
        div.append(mystack.makeEl('span', 'job-row__meta', row.label), mystack.makeEl('strong', 'job-row__title', row.value));
        return div;
      })
    );

    const dbWarn = document.querySelector('#deploy-rollback-db-warning');
    dbWarn.textContent = preview.dbNotice || 'Khôi phục chỉ áp dụng cho tệp tin trên host, KHÔNG hoàn tác cơ sở dữ liệu (DB).';

    const blockersEl = document.querySelector('#deploy-rollback-blockers');
    if (preview.blockers?.length) {
      blockersEl.hidden = false;
      blockersEl.replaceChildren(...preview.blockers.map(msg => {
        const row = mystack.makeEl('div', 'validator-item validator-item--error');
        row.append(mystack.makeEl('strong', 'validator-item__title', 'Chặn khôi phục'), mystack.makeEl('p', 'validator-item__detail', msg));
        return row;
      }));
    } else {
      blockersEl.hidden = true;
      blockersEl.replaceChildren();
    }

    const driftPanel = document.querySelector('#deploy-rollback-drift-panel');
    const driftList = document.querySelector('#deploy-rollback-drift-list');
    const allowDriftBox = document.querySelector('#deploy-rollback-allow-drift');
    allowDriftBox.checked = false;
    if (preview.driftedFiles?.length) {
      driftPanel.hidden = false;
      driftList.replaceChildren(...preview.driftedFiles.map(d => {
        const li = mystack.makeEl('li', 'activity-item');
        const body = mystack.makeEl('div', 'activity-item__body');
        body.append(mystack.makeEl('strong', 'activity-item__title', d.relPath), mystack.makeEl('span', 'activity-item__meta', d.reason));
        li.append(body);
        return li;
      }));
    } else {
      driftPanel.hidden = true;
      driftList.replaceChildren();
    }

    document.querySelector('#deploy-rollback-restore-count').textContent = String(preview.filesToRestore?.length || 0);
    document.querySelector('#deploy-rollback-restore-list').textContent = (preview.filesToRestore || []).length
      ? preview.filesToRestore.map(f => `${f.relPath} (${mystack.formatBytes(f.size)})`).join('\n')
      : 'Không có file ghi đè cần khôi phục.';

    const newFiles = preview.newFilesToDelete || [];
    document.querySelector('#deploy-rollback-new-count').textContent = String(newFiles.length);
    document.querySelector('#deploy-rollback-new-list').textContent = newFiles.length
      ? newFiles.map(f => f.relPath).join('\n')
      : 'Không có file mới phát sinh.';

    const deleteNewBox = document.querySelector('#deploy-rollback-delete-new');
    deleteNewBox.checked = false;
    deleteNewBox.disabled = newFiles.length === 0;

    const submitBtn = document.querySelector('#deploy-rollback-submit');
    submitBtn.disabled = !preview.ok;

    const close = () => dialog.close();
    document.querySelector('#deploy-rollback-close').onclick = close;
    document.querySelector('#deploy-rollback-cancel').onclick = close;
    document.querySelector('#deploy-rollback-form').onsubmit = async event => {
      event.preventDefault();
      if (!preview.ok) return;
      if (preview.driftedFiles?.length && !allowDriftBox.checked) {
        mystack.toast('Cần đánh dấu xác nhận ghi đè các file đã thay đổi sau deploy.', 'warning');
        return;
      }
      const wantDeleteNew = Boolean(deleteNewBox.checked && newFiles.length > 0);
      close();
      const prog = document.querySelector('#deploy-progress');
      prog.hidden = false;
      try {
        const res = await mystack.invokeData(() => window.api.deployRollback({
          deployId: preview.deployId,
          ftpConfig: effectiveFtp,
          deleteNewFiles: wantDeleteNew,
          confirmDeleteNewFiles: wantDeleteNew,
          allowDrifted: Boolean(allowDriftBox.checked)
        }));
        if (res) {
          mystack.toast(`Đã khôi phục ${res.restoredCount} file${res.deletedNewCount ? `, xóa ${res.deletedNewCount} file mới` : ''}. (DB không hoàn tác)`, 'success');
          document.querySelector('#deploy-result-panel').hidden = false;
          document.querySelector('#deploy-result-badge').textContent = 'Đã khôi phục file';
          document.querySelector('#deploy-result-badge').className = 'status status--installed';
          document.querySelector('#deploy-result-log').textContent = `Phiên: ${res.deployId}\nKhôi phục: ${res.restoredCount} file\nĐã xóa file mới: ${res.deletedNewCount}\nLưu ý: ${res.dbNotice}`;
          refreshHistory();
        }
      } finally {
        prog.hidden = true;
      }
    };
    dialog.showModal();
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
      const statusCls = it.status === 'ok' ? 'status--running' : it.status === 'partial' ? 'status--warning' : 'status--danger';
      const statusTxt = it.status === 'ok' ? 'OK' : it.status === 'partial' ? 'Một phần' : 'Lỗi';
      const title = mystack.makeEl('strong', 'activity-item__title', `${it.project} → ${it.profileName || it.host} [${(it.environment || 'demo').toUpperCase()}]`);
      const targetInfo = it.host ? ` · ${it.host}${it.remoteBase || ''}` : '';
      const meta = mystack.makeEl('span', 'activity-item__meta', `${it.uploadedFiles} file · ${it.mode}${it.dbSynced ? ' · DB' : ''}${targetInfo} · ${(it.durationMs / 1000).toFixed(1)}s`);
      body.append(title, meta);
      if (it.detail) {
        body.append(mystack.makeEl('span', 'sched-error-text', it.detail));
      }
      const right = mystack.makeEl('div', 'history-row__actions');
      right.append(mystack.makeEl('span', `status ${statusCls}`, statusTxt));
      if (it.steps?.length) {
        right.append(mystack.button('Chi tiết', () => {
          mystack.modal.openDetailReport({
            title: `Lịch sử deploy: ${it.id}`,
            rows: [
              { label: 'Dự án', value: it.project },
              { label: 'Host', value: it.host || it.profileName || '—' },
              { label: 'Thư mục đích', value: it.remoteBase || '—' },
              { label: 'Trạng thái', value: statusTxt }
            ],
            logText: [
              'CÁC BƯỚC THỰC HIỆN:',
              ...it.steps.map(s => `[${s.status.toUpperCase()}] ${STEP_LABELS[s.id] || s.id}: ${s.detail}`),
              ...(it.changedFiles?.length ? ['\nFILE ĐÃ TÁC ĐỘNG:', ...it.changedFiles.map(f => `- ${f}`)] : []),
              ...(it.failedFiles?.length ? ['\nFILE LỖI:', ...it.failedFiles.map(f => `- ${f.relPath}: ${f.error}`)] : [])
            ].join('\n')
          });
        }, false, 'quiet'));
      }
      if (it.backupReady) {
        right.append(mystack.button('Khôi phục file', () => openRollbackModal(it.id, it.profileId), false, 'compact'));
      }
      right.append(mystack.makeEl('span', 'activity-item__time', mystack.timeAgo(it.at)));
      li.append(body, right);
      return li;
    }));
  }

  function switchDeployTab(tab) {
    const active = ['run', 'remote', 'history'].includes(tab) ? tab : 'run';
    document.querySelectorAll('[data-dp-tab]').forEach(btn => {
      const match = btn.dataset.dpTab === active;
      btn.classList.toggle('sub-tab--active', match);
      btn.setAttribute('aria-selected', String(match));
    });
    ['run', 'remote', 'history'].forEach(key => {
      const pane = document.querySelector(`#dp-pane-${key}`);
      if (pane) pane.hidden = key !== active;
    });
    if (active === 'history' && mystack.state.current?.vipActive) refreshHistory();
    if (active === 'remote' && mystack.state.current?.vipActive) {
      const ftp = readFtp();
      if (ftp.host && ftp.user) loadRemote(currentRemoteDir || ftp.remotePath || '/public_html');
    }
  }

  async function initView() {
    const vipActive = Boolean(mystack.state.current?.vipActive);
    const gate = document.querySelector('#deploy-vip-gate');
    const workspace = document.querySelector('#deploy-workspace');
    if (gate) gate.hidden = vipActive;
    if (workspace) workspace.hidden = !vipActive;
    const actions = document.querySelector('#deploy-header-actions');
    if (actions) {
      actions.querySelectorAll('button').forEach(btn => { btn.disabled = !vipActive; });
    }
    if (!vipActive) return;
    const sites = mystack.state.current?.sites || [];
    const siteSel = document.querySelector('#deploy-site-select');
    const prev = siteSel.value;
    if (!sites.length) {
      siteSel.replaceChildren(Object.assign(mystack.makeEl('option', 'field__option', '-- Chưa có dự án --'), { value: '' }));
      document.querySelector('#deploy-project-path').value = '';
      document.querySelector('#deploy-env-badge').textContent = 'Chưa chọn';
    } else {
      siteSel.replaceChildren(...sites.map(s => Object.assign(mystack.makeEl('option', 'field__option', s.name), { value: s.directory })));
      if (sites.some(s => s.directory === prev)) siteSel.value = prev;
      if (siteSel.value) {
        document.querySelector('#deploy-project-path').value = siteSel.value;
        document.querySelector('#deploy-env-badge').textContent = siteSel.options[siteSel.selectedIndex]?.textContent || 'Đã chọn';
      }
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
        mystack.makeEl('td', 'data-table__cell', e.modified || e.date || '—'),
        mystack.makeEl('td', 'data-table__cell')
      );
      tr.lastChild.append(mystack.button('Xóa', async () => {
        const p = (currentRemoteDir === '/' ? '' : currentRemoteDir) + '/' + e.name;
        const ok = await mystack.invokeData(() => window.api.deployRemoteDelete(readFtp(), p, e.isDirectory));
        if (ok) loadRemote(currentRemoteDir);
      }, false, 'quiet'));
      return tr;
    }));
  }

  function renderLiveInspection(res) {
    const box = document.querySelector('#deploy-live-box');
    if (!box || !res) return;
    box.hidden = false;
    document.querySelector('#deploy-live-target-badge').textContent = `${res.protocol.toUpperCase()} · ${res.host}${res.remoteBase} [${res.environment.toUpperCase()}]`;
    const summaryEl = document.querySelector('#deploy-live-summary');
    const c1 = mystack.makeEl('div', 'deploy-compare-card');
    c1.append(mystack.makeEl('span', 'deploy-compare-card__label', 'File mới trên host'), mystack.makeEl('strong', 'deploy-compare-card__value', String(res.newFiles.length)));
    const c2 = mystack.makeEl('div', 'deploy-compare-card');
    c2.append(mystack.makeEl('span', 'deploy-compare-card__label', 'File sắp ghi đè'), mystack.makeEl('strong', 'deploy-compare-card__value', String(res.overwriteFiles.length)));
    summaryEl.replaceChildren(c1, c2);
    document.querySelector('#deploy-live-log').textContent = [
      `Host: ${res.host}:${res.port} | Môi trường: ${res.environment.toUpperCase()} | Thư mục: ${res.remoteBase}`,
      `Tổng cần tải lên: ${res.totalToUpload} file (${mystack.formatBytes(res.totalBytes)})`,
      '',
      ...res.overwriteFiles.slice(0, 30).map(f => `[GHI ĐÈ] ${f.relPath} (local ${mystack.formatBytes(f.localSize)} / host ${mystack.formatBytes(f.remoteSize)})`),
      ...res.newFiles.slice(0, 30).map(f => `[MỚI] ${f.relPath} (${mystack.formatBytes(f.localSize)})`)
    ].join('\n');
  }

  function renderConflictDiff(diff, relPath) {
    const panel = document.querySelector('#deploy-diff-panel');
    const titleEl = document.querySelector('#deploy-diff-title');
    const noticeEl = document.querySelector('#deploy-diff-notice');
    const bodyEl = document.querySelector('#deploy-diff-body');
    if (!panel || !bodyEl) return;
    panel.hidden = false;
    titleEl.textContent = `Khác biệt: ${relPath}`;
    if (!diff || !diff.allowed) {
      noticeEl.hidden = false;
      noticeEl.textContent = diff?.reason || 'Không hiển thị khác biệt cho tệp này.';
      bodyEl.replaceChildren();
      return;
    }
    const parts = [];
    if (diff.redacted) parts.push('Đã tự động che thông tin nhạy cảm (mật khẩu, token, key).');
    if (diff.stats) parts.push(`+${diff.stats.added} dòng thêm · -${diff.stats.removed} dòng xóa.`);
    if (diff.truncated) parts.push('Nội dung khác biệt quá dài, đã rút gọn.');
    noticeEl.hidden = !parts.length;
    noticeEl.textContent = parts.join(' ');
    if (!(diff.lines || []).length) {
      bodyEl.replaceChildren(mystack.makeEl('div', 'diff-line diff-line--hunk', 'Không phát hiện khác biệt theo dòng sau khi chuẩn hóa.'));
      return;
    }
    bodyEl.replaceChildren(...diff.lines.map(ln => {
      const cls = ln.type === 'add'
        ? 'diff-line diff-line--add'
        : ln.type === 'del'
          ? 'diff-line diff-line--del'
          : ln.type === 'hunk'
            ? 'diff-line diff-line--hunk'
            : 'diff-line';
      const row = mystack.makeEl('div', cls);
      const oldSpan = mystack.makeEl('span', 'diff-line__num', ln.oldLine ?? '');
      const newSpan = mystack.makeEl('span', 'diff-line__num', ln.newLine ?? '');
      const prefix = ln.type === 'add' ? '+ ' : ln.type === 'del' ? '- ' : ln.type === 'hunk' ? '' : '  ';
      const textSpan = mystack.makeEl('span', 'diff-line__text', `${prefix}${ln.text ?? ''}`);
      row.append(oldSpan, newSpan, textSpan);
      return row;
    }));
  }

  async function openDeployConfirmModal(projectDir, ftp, db, opts, { previewOnly = false } = {}) {
    setNotice('Đang đối chiếu nội dung local, host và mốc lần deploy gần nhất…');
    const report = await mystack.invokeData(() => window.api.deployInspectConflicts({
      projectDir,
      profileId: document.querySelector('#deploy-profile-select').value,
      ftpConfig: ftp,
      dbConfig: db,
      options: opts,
      quickMode
    }));
    setNotice('');
    if (!report) return;

    const dialog = document.querySelector('#deploy-confirm-dialog');
    const sum = report.summary || {};
    document.querySelector('#deploy-confirm-title').textContent = previewOnly
      ? 'Xem trước & kiểm tra xung đột trước khi deploy'
      : 'Xác nhận triển khai lên Hosting';

    document.querySelector('#deploy-confirm-meta').replaceChildren(
      ...[
        { label: 'Host', value: `${(report.protocol || ftp.protocol || 'ftp').toUpperCase()} ${report.target.host}:${report.target.port}` },
        { label: 'Môi trường', value: (report.target.environment || 'demo').toUpperCase() },
        { label: 'Thư mục đích', value: report.target.remoteBase },
        { label: 'Chế độ', value: opts.zipDeploy ? 'Nén ZIP' : 'Tải từng file' },
        { label: 'Mốc so sánh', value: report.hasBaseline ? 'Đã có mốc cho môi trường này' : 'Chưa có mốc (lần đầu hoặc khác môi trường)' }
      ].map(row => {
        const div = mystack.makeEl('div', 'check-row');
        div.append(mystack.makeEl('span', 'job-row__meta', row.label), mystack.makeEl('strong', 'job-row__title', row.value));
        return div;
      })
    );

    document.querySelector('#deploy-conflict-summary').replaceChildren(
      mystack.makeEl('span', 'status status--running', `Sẽ gửi: ${sum.upload || 0}`),
      mystack.makeEl('span', 'status status--installed', `Giống host (bỏ qua): ${sum.sameAsRemote || 0}`),
      mystack.makeEl('span', `status ${(sum.requiresDecision || 0) > 0 ? 'status--warning' : 'status--installed'}`, `Cần xử lý: ${sum.requiresDecision || 0}`),
      mystack.makeEl('span', `status ${(sum.blocked || 0) > 0 ? 'status--danger' : 'status--installed'}`, `Bị chặn: ${sum.blocked || 0}`)
    );

    const diffPanel = document.querySelector('#deploy-diff-panel');
    diffPanel.hidden = true;
    document.querySelector('#deploy-diff-close').onclick = () => { diffPanel.hidden = true; };

    const decisionSelects = new Map();
    const conflictItems = (report.items || []).filter(i => i.requiresDecision);
    const conflictPanel = document.querySelector('#deploy-conflict-panel');
    const conflictList = document.querySelector('#deploy-conflict-list');
    document.querySelector('#deploy-conflict-count').textContent = String(conflictItems.length);
    conflictPanel.hidden = conflictItems.length === 0;
    conflictList.replaceChildren(...conflictItems.map(item => {
      const badgeSpec = CONFLICT_LABELS[item.status] || { text: item.status, cls: 'status--warning' };
      const row = mystack.makeEl('div', `conflict-row ${item.status === 'remote_deleted' ? 'conflict-row--danger' : 'conflict-row--warn'}`);
      const info = mystack.makeEl('div', 'conflict-row__info');
      const pathEl = mystack.makeEl('strong', 'conflict-row__path', item.relPath);
      const reasonEl = mystack.makeEl('span', 'conflict-row__reason', item.reason);
      const metaLine = mystack.makeEl('span', 'conflict-row__reason', `Local: ${mystack.formatBytes(item.localSize)} · Host: ${item.remoteExists ? mystack.formatBytes(item.remoteSize) : 'Không tồn tại'}${item.transformed ? ' · Nội dung biến đổi khi gửi' : ''}`);
      info.append(mystack.makeEl('span', `status ${badgeSpec.cls}`, badgeSpec.text), pathEl, reasonEl, metaLine);

      const controls = mystack.makeEl('div', 'conflict-row__controls');
      if (item.isEnv) {
        controls.append(mystack.makeEl('span', 'tag-badge', 'Ẩn nội dung .env'));
      } else if (item.canDiff) {
        controls.append(mystack.button('Xem khác biệt', async () => {
          const diff = await mystack.invokeData(() => window.api.deployConflictDiff(report.previewId, item.relPath));
          if (diff) renderConflictDiff(diff, item.relPath);
        }, false, 'quiet'));
      } else {
        controls.append(mystack.makeEl('span', 'tag-badge', 'Không xem diff'));
      }

      const sel = mystack.makeEl('select', 'field field--compact');
      sel.setAttribute('aria-label', `Chọn xử lý cho ${item.relPath}`);
      sel.append(
        Object.assign(mystack.makeEl('option', 'field__option', 'Giữ nguyên host (Bỏ qua)'), { value: 'skip' }),
        Object.assign(mystack.makeEl('option', 'field__option', 'Xác nhận ghi đè lên host'), { value: 'overwrite' })
      );
      sel.value = 'skip';
      decisionSelects.set(item.relPath, sel);
      controls.append(sel);
      row.append(info, controls);
      return row;
    }));

    const blockedItems = (report.items || []).filter(i => i.status === 'unreadable' || i.status === 'unknown');
    const blockedPanel = document.querySelector('#deploy-conflict-blocked-panel');
    const blockedList = document.querySelector('#deploy-conflict-blocked-list');
    document.querySelector('#deploy-conflict-blocked-count').textContent = String(blockedItems.length);
    blockedPanel.hidden = blockedItems.length === 0;
    blockedList.replaceChildren(...blockedItems.map(item => {
      const badgeSpec = CONFLICT_LABELS[item.status] || { text: 'Bị chặn', cls: 'status--danger' };
      const row = mystack.makeEl('div', 'conflict-row conflict-row--danger');
      const info = mystack.makeEl('div', 'conflict-row__info');
      info.append(
        mystack.makeEl('span', `status ${badgeSpec.cls}`, badgeSpec.text),
        mystack.makeEl('strong', 'conflict-row__path', item.relPath),
        mystack.makeEl('span', 'conflict-row__reason', item.reason)
      );
      row.append(info);
      return row;
    }));

    const sendCheckboxes = new Map();
    const safeUpdates = (report.items || []).filter(i => i.status === 'safe_update');
    const newFiles = (report.items || []).filter(i => i.status === 'new_file');

    const buildSelectableCard = (title, list, emptyText) => {
      const card = mystack.makeEl('div', 'panel');
      const head = mystack.makeEl('header', 'panel__header');
      head.append(mystack.makeEl('h3', 'panel__title', `${title} (${list.length})`));
      const body = mystack.makeEl('div', 'panel-body');
      if (!list.length) {
        body.append(mystack.makeEl('span', 'conflict-row__reason', emptyText));
      } else {
        const wrap = mystack.makeEl('div', 'conflict-select-list');
        for (const item of list.slice(0, 120)) {
          const lbl = mystack.makeEl('label', 'conflict-select-item');
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.className = 'check-item__input';
          cb.checked = true;
          sendCheckboxes.set(item.relPath, cb);
          const txt = mystack.makeEl('span', 'conflict-select-item__label', `${item.relPath} (${mystack.formatBytes(item.localSize)})`);
          lbl.append(cb, txt);
          wrap.append(lbl);
        }
        if (list.length > 120) {
          wrap.append(mystack.makeEl('span', 'conflict-row__reason', `… và ${list.length - 120} file khác sẽ được gửi mặc định.`));
        }
        body.append(wrap);
      }
      card.append(head, body);
      return card;
    };

    document.querySelector('#deploy-confirm-db-note').textContent = opts.backupBeforeOverwrite
      ? 'Hệ thống sẽ tận dụng bản remote đã tải khi kiểm tra xung đột để sao lưu trước khi ghi đè (không tải hai lần). Rollback chỉ áp dụng cho file, KHÔNG hoàn tác DB.'
      : 'Đang tắt sao lưu bản gốc trước khi ghi đè — phiên này sẽ không tạo bản Rollback trong MyStack.';

    document.querySelector('#deploy-confirm-lists').replaceChildren(
      buildSelectableCard('File mới', newFiles, 'Không có file mới.'),
      buildSelectableCard('Cập nhật an toàn', safeUpdates, 'Không có file cập nhật an toàn.')
    );

    const submitBtn = document.querySelector('#deploy-confirm-submit');
    submitBtn.textContent = previewOnly ? 'Triển khai theo lựa chọn' : 'Xác nhận Deploy';
    const close = () => dialog.close();
    document.querySelector('#deploy-confirm-close').onclick = close;
    document.querySelector('#deploy-confirm-cancel').onclick = close;
    document.querySelector('#deploy-confirm-form').onsubmit = async event => {
      event.preventDefault();
      const overwriteFiles = [];
      const skipFiles = [];
      for (const [rel, sel] of decisionSelects.entries()) {
        if (sel.value === 'overwrite') overwriteFiles.push(rel);
        else skipFiles.push(rel);
      }
      for (const [rel, cb] of sendCheckboxes.entries()) {
        if (!cb.checked) skipFiles.push(rel);
      }
      close();
      await runConfirmedDeploy(projectDir, ftp, db, opts, {
        previewId: report.previewId,
        previewSnapshot: report.previewSnapshot,
        overwriteFiles,
        skipFiles
      });
    };
    dialog.showModal();
  }

  async function runConfirmedDeploy(projectDir, ftp, db, opts, conflictDecisions = null) {
    const abortBtn = document.querySelector('#deploy-abort-btn');
    const prog = document.querySelector('#deploy-progress');
    const rollbackBtn = document.querySelector('#deploy-rollback-result-btn');
    abortBtn.hidden = false;
    prog.hidden = false;
    rollbackBtn.hidden = true;
    try {
      const res = await mystack.invokeData(() => window.api.deployRun({
        projectDir,
        profileId: document.querySelector('#deploy-profile-select').value,
        ftpConfig: ftp,
        dbConfig: db,
        options: opts,
        conflictDecisions,
        verifyUrlAfterDeploy: Boolean(ftp.demoUrl)
      }));
      if (res) {
        lastDeployId = res.deployId || '';
        document.querySelector('#deploy-result-panel').hidden = false;
        const badge = document.querySelector('#deploy-result-badge');
        if (res.rollbackRecommended) {
          badge.textContent = 'URL kiểm tra lỗi';
          badge.className = 'status status--warning';
        } else {
          badge.textContent = 'Thành công';
          badge.className = 'status status--running';
        }
        renderSteps(res.steps || []);
        const cs = res.conflictSummary;
        const lines = [
          `Phiên: ${res.deployId || '—'}`,
          `File đã upload: ${res.uploadedCount || 0}`,
          `Đã sao lưu trước ghi đè: ${res.overwrittenCount || 0} file · File mới: ${res.newCount || 0}`,
          `Thời gian: ${((res.durationMs || 0) / 1000).toFixed(1)}s`
        ];
        if (cs?.enabled) {
          lines.push(`Đối chiếu xung đột: giống host ${cs.skippedUnchanged?.length || 0} · bỏ qua ${cs.skippedByUser?.length || 0} · giữ host do xung đột ${cs.skippedConflicts?.length || 0} · bị chặn ${(cs.blockedFiles?.length || 0) + (cs.recheckBlockedFiles?.length || 0)}`);
          if (cs.recheckBlockedFiles?.length) {
            lines.push(`Đã chặn vì thay đổi sau khi xem trước: ${cs.recheckBlockedFiles.map(f => f.relPath).join(', ')}`);
          }
        }
        if (res.urlCheck) {
          lines.push(`Kiểm tra URL: ${res.urlCheck.ok ? 'OK' : 'LỖI'} (HTTP ${res.urlCheck.status || 0} · ${res.urlCheck.latencyMs || 0}ms)`);
        }
        if (res.rollbackRecommended) {
          lines.push('Khuyến nghị: Bấm "Xem trước khôi phục" để xem phương án hoàn tác các file đã thay đổi.');
        }
        document.querySelector('#deploy-result-log').textContent = lines.join('\n');
        rollbackBtn.hidden = !res.backupReady;
        rollbackBtn.onclick = () => openRollbackModal(res.deployId);
        const demoUrl = ftp.demoUrl;
        const openBtn = document.querySelector('#deploy-open-demo');
        openBtn.hidden = !demoUrl;
        openBtn.onclick = () => mystack.request(() => window.api.openUrl(demoUrl));
        mystack.toast(res.rollbackRecommended ? 'Deploy xong nhưng URL kiểm tra lỗi!' : 'Deploy hoàn tất!', res.rollbackRecommended ? 'warning' : 'success');
        refreshHistory();
      } else {
        refreshHistory();
      }
    } finally {
      abortBtn.hidden = true;
      prog.hidden = true;
    }
  }

  function init() {
    document.querySelector('#deploy-go-settings')?.addEventListener('click', () => {
      mystack.showView('settings');
      mystack.modules.settings?.openTab('license');
    });
    document.querySelectorAll('[data-dp-tab]').forEach(btn => {
      btn.addEventListener('click', () => switchDeployTab(btn.dataset.dpTab));
    });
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
        remoteDbPass: db.pass,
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
      const box = document.querySelector('#deploy-manifest-box');
      if (!res || !box) return;
      box.hidden = false;
      document.querySelector('#deploy-manifest-log').textContent = [
        res.hasManifest ? 'Nguồn: Manifest lần deploy trước (chưa kiểm tra trực tiếp trên host)' : 'Chưa có manifest trước đó — tất cả file được tính là mới theo local.',
        `• Mới: ${res.summary.added} · Thay đổi (ghi đè): ${res.summary.overwrite} · Không đổi: ${res.summary.unchanged}`,
        '',
        ...res.overwrite.slice(0, 20).map(f => `[ĐỔI] ${f.relPath}`),
        ...res.added.slice(0, 20).map(f => `[MỚI] ${f.relPath}`)
      ].join('\n');
    });
    document.querySelector('#deploy-compare-live-btn')?.addEventListener('click', async () => {
      const projectDir = document.querySelector('#deploy-project-path').value;
      if (!projectDir) { setNotice('Vui lòng chọn dự án.', true); return; }
      setNotice('Đang kiểm tra trực tiếp trên hosting…');
      const res = await mystack.invokeData(() => window.api.deployCompareLive({
        projectDir,
        profileId: document.querySelector('#deploy-profile-select').value,
        ftpConfig: readFtp(),
        options: readOptions(),
        quickMode
      }));
      setNotice('');
      if (res) renderLiveInspection(res);
    });
    document.querySelector('#deploy-preview-btn')?.addEventListener('click', async () => {
      const projectDir = document.querySelector('#deploy-project-path').value;
      const ftp = readFtp();
      const db = readDb();
      const opts = readOptions();
      if (projectDir && ftp.host && ftp.user) {
        await openDeployConfirmModal(projectDir, ftp, db, opts, { previewOnly: true });
        return;
      }
      const res = await mystack.invokeData(() => window.api.deployPreview({
        projectDir,
        profileId: document.querySelector('#deploy-profile-select').value,
        options: opts
      }));
      const box = document.querySelector('#deploy-preview-box');
      if (!res || !box) return;
      box.hidden = false;
      box.textContent = `Xem trước cục bộ (chưa kết nối host): ${res.uploadFiles || res.files?.length || 0} file (${mystack.formatBytes(res.uploadBytes || 0)}).\n`
        + (res.files || []).slice(0, 40).map(f => f.path || f.relPath || f).join('\n');
    });
    document.querySelector('#deploy-test-btn')?.addEventListener('click', async () => {
      setNotice('Đang kiểm tra kết nối…');
      const res = await mystack.invokeData(() => window.api.deployTest(readFtp()));
      if (res) setNotice(`Kết nối thành công! Thư mục: ${res.pwd || '/'}`, false);
    });
    document.querySelector('#deploy-scan-domains-btn')?.addEventListener('click', async () => {
      const domains = await mystack.invokeData(() => window.api.deployRemoteScanDomains(readFtp()));
      const chips = document.querySelector('#deploy-domain-chips');
      if (!chips || !domains) return;
      if (!domains.length) {
        chips.hidden = true;
        mystack.toast('Không tìm thấy domain nào trên host.', 'info');
        return;
      }
      chips.hidden = false;
      chips.replaceChildren(...domains.map(d => {
        const btn = mystack.makeEl('button', 'preset-chip', d.label);
        btn.type = 'button';
        btn.addEventListener('click', () => loadRemote(d.path));
        return btn;
      }));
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
      const ftp = readFtp();
      const db = readDb();
      const opts = readOptions();
      if (!projectDir) { setNotice('Vui lòng chọn dự án cần deploy.', true); return; }
      if (!ftp.host || !ftp.user) { setNotice('Vui lòng nhập Host và User trước khi deploy.', true); return; }
      await openDeployConfirmModal(projectDir, ftp, db, opts, { previewOnly: false });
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
    document.querySelector('#deploy-backups-clear')?.addEventListener('click', () => {
      mystack.modal.confirmAction({
        title: 'Dọn bản sao Deploy',
        description: 'Xóa toàn bộ các bản sao lưu file gốc trong data/deploy-backups/ để giải phóng dung lượng ổ đĩa?',
        confirmLabel: 'Dọn ngay',
        danger: true,
        onConfirm: async () => {
          const res = await mystack.invokeData(() => window.api.deployBackupsClear());
          if (res) {
            mystack.toast(`Đã dọn ${res.removedCount} phiên (giải phóng ${mystack.formatBytes(res.freedBytes)}).`, 'success');
            refreshHistory();
          }
        }
      });
    });
    document.querySelector('#deploy-rollback-result-btn')?.addEventListener('click', () => {
      if (lastDeployId) openRollbackModal(lastDeployId);
    });
    window.api.onDeployProgress?.(p => {
      const prog = document.querySelector('#deploy-progress');
      if (prog && !prog.hidden) {
        document.querySelector('#deploy-progress-label').textContent = p.message || p.stage || 'Đang xử lý…';
        document.querySelector('#deploy-progress-bar').value = Number(p.percent || 0);
      }
    });
    switchDeployTab('run');
  }

  mystack.modules.deploy = { init, initView, openForSite, refreshHistory, openRollbackModal, switchDeployTab };
})();
