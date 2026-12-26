(() => {
  const mystack = window.MyStack;

  function populateSites() {
    const sel = document.querySelector('#backup-site-select');
    if (!sel) return;
    const prev = sel.value;
    const sites = mystack.state.current?.sites || [];
    sel.replaceChildren(...sites.map(s => Object.assign(mystack.makeEl('option', 'field__option', `${s.name}${s.dbName ? ' (' + s.dbName + ')' : ''}`), { value: s.name })));
    if (sites.some(s => s.name === prev)) sel.value = prev;
  }

  async function loadSchedule() {
    const res = await window.api.backupScheduleGet().catch(() => null);
    if (!res?.ok || !res.data) return;
    document.querySelector('#backup-sched-enabled').checked = Boolean(res.data.enabled);
    document.querySelector('#backup-sched-hours').value = res.data.intervalHours || 24;
    document.querySelector('#backup-sched-retention').value = res.data.retention || 10;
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
      actCell.append(
        mystack.button('Kiểm tra', async () => {
          const v = await mystack.invokeData(() => window.api.backupVerify(bk.id));
          if (v?.ok) mystack.toast(`Backup hợp lệ (${v.entries} tệp).`, 'success');
          else mystack.toast(v?.reason || 'Bản backup không hợp lệ.', 'error');
        }, false, 'quiet'),
        mystack.button('Phục hồi', () => {
          mystack.dropdown.openForButton(actCell.children[1], [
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
        }, false, 'quiet'),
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
      const res = await mystack.invokeData(() => window.api.backupCreate({ name, type, note }));
      box.hidden = true;
      if (res) {
        mystack.toast(`Đã tạo backup ${res.file}.`, 'success');
        document.querySelector('#backup-note-input').value = '';
        loadBackups();
      }
    });
    document.querySelector('#backup-sched-save')?.addEventListener('click', async () => {
      await mystack.request(() => window.api.backupScheduleSet({
        enabled: document.querySelector('#backup-sched-enabled').checked,
        intervalHours: Number(document.querySelector('#backup-sched-hours').value) || 24,
        retention: Number(document.querySelector('#backup-sched-retention').value) || 10
      }), 'Đã lưu cấu hình lịch backup.');
    });
    window.api.onBackupProgress?.(p => {
      const box = document.querySelector('#backup-progress');
      if (box && !box.hidden) {
        document.querySelector('#backup-progress-label').textContent = p.label || 'Đang backup…';
        document.querySelector('#backup-progress-bar').value = Number(p.percent || 0);
      }
    });
  }

  mystack.modules.backup = { init, loadBackups, populateSites };
})();
