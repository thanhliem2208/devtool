(() => {
  const mystack = window.MyStack;

  mystack.modal = {
    openConfigEditor({ key, title, content, onSave }) {
      const dialog = document.querySelector('#config-editor-dialog');
      if (!dialog) return;
      const titleEl = document.querySelector('#config-editor-title');
      const area = document.querySelector('#config-editor-text');
      const meta = document.querySelector('#config-editor-meta');
      const form = document.querySelector('#config-editor-form');
      titleEl.textContent = title || key;
      area.value = content || '';
      meta.textContent = 'Tự động tạo bản sao lưu .bak trước khi lưu.';
      const closeBtn = document.querySelector('#config-editor-cancel');
      const abortBtn = document.querySelector('#config-editor-abort');
      const cleanup = () => {
        form.onsubmit = null;
        closeBtn.onclick = null;
        abortBtn.onclick = null;
      };
      const close = () => { cleanup(); dialog.close(); };
      closeBtn.onclick = close;
      abortBtn.onclick = close;
      form.onsubmit = async event => {
        event.preventDefault();
        const ok = await onSave(area.value);
        if (ok !== false) close();
      };
      dialog.showModal();
    },

    confirmAction({ title, description, confirmLabel = 'Xác nhận', danger = false, onConfirm }) {
      const dialog = document.querySelector('#generic-confirm-dialog');
      if (!dialog) {
        if (window.confirm(`${title}\n\n${description}`)) onConfirm?.();
        return;
      }
      document.querySelector('#generic-confirm-title').textContent = title || 'Xác nhận';
      document.querySelector('#generic-confirm-desc').textContent = description || '';
      const submitBtn = document.querySelector('#generic-confirm-submit');
      submitBtn.textContent = confirmLabel;
      submitBtn.className = danger ? 'button button--danger' : 'button button--primary';
      const form = document.querySelector('#generic-confirm-form');
      const close = () => {
        form.onsubmit = null;
        dialog.close();
      };
      document.querySelector('#generic-confirm-cancel').onclick = close;
      document.querySelector('#generic-confirm-abort').onclick = close;
      form.onsubmit = async event => {
        event.preventDefault();
        close();
        await onConfirm?.();
      };
      dialog.showModal();
    },

    promptText({ title, label, placeholder = '', defaultValue = '', confirmLabel = 'Xác nhận', onSubmit }) {
      const dialog = document.querySelector('#generic-prompt-dialog');
      if (!dialog) {
        const val = window.prompt(title, defaultValue);
        if (val !== null) onSubmit?.(val);
        return;
      }
      document.querySelector('#generic-prompt-title').textContent = title || 'Nhập giá trị';
      document.querySelector('#generic-prompt-label').textContent = label || '';
      const input = document.querySelector('#generic-prompt-input');
      input.placeholder = placeholder;
      input.value = defaultValue;
      document.querySelector('#generic-prompt-submit').textContent = confirmLabel;
      const form = document.querySelector('#generic-prompt-form');
      const close = () => {
        form.onsubmit = null;
        dialog.close();
      };
      document.querySelector('#generic-prompt-cancel').onclick = close;
      document.querySelector('#generic-prompt-abort').onclick = close;
      form.onsubmit = async event => {
        event.preventDefault();
        const val = input.value.trim();
        if (!val) return;
        close();
        await onSubmit?.(val);
      };
      dialog.showModal();
      input.focus();
      input.select();
    },

    openDetailReport({ title, rows = [], logText = '' }) {
      const dialog = document.querySelector('#job-detail-dialog');
      if (!dialog) return;
      document.querySelector('#job-detail-title').textContent = title || 'Chi tiết';
      const summaryEl = document.querySelector('#job-detail-summary');
      summaryEl.replaceChildren(...rows.map(row => {
        const div = mystack.makeEl('div', 'check-row');
        div.append(
          mystack.makeEl('span', 'job-row__meta', row.label || ''),
          mystack.makeEl('strong', 'job-row__title', row.value ?? '—')
        );
        return div;
      }));
      summaryEl.hidden = rows.length === 0;
      const logEl = document.querySelector('#job-detail-log');
      logEl.textContent = logText || 'Không có dữ liệu chi tiết.';
      const close = () => dialog.close();
      document.querySelector('#job-detail-close').onclick = close;
      document.querySelector('#job-detail-ok').onclick = close;
      dialog.showModal();
    }
  };
})();
