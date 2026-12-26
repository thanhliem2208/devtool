(() => {
  const mystack = window.MyStack;
  let healthSignature = '';

  function switchSubTab(tab) {
    const target = ['general', 'runtime', 'license', 'health'].includes(tab) ? tab : 'general';
    document.querySelectorAll('[data-set-tab]').forEach(btn => {
      const active = btn.dataset.setTab === target;
      btn.classList.toggle('sub-tab--active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    ['general', 'runtime', 'license', 'health'].forEach(key => {
      const pane = document.querySelector(`#set-pane-${key}`);
      if (pane) pane.hidden = key !== target;
    });
  }

  function syncConditionalFields() {
    const customWrap = document.querySelector('#custom-editor-wrap');
    if (customWrap) customWrap.hidden = document.querySelector('#default-editor')?.value !== 'custom';
    const mysqlWrap = document.querySelector('#mysql-version-wrap');
    if (mysqlWrap) mysqlWrap.hidden = document.querySelector('#database-server')?.value !== 'mysql';
  }

  function renderHealth(health) {
    if (!health) return;
    const sig = JSON.stringify(health);
    if (sig === healthSignature) return;
    healthSignature = sig;
    const failures = (health.results || []).filter(r => !r.ok);
    const okCount = health.results.length - failures.length;
    const pct = health.results.length ? Math.round((okCount / health.results.length) * 100) : 0;
    const warning = document.querySelector('#health-warning');
    if (warning) {
      warning.textContent = failures.length ? `${failures.length} cảnh báo sức khỏe — bấm để xem.` : '';
      warning.hidden = !failures.length;
    }
    const pill = document.querySelector('#set-health-pill');
    if (pill) {
      pill.textContent = String(failures.length);
      pill.hidden = !failures.length;
    }
    const meta = document.querySelector('#health-meta');
    if (meta) {
      meta.className = `status ${failures.length ? 'status--installed' : 'status--running'}`;
      meta.textContent = `${okCount} / ${health.results.length} ổn định`;
    }
    const fill = document.querySelector('#health-fill');
    if (fill) fill.style.inlineSize = `${pct}%`;
    const list = document.querySelector('#health-list');
    if (!list) return;
    list.replaceChildren(...health.results.map(item => {
      const row = mystack.makeEl('li', 'health-item' + (item.ok ? '' : ' health-item--warn'));
      const dot = mystack.makeEl('span', `health-item__dot ${item.ok ? 'health-item__dot--ok' : 'health-item__dot--warn'}`);
      dot.setAttribute('aria-hidden', 'true');
      const body = mystack.makeEl('div', 'health-item__body');
      body.append(
        mystack.makeEl('strong', 'health-item__title', item.title),
        mystack.makeEl('span', 'health-item__detail', item.detail)
      );
      row.append(dot, body);
      if (!item.ok) {
        row.append(mystack.button('Hỏi AI', () => mystack.askAi(`Khắc phục cảnh báo: ${item.title} - ${item.detail}`), false, 'quiet'));
      }
      return row;
    }));
  }

  async function fillSettings() {
    const data = mystack.state.current;
    if (!data) return;
    const s = data.settings;
    document.querySelector('#apache-port').value = s.apachePort;
    document.querySelector('#apache-ssl-port').value = s.apacheSslPort;
    document.querySelector('#mysql-port').value = s.mysqlPort;
    document.querySelector('#database-server').value = s.databaseServer;
    document.querySelector('#site-tld').value = s.tld;
    document.querySelector('#ui-theme').value = s.theme || 'dark';
    document.querySelector('#default-editor').value = s.defaultEditor || 'vscode';
    document.querySelector('#custom-editor-path').value = s.customEditorPath || '';
    document.querySelector('#backup-retention').value = s.backupRetention || 10;
    document.querySelector('#https-all-sites').checked = Boolean(s.httpsAllSites);
    document.querySelector('#compact-mode').checked = Boolean(s.compactMode);
    document.querySelector('#auto-restart-services').checked = Boolean(s.autoRestartServices);
    document.querySelector('#launch-at-login').checked = Boolean(s.launchAtLogin);
    document.querySelector('#close-to-tray').checked = Boolean(s.closeToTray);
    document.querySelector('#start-minimized').checked = Boolean(s.startMinimized);
    document.querySelector('#vip-key').value = s.vipKey || '';

    const mysqlSelect = document.querySelector('#mysql-version');
    const mysqlVersions = data.mysqlVersions || ['mysql84'];
    mysqlSelect.replaceChildren(...mysqlVersions.map(v => {
      const opt = mystack.makeEl('option', 'field__option', v);
      opt.value = v;
      return opt;
    }));
    mysqlSelect.value = mysqlVersions.includes(s.mysqlVersion) ? s.mysqlVersion : mysqlVersions[0];

    const phpSelect = document.querySelector('#php-runtime');
    const phps = (data.services || []).filter(item => item.kind === 'php');
    phpSelect.replaceChildren(...phps.map(rt => {
      const opt = mystack.makeEl('option', 'field__option', rt.name + (rt.installed ? '' : ' (chưa cài)'));
      opt.value = rt.id;
      return opt;
    }));
    phpSelect.value = s.phpRuntime;

    const nodeSelect = document.querySelector('#node-version');
    const nodeRes = await window.api.nodeVersions().catch(() => null);
    const nodeVers = nodeRes?.ok ? nodeRes.data : ['node22'];
    nodeSelect.replaceChildren(...nodeVers.map(v => {
      const opt = mystack.makeEl('option', 'field__option', v);
      opt.value = v;
      return opt;
    }));
    nodeSelect.value = nodeVers.includes(s.nodeVersion) ? s.nodeVersion : nodeVers[0];

    const autostartList = document.querySelector('#autostart-list');
    const runnables = (data.services || []).filter(item => item.type === 'service');
    autostartList.replaceChildren(...runnables.map(svc => {
      const label = mystack.makeEl('label', 'check-item');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.className = 'check-item__input';
      input.value = svc.id;
      input.checked = (s.autostart || []).includes(svc.id);
      label.append(input, mystack.makeEl('span', 'check-item__label', svc.name));
      return label;
    }));
    syncConditionalFields();
  }

  function init() {
    document.querySelectorAll('[data-set-tab]').forEach(btn => {
      btn.addEventListener('click', () => switchSubTab(btn.dataset.setTab));
    });
    document.querySelector('#health-warning')?.addEventListener('click', () => switchSubTab('health'));
    document.querySelector('#default-editor')?.addEventListener('change', syncConditionalFields);
    document.querySelector('#database-server')?.addEventListener('change', syncConditionalFields);
    document.querySelector('#vip-key-toggle')?.addEventListener('click', () => {
      const input = document.querySelector('#vip-key');
      const btn = document.querySelector('#vip-key-toggle');
      if (!input || !btn) return;
      const reveal = input.type === 'password';
      input.type = reveal ? 'text' : 'password';
      btn.textContent = reveal ? 'Ẩn' : 'Hiện';
    });

    document.querySelector('#settings-form')?.addEventListener('submit', async event => {
      event.preventDefault();
      const apachePort = Number(document.querySelector('#apache-port').value);
      const apacheSslPort = Number(document.querySelector('#apache-ssl-port').value);
      const mysqlPort = Number(document.querySelector('#mysql-port').value);
      const tld = document.querySelector('#site-tld').value.trim().toLowerCase();
      const validPort = p => Number.isInteger(p) && p >= 1 && p <= 65535;
      if (!validPort(apachePort) || !validPort(apacheSslPort) || !validPort(mysqlPort)) {
        switchSubTab('runtime');
        mystack.toast('Cổng phải là số nguyên từ 1 đến 65535.', 'warning');
        return;
      }
      if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(tld) || tld.length > 63) {
        switchSubTab('runtime');
        mystack.toast('Đuôi domain không hợp lệ (chỉ a-z, 0-9, dấu gạch ngang).', 'warning');
        return;
      }
      const autostart = [...document.querySelectorAll('#autostart-list .check-item__input:checked')].map(el => el.value);
      const payload = {
        apachePort,
        apacheSslPort,
        mysqlPort,
        databaseServer: document.querySelector('#database-server').value,
        mysqlVersion: document.querySelector('#mysql-version').value,
        tld,
        phpRuntime: document.querySelector('#php-runtime').value,
        nodeVersion: document.querySelector('#node-version').value,
        theme: document.querySelector('#ui-theme').value,
        defaultEditor: document.querySelector('#default-editor').value,
        customEditorPath: document.querySelector('#custom-editor-path').value.trim(),
        backupRetention: Number(document.querySelector('#backup-retention').value) || 10,
        httpsAllSites: document.querySelector('#https-all-sites').checked,
        compactMode: document.querySelector('#compact-mode').checked,
        autoRestartServices: document.querySelector('#auto-restart-services').checked,
        launchAtLogin: document.querySelector('#launch-at-login').checked,
        closeToTray: document.querySelector('#close-to-tray').checked,
        startMinimized: document.querySelector('#start-minimized').checked,
        vipKey: document.querySelector('#vip-key').value.trim(),
        autostart
      };
      const saved = await mystack.mutate(() => window.api.setSettings(payload), 'Đã lưu cài đặt.');
      if (saved) {
        mystack.applyTheme(saved.theme);
        mystack.applyCompact(saved.compactMode);
      }
    });

    document.querySelector('#run-health')?.addEventListener('click', () => mystack.mutate(() => window.api.health(), 'Đã kiểm tra sức khỏe hệ thống.'));
    document.querySelector('#export-diagnostics')?.addEventListener('click', async () => {
      const res = await mystack.invokeData(() => window.api.exportDiagnostics());
      if (res?.filePath) mystack.toast(`Đã xuất báo cáo lỗi: ${res.filePath}`, 'success');
    });
    document.querySelector('#export-profile')?.addEventListener('click', async () => {
      const file = await mystack.invokeData(() => window.api.exportProfile());
      if (file) mystack.toast(`Đã xuất cấu hình: ${file}`, 'success');
    });
    document.querySelector('#import-profile')?.addEventListener('click', async () => {
      const preview = await mystack.invokeData(() => window.api.previewProfile());
      if (!preview) return;
      const body = document.querySelector('#profile-preview');
      body.replaceChildren(...Object.entries(preview.settings || {}).map(([k, v]) => {
        const tr = mystack.makeEl('tr', 'data-table__row');
        tr.append(mystack.makeEl('td', 'data-table__cell', k), mystack.makeEl('td', 'data-table__cell', String(v)));
        return tr;
      }));
      document.querySelector('#profile-dialog')?.showModal();
    });
    document.querySelector('#profile-cancel')?.addEventListener('click', () => document.querySelector('#profile-dialog')?.close());
    document.querySelector('#profile-form')?.addEventListener('submit', async event => {
      event.preventDefault();
      document.querySelector('#profile-dialog')?.close();
      await mystack.mutate(() => window.api.applyProfile([]), 'Đã nhập cấu hình.');
    });
    document.querySelector('#check-update-btn')?.addEventListener('click', async () => {
      const res = await mystack.invokeData(() => window.api.checkUpdate());
      if (!res) return;
      if (res.hasUpdate) mystack.toast(`Có bản mới v${res.latestVersion}!`, 'info', 5000);
      else mystack.toast(`Bạn đang dùng bản mới nhất (v${res.currentVersion}).`, 'success');
    });
    document.querySelectorAll('[data-reset-mod]').forEach(btn => {
      btn.addEventListener('click', () => {
        const mod = btn.dataset.resetMod;
        mystack.modal.confirmAction({
          title: 'Khôi phục mặc định',
          description: `Bạn có chắc muốn đặt lại module "${mod}" về mặc định?`,
          onConfirm: async () => {
            await mystack.mutate(() => window.api.resetModule(mod), `Đã đặt lại module ${mod}.`);
            fillSettings();
          }
        });
      });
    });
  }

  mystack.modules.settings = { init, fillSettings, renderHealth, openTab: switchSubTab };
})();
