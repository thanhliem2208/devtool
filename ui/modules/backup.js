(() => {
  const mystack = window.MyStack;
  let scheduleDoc = null;
  let activeTab = 'list';

  function formatDateTime(iso) {
    if (!iso) return '—';
    const ts = Date.parse(iso);
    if (Number.isNaN(ts)) return iso;
    return new Date(ts).toLocaleString('vi-VN');
  }

  function switchBackupTab(tab) {
    activeTab = tab === 'schedule' ? 'schedule' : 'list';
    document.querySelectorAll('[data-bk-tab]').forEach(btn => {
      const active = btn.dataset.bkTab === activeTab;
      btn.classList.toggle('sub-tab--active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    const listPane = document.querySelector('#bk-pane-list');
    const schedPane = document.querySelector('#bk-pane-schedule');
    if (listPane) listPane.hidden = activeTab !== 'list';
    if (schedPane) schedPane.hidden = activeTab !== 'schedule';
  }

  function populateSites() {
    const sites = mystack.state.current?.sites || [];
    const createBtn = document.querySelector('#backup-create-btn');
    const saveSchedBtn = document.querySelector('#backup-sched-save');
    for (const selId of ['#backup-site-select', '#backup-sched-project']) {
      const sel = document.querySelector(selId);
      if (!sel) continue;
      const prev = sel.value;
      if (!sites.length) {
        sel.replaceChildren(Object.assign(mystack.makeEl('option', 'field__option', '-- Chưa có dự án --'), { value: '' }));
        sel.disabled = true;
      } else {
        sel.disabled = false;
        sel.replaceChildren(
          ...sites.map(s => Object.assign(mystack.makeEl('option', 'field__option', `${s.name}${s.dbName ? ' (' + s.dbName + ')' : ''}`), { value: s.name }))
        );
        if (sites.some(s => s.name === prev)) sel.value = prev;
      }
    }
    if (createBtn) createBtn.disabled = !sites.length;
    if (saveSchedBtn) saveSchedBtn.disabled = !sites.length;
  }

  function renderSchedule(doc) {
    scheduleDoc = doc || { items: [], needsProjectSelection: false };
    const items = Array.isArray(scheduleDoc.items) ? scheduleDoc.items : [];
    const countEl = document.querySelector('#backup-sched-count');
    if (countEl) {
      countEl.textContent = String(items.length);
      countEl.hidden = !items.length;
    }

    const legacyNotice = document.querySelector('#backup-sched-legacy-notice');
    if (legacyNotice) {
      if (scheduleDoc.needsProjectSelection) {
        legacyNotice.hidden = false;
        legacyNotice.textContent = `Cần chọn lại dự án cho lịch cũ (${scheduleDoc.legacy?.intervalHours || 24}h · giữ ${scheduleDoc.legacy?.retention || 10} bản) rồi bấm Lưu lịch.`;
        document.querySelector('#backup-sched-hours').value = scheduleDoc.legacy?.intervalHours || 24;
        document.querySelector('#backup-sched-retention').value = scheduleDoc.legacy?.retention || 10;
        switchBackupTab('schedule');
      } else {
        legacyNotice.hidden = true;
      }
    }

    const empty = document.querySelector('#backup-sched-empty');
    const wrap = document.querySelector('#backup-sched-table-wrap');
    const tbody = document.querySelector('#backup-sched-list');
    if (!tbody) return;
    if (empty) empty.hidden = Boolean(items.length);
    if (wrap) wrap.hidden = !items.length;
    if (!items.length) {
      tbody.replaceChildren();
      return;
    }

    tbody.replaceChildren(...items.map(item => {
      const tr = mystack.makeEl('tr', 'data-table__row');
      const projCell = mystack.makeEl('th', 'data-table__cell');
      projCell.scope = 'row';
      const projWrap = mystack.makeEl('div', 'bk-proj-cell');
      projWrap.append(
        mystack.makeEl('span', 'item-name__text', item.project),
        mystack.makeEl('span', `status ${item.enabled ? 'status--running' : 'status--stopped'}`, item.enabled ? 'Bật' : 'Tắt')
      );
      if (item.lastError) {
        projWrap.append(mystack.makeEl('span', 'sched-error-text', item.lastError));
      }
      projCell.append(projWrap);

      const cfgCell = mystack.makeEl('td', 'data-table__cell', `${(item.type || 'full').toUpperCase()} · ${item.intervalHours}h · ${item.retention} bản`);
      const lastOkCell = mystack.makeEl('td', 'data-table__cell', item.lastSuccessAt ? formatDateTime(item.lastSuccessAt) : '—');
      const nextCell = mystack.makeEl('td', 'data-table__cell', item.enabled && item.nextRunAt ? formatDateTime(item.nextRunAt) : '—');

      const actCell = mystack.makeEl('td', 'data-table__cell data-table__cell--actions');
      actCell.append(
        mystack.button('Chạy', async () => {
          const res = await mystack.invokeData(() => window.api.backupScheduleRunNow(item.project));
          if (res) {
            mystack.toast(res.deduplicated ? `Lịch ${item.project} đang chờ trong hàng đợi.` : `Đã xếp lịch ${item.project}.`, 'success');
          }
        }, false, 'compact'),
        mystack.button(item.enabled ? 'Tắt' : 'Bật', async () => {
          const nextItems = items.map(it => (it.project === item.project ? { ...it, enabled: !it.enabled } : it));
          const saved = await mystack.invokeData(() => window.api.backupScheduleSet({ items: nextItems }));
          if (saved) renderSchedule(saved);
        }, false, 'quiet'),
        mystack.button('Xóa', async () => {
          const nextItems = items.filter(it => it.project !== item.project);
          const saved = await mystack.invokeData(() => window.api.backupScheduleSet({ items: nextItems }));
          if (saved) renderSchedule(saved);
        }, false, 'quiet')
      );

      tr.append(projCell, cfgCell, lastOkCell, nextCell, actCell);
      return tr;
    }));
  }

  async function loadSchedule() {
    const res = await window.api.backupScheduleGet().catch(() => null);
    if (!res?.ok || !res.data) return;
    renderSchedule(res.data);
  }

  async function loadBackups() {
    populateSites();
    loadSchedule();
    const tbody = document.querySelector('#backup-list');
    const empty = document.querySelector('#backup-empty');
    const wrap = document.querySelector('#backup-table-wrap');
    if (!tbody) return;
    const res = await mystack.invokeData(() => window.api.backupList());
    if (!res) return;
    document.querySelector('#backup-count').textContent = `${res.length} bản`;
    if (empty) empty.hidden = Boolean(res.length);
    if (wrap) wrap.hidden = !res.length;
    if (!res.length) {
      tbody.replaceChildren();
      return;
    }
    tbody.replaceChildren(...res.map(bk => {
      const tr = mystack.makeEl('tr', 'data-table__row');
      const projCell = mystack.makeEl('th', 'data-table__cell');
      projCell.scope = 'row';
      projCell.append(mystack.makeEl('span', 'item-name__text', bk.project));
      if (bk.junctions?.length) {
        projCell.append(mystack.makeEl('span', 'tag-badge', ` ${bk.junctions.length} junction`));
      }
      const typeCell = mystack.makeEl('td', 'data-table__cell');
      typeCell.append(mystack.makeEl('span', 'tag-badge tag-badge--accent', bk.type.toUpperCase()));
      const dateCell = mystack.makeEl('td', 'data-table__cell', mystack.timeAgo(bk.createdAt));
      const sizeCell = mystack.makeEl('td', 'data-table__cell', mystack.formatBytes(bk.sizeBytes));
      const actCell = mystack.makeEl('td', 'data-table__cell data-table__cell--actions');
      const restoreBtn = mystack.button('Phục hồi', () => {
        mystack.dropdown.openForButton(restoreBtn, [
          { label: `Ghi đè về ${bk.project}`, action: () => {
            mystack.modal.confirmAction({
              title: `Phục hồi ${bk.project}`,
              description: 'Sẽ tự backup DB hiện tại trước khi ghi đè. Tiếp tục?',
              confirmLabel: 'Phục hồi',
              danger: true,
              onConfirm: () => mystack.mutate(() => window.api.backupRestore({ id: bk.id, targetMode: 'original', backupBeforeOverwrite: true }), `Đã phục hồi ${bk.project}.`)
            });
          } },
          { label: 'Phục hồi thành dự án mới…', action: () => {
            mystack.modal.promptText({
              title: 'Phục hồi thành dự án mới',
              label: 'Tên dự án mới',
              defaultValue: `${bk.project}-restore`,
              confirmLabel: 'Phục hồi',
              onSubmit: name => mystack.mutate(() => window.api.backupRestore({ id: bk.id, targetMode: 'new', targetName: name }), `Đã phục hồi thành ${name}.`)
            });
          } }
        ]);
      }, false, 'quiet');

      actCell.append(
        mystack.button('Kiểm tra', async () => {
          const v = await mystack.invokeData(() => window.api.backupVerify(bk.id));
          if (v?.ok) mystack.toast(`Hợp lệ (${v.entries} tệp).`, 'success');
          else mystack.toast(v?.reason || 'Bản backup lỗi.', 'error');
        }, false, 'quiet'),
        mystack.button('Thử', async () => {
          const box = document.querySelector('#backup-progress');
          box.hidden = false;
          let report = null;
          try {
            report = await mystack.invokeData(() => window.api.backupTestRestore(bk.id, false));
          } finally {
            box.hidden = true;
          }
          if (!report) return;
          const lines = [
            `Dự án: ${report.project}`,
            `SHA-256: ${report.sha256Ok ? 'Hợp lệ' : 'KHÔNG HỢP LỆ'}`,
            `Số file trong source/: ${report.fileCount}`
          ];
          if (report.sampleFiles?.length) {
            lines.push('\nFile mẫu đối chiếu:');
            for (const f of report.sampleFiles) {
              lines.push(`- ${f.path} (${mystack.formatBytes(f.size)} · sha256:${f.sha256Prefix})`);
            }
          }
          if (report.dbChecked) {
            lines.push(`\nDatabase tạm: ${report.tableCount} bảng`);
            for (const t of (report.sampleTables || [])) {
              lines.push(`- ${t.table}: ${t.rowCount} dòng${t.sampleRow ? ' · mẫu: ' + JSON.stringify(t.sampleRow) : ''}`);
            }
          }
          if (report.warnings?.length) {
            lines.push('\nCảnh báo:');
            for (const w of report.warnings) lines.push(`- ${w}`);
          }
          if (report.errors?.length) {
            lines.push('\nLỗi:');
            for (const e of report.errors) lines.push(`- ${e}`);
          }
          mystack.modal.openDetailReport({
            title: `Thử phục hồi: ${bk.project}`,
            rows: [
              { label: 'Kết luận', value: report.ok ? 'ĐẠT' : 'LỖI' },
              { label: 'SHA-256', value: report.sha256Ok ? 'Hợp lệ' : 'Sai checksum' },
              { label: 'File mẫu', value: `${report.fileCount} file` },
              { label: 'Database tạm', value: report.dbChecked ? `${report.tableCount} bảng` : 'Bỏ qua' },
              { label: 'Dọn tạm', value: report.cleanedUp ? 'Sạch' : 'Cần kiểm tra' }
            ],
            logText: lines.join('\n')
          });
        }, false, 'quiet'),
        restoreBtn,
        mystack.button('Xóa', () => {
          mystack.modal.confirmAction({
            title: 'Xóa bản backup',
            description: `Xóa vĩnh viễn ${bk.file}?`,
            confirmLabel: 'Xóa',
            danger: true,
            onConfirm: async () => {
              await mystack.request(() => window.api.backupDelete(bk.id), 'Đã xóa backup.');
              loadBackups();
            }
          });
        }, false, 'quiet')
      );
      tr.append(projCell, typeCell, dateCell, sizeCell, actCell);
      return tr;
    }));
  }

  function init() {
    document.querySelector('#backup-refresh-btn')?.addEventListener('click', loadBackups);
    document.querySelector('#backup-open-folder')?.addEventListener('click', () => mystack.request(() => window.api.openPath('backups')));
    document.querySelectorAll('[data-bk-tab]').forEach(btn => {
      btn.addEventListener('click', () => switchBackupTab(btn.dataset.bkTab));
    });
    document.querySelector('#backup-create-btn')?.addEventListener('click', async () => {
      const name = document.querySelector('#backup-site-select').value;
      if (!name) {
        mystack.toast('Chưa có dự án để sao lưu.', 'warning');
        return;
      }
      const type = document.querySelector('#backup-type-select').value;
      const note = document.querySelector('#backup-note-input').value.trim();
      const box = document.querySelector('#backup-progress');
      box.hidden = false;
      try {
        const res = await mystack.invokeData(() => window.api.backupCreate({ name, type, note }));
        if (res) {
          mystack.toast(`Đã tạo backup ${res.file}.`, 'success');
          document.querySelector('#backup-note-input').value = '';
          loadBackups();
        }
      } finally {
        box.hidden = true;
      }
    });
    document.querySelector('#backup-sched-save')?.addEventListener('click', async () => {
      const project = document.querySelector('#backup-sched-project').value;
      if (!project) {
        mystack.toast('Chưa có dự án để lập lịch.', 'warning');
        return;
      }
      const existing = (scheduleDoc?.items || []).find(it => it.project === project);
      const saved = await mystack.invokeData(() => window.api.backupScheduleSet({
        project,
        enabled: document.querySelector('#backup-sched-enabled').checked,
        type: document.querySelector('#backup-sched-type').value,
        intervalHours: Number(document.querySelector('#backup-sched-hours').value) || 24,
        retention: Number(document.querySelector('#backup-sched-retention').value) || 10,
        lastRunAt: existing?.lastRunAt || '',
        lastSuccessAt: existing?.lastSuccessAt || '',
        lastBackupId: existing?.lastBackupId || ''
      }));
      if (saved) {
        renderSchedule(saved);
        mystack.toast(`Đã lưu lịch ${project}.`, 'success');
      }
    });
    window.api.onBackupProgress?.(p => {
      const box = document.querySelector('#backup-progress');
      if (box && !box.hidden) {
        document.querySelector('#backup-progress-label').textContent = p.label || 'Đang backup…';
        document.querySelector('#backup-progress-bar').value = Number(p.percent || 0);
      }
    });
    window.api.onBackupScheduleUpdate?.(doc => renderSchedule(doc));
    switchBackupTab('list');
  }

  mystack.modules.backup = { init, loadBackups, populateSites, renderSchedule, switchBackupTab };
})();
