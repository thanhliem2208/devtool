(() => {
  const mystack = window.MyStack;
  let scheduleDoc = null;

  function formatDateTime(iso) {
    if (!iso) return '—';
    const ts = Date.parse(iso);
    if (Number.isNaN(ts)) return iso;
    return new Date(ts).toLocaleString('vi-VN');
  }

  function populateSites() {
    const sites = mystack.state.current?.sites || [];
    for (const selId of ['#backup-site-select', '#backup-sched-project']) {
      const sel = document.querySelector(selId);
      if (!sel) continue;
      const prev = sel.value;
      sel.replaceChildren(...sites.map(s => Object.assign(mystack.makeEl('option', 'field__option', `${s.name}${s.dbName ? ' (' + s.dbName + ')' : ''}`), { value: s.name })));
      if (sites.some(s => s.name === prev)) sel.value = prev;
    }
  }

  function renderSchedule(doc) {
    scheduleDoc = doc || { items: [], needsProjectSelection: false };
    const items = Array.isArray(scheduleDoc.items) ? scheduleDoc.items : [];
    const countEl = document.querySelector('#backup-sched-count');
    if (countEl) countEl.textContent = String(items.length);

    const legacyNotice = document.querySelector('#backup-sched-legacy-notice');
    if (legacyNotice) {
      if (scheduleDoc.needsProjectSelection) {
        legacyNotice.hidden = false;
        legacyNotice.textContent = `Đã giữ cấu hình lịch từ bản 1.0 (chu kỳ ${scheduleDoc.legacy?.intervalHours || scheduleDoc.intervalHours || 24} giờ, giữ lại ${scheduleDoc.legacy?.retention || scheduleDoc.retention || 10} bản). Vui lòng chọn dự án bên dưới rồi bấm "Lưu lịch dự án" trước khi lịch bắt đầu chạy tự động.`;
        document.querySelector('#backup-sched-hours').value = scheduleDoc.legacy?.intervalHours || scheduleDoc.intervalHours || 24;
        document.querySelector('#backup-sched-retention').value = scheduleDoc.legacy?.retention || scheduleDoc.retention || 10;
      } else {
        legacyNotice.hidden = true;
      }
    }

    const tbody = document.querySelector('#backup-sched-list');
    if (!tbody) return;
    if (!items.length) {
      const tr = mystack.makeEl('tr', 'data-table__row');
      const td = mystack.makeEl('td', 'data-table__cell', 'Chưa có lịch sao lưu nào. Chọn dự án ở trên để tạo lịch tự động.');
      td.colSpan = 6;
      tr.append(td);
      tbody.replaceChildren(tr);
      return;
    }

    tbody.replaceChildren(...items.map(item => {
      const tr = mystack.makeEl('tr', 'data-table__row');
      const projCell = mystack.makeEl('th', 'data-table__cell');
      projCell.scope = 'row';
      projCell.append(
        mystack.makeEl('span', 'item-name__text', item.project),
        mystack.makeEl('span', `status ${item.enabled ? 'status--running' : 'status--stopped'}`, item.enabled ? 'Đang bật' : 'Tạm tắt')
      );

      const cfgCell = mystack.makeEl('td', 'data-table__cell', `${(item.type || 'full').toUpperCase()} · Mỗi ${item.intervalHours}h · Giữ ${item.retention} bản`);
      const lastOkCell = mystack.makeEl('td', 'data-table__cell', item.lastSuccessAt ? formatDateTime(item.lastSuccessAt) : 'Chưa chạy');
      const nextCell = mystack.makeEl('td', 'data-table__cell', item.enabled && item.nextRunAt ? formatDateTime(item.nextRunAt) : 'Đã tắt');
      const errCell = mystack.makeEl('td', 'data-table__cell');
      if (item.lastError) {
        errCell.append(mystack.makeEl('span', 'sched-error-text', item.lastError));
      } else {
        errCell.textContent = 'Không có';
      }

      const actCell = mystack.makeEl('td', 'data-table__cell data-table__cell--actions');
      actCell.append(
        mystack.button('Chạy ngay', async () => {
          const res = await mystack.invokeData(() => window.api.backupScheduleRunNow(item.project));
          if (res) {
            mystack.toast(res.deduplicated ? `Lịch backup của ${item.project} đang đợi trong hàng đợi.` : `Đã xếp lịch backup cho ${item.project}.`, 'success');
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

      tr.append(projCell, cfgCell, lastOkCell, nextCell, errCell, actCell);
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
    if (!tbody) return;
    const res = await mystack.invokeData(() => window.api.backupList());
    if (!res) return;
    document.querySelector('#backup-count').textContent = String(res.length);
    if (!res.length) {
      const tr = mystack.makeEl('tr', 'data-table__row');
      const td = mystack.makeEl('td', 'data-table__cell', 'Chưa có bản backup nào. Chọn dự án ở trên để tạo backup ZIP.');
      td.colSpan = 5;
      tr.append(td);
      tbody.replaceChildren(tr);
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
          { label: `Ghi đè về dự án cũ (${bk.project})`, action: () => {
            mystack.modal.confirmAction({
              title: `Phục hồi ${bk.project}`,
              description: 'Sẽ tự động backup DB hiện tại trước khi ghi đè. Tiếp tục?',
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
          if (v?.ok) mystack.toast(`Backup hợp lệ (${v.entries} tệp).`, 'success');
          else mystack.toast(v?.reason || 'Bản backup không hợp lệ.', 'error');
        }, false, 'quiet'),
        mystack.button('Thử phục hồi', async () => {
          const box = document.querySelector('#backup-progress');
          box.hidden = false;
          let report = null;
          try {
            report = await mystack.invokeData(() => window.api.backupTestRestore(bk.id, false));
          } finally {
            box.hidden = true;
          }
          if (!report) return;
          const lines = [];
          lines.push(`Dự án: ${report.project}`);
          lines.push(`SHA-256: ${report.sha256Ok ? 'Hợp lệ' : 'KHÔNG HỢP LỆ'}`);
          lines.push(`Số file trong source/: ${report.fileCount}`);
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
            title: `Kết quả thử phục hồi: ${bk.project}`,
            rows: [
              { label: 'Kết luận', value: report.ok ? 'ĐẠT' : 'LỖI' },
              { label: 'SHA-256', value: report.sha256Ok ? 'Hợp lệ' : 'Sai checksum' },
              { label: 'File mẫu', value: `${report.fileCount} file` },
              { label: 'Database tạm', value: report.dbChecked ? `${report.tableCount} bảng` : 'Không kiểm tra' },
              { label: 'Dọn dữ liệu tạm', value: report.cleanedUp ? 'Đã dọn sạch' : 'Cần kiểm tra' }
            ],
            logText: lines.join('\n')
          });
        }, false, 'quiet'),
        restoreBtn,
        mystack.button('Xóa', () => {
          mystack.modal.confirmAction({
            title: 'Xóa bản backup',
            description: `Xóa vĩnh viễn file ${bk.file}?`,
            confirmLabel: 'Xóa',
            danger: true,
            onConfirm: async () => {
              await mystack.request(() => window.api.backupDelete(bk.id), 'Đã xóa bản backup.');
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
    document.querySelector('#backup-create-btn')?.addEventListener('click', async () => {
      const name = document.querySelector('#backup-site-select').value;
      if (!name) return;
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
        mystack.toast('Vui lòng chọn dự án cần lập lịch.', 'warning');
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
        mystack.toast(`Đã lưu lịch backup cho ${project}.`, 'success');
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
  }

  mystack.modules.backup = { init, loadBackups, populateSites, renderSchedule };
})();
