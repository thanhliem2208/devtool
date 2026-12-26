(() => {
  const mystack = window.MyStack;
  let info = null;
  let presets = [];
  let step = 1;
  let customDbName = false;
  let envTemplate = '';
  let pickedZipPath = '';

  function normProj(v) {
    return String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_-]+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  }

  function currentParent() {
    const mode = document.querySelector('#scaffold-parent-mode').value;
    if (mode === 'root') return '';
    if (mode === 'new') return normProj(document.querySelector('#scaffold-parent-new').value);
    return document.querySelector('#scaffold-parent-select').value || '';
  }

  function updateStepUi() {
    document.querySelectorAll('[data-wiz-step]').forEach(btn => {
      const n = Number(btn.dataset.wizStep);
      btn.classList.toggle('wizard-step--active', n === step);
      btn.classList.toggle('wizard-step--done', n < step);
    });
    document.querySelectorAll('[data-wiz-pane]').forEach(pane => {
      pane.hidden = Number(pane.dataset.wizPane) !== step;
    });
    document.querySelector('#scaffold-prev-btn').hidden = step === 1;
    document.querySelector('#scaffold-next-btn').hidden = step === 4;
    document.querySelector('#scaffold-submit-btn').hidden = step !== 4;
    if (step === 4) renderSummary();
  }

  function computePreview() {
    const project = normProj(document.querySelector('#scaffold-project-name').value);
    const parent = currentParent();
    const relPath = project ? (parent ? `www/${parent}/${project}` : `www/${project}`) : 'www/';
    document.querySelector('#scaffold-path-preview').textContent = relPath;
    document.querySelector('#scaffold-parent-status').textContent = parent ? `Nhóm: ${parent}` : 'Thư mục gốc';

    if (!customDbName) {
      const db = (parent && project ? `${parent}_${project}` : project).replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 64);
      document.querySelector('#scaffold-db-name').value = db;
    }

    const accessMode = document.querySelector('#scaffold-access-mode').value;
    const useHttps = document.querySelector('#scaffold-https').checked;
    const tld = info?.tld || 'test';
    const siteName = project.replace(/_/g, '-');
    const sitePath = accessMode === 'path' ? (parent ? `/${parent}/${project}/` : `/${project}/`) : '/';
    const scheme = useHttps ? 'https' : 'http';
    const appUrl = accessMode === 'path'
      ? `http://localhost\${SITE_PATH}`
      : `${scheme}://${siteName || 'localhost'}.${tld}\${SITE_PATH}`;
    const previewUrl = accessMode === 'path'
      ? `http://localhost${sitePath}`
      : (siteName ? `${scheme}://${siteName}.${tld}/` : '—');
    const dbName = document.querySelector('#scaffold-db-name').value.trim();
    const dbHost = document.querySelector('#scaffold-db-host').value.trim() || '127.0.0.1';
    const dbPort = document.querySelector('#scaffold-db-port').value.trim() || '3306';
    const randKey = document.querySelector('#scaffold-random-key').value.trim();

    let lines = (envTemplate || 'ENVIRONMENT=dev\nRANDOMKEY=\nSITE_PATH=/\nAPP_URL=""\nDB_HOST=127.0.0.1\nDB_PORT=3306\nDB_DATABASE=""\n').replace(/\r\n/g, '\n').split('\n');
    const setKey = (k, val, quoted) => {
      const row = quoted ? `${k}="${val}"` : `${k}=${val}`;
      const idx = lines.findIndex(l => l.startsWith(`${k}=`));
      if (idx >= 0) lines[idx] = row; else lines.push(row);
    };
    setKey('RANDOMKEY', randKey, false);
    setKey('SITE_PATH', sitePath, false);
    setKey('APP_URL', appUrl, true);
    setKey('DB_HOST', dbHost, false);
    setKey('DB_PORT', dbPort, false);
    setKey('DB_DATABASE', dbName, true);

    document.querySelector('#scaffold-env-preview').textContent = lines.join('\n').trim();
    document.querySelector('#scaffold-domain-preview').textContent = previewUrl;
    document.querySelector('#scaffold-db-preview').textContent = document.querySelector('#scaffold-db-mode').value === 'none' ? '(Không tạo DB)' : (dbName || '—');
  }

  function renderSummary() {
    const list = document.querySelector('#scaffold-summary-list');
    const rows = [
      ['Thư mục dự án', document.querySelector('#scaffold-path-preview').textContent],
      ['Domain', document.querySelector('#scaffold-domain-preview').textContent],
      ['PHP Runtime', document.querySelector('#scaffold-php-runtime').value],
      ['Nguồn mã nguồn', document.querySelector('#scaffold-source-type').value],
      ['Database', document.querySelector('#scaffold-db-preview').textContent],
      ['Chế độ DB', document.querySelector('#scaffold-db-mode').value]
    ];
    list.replaceChildren(...rows.map(([k, v]) => {
      const row = mystack.makeEl('div', 'check-row');
      row.append(mystack.makeEl('strong', 'validator-item__title', k), mystack.makeEl('span', 'inline-code', v));
      return row;
    }));
  }

  function renderPresets() {
    const wrap = document.querySelector('#scaffold-presets');
    if (!wrap) return;
    wrap.replaceChildren(...presets.map(p => {
      const btn = mystack.makeEl('button', 'preset-chip', p.name);
      btn.type = 'button';
      btn.title = p.description || '';
      btn.addEventListener('click', () => applyPreset(p));
      return btn;
    }));
  }

  function applyPreset(preset) {
    if (!preset) return;
    const phpSel = document.querySelector('#scaffold-php-runtime');
    if ([...phpSel.options].some(o => o.value === preset.phpRuntime)) phpSel.value = preset.phpRuntime;
    document.querySelector('#scaffold-source-type').value = preset.sourceType || 'folder';
    document.querySelector('#scaffold-db-mode').value = preset.dbMode || 'empty';
    document.querySelector('#scaffold-access-mode').value = preset.accessMode || 'vhost';
    document.querySelector('#scaffold-speed-mode').value = preset.speedMode || 'turbo';
    if (preset.sqlFile && info?.sources?.sqlSamples) {
      const match = info.sources.sqlSamples.find(s => s.name === preset.sqlFile || s.path === preset.sqlFile);
      if (match) {
        document.querySelector('#scaffold-sql-select').value = match.path;
        document.querySelector('#scaffold-sql-path').value = match.path;
      }
    }
    syncSourceRows();
    syncDbRows();
    computePreview();
    mystack.toast(`Đã áp dụng preset "${preset.name}".`, 'info');
  }

  function syncParentRows() {
    const mode = document.querySelector('#scaffold-parent-mode').value;
    document.querySelector('#scaffold-parent-select').hidden = mode !== 'existing';
    document.querySelector('#scaffold-parent-new').hidden = mode !== 'new';
    computePreview();
  }

  function syncSourceRows() {
    const type = document.querySelector('#scaffold-source-type').value;
    document.querySelector('#scaffold-source-folder').hidden = type !== 'folder';
    document.querySelector('#scaffold-source-zip').hidden = type !== 'zip';
    document.querySelector('#scaffold-zip-pick-row').hidden = type !== 'zip';
    document.querySelector('#scaffold-git-row').hidden = type !== 'git';
    document.querySelector('#scaffold-speed-mode').hidden = type !== 'folder';
  }

  async function syncDbRows() {
    const mode = document.querySelector('#scaffold-db-mode').value;
    document.querySelector('#scaffold-sql-sample-row').hidden = mode !== 'sample';
    document.querySelector('#scaffold-sql-row').hidden = mode !== 'sample';
    document.querySelector('#scaffold-clone-db-row').hidden = mode !== 'clone';
    if (mode === 'clone') {
      const dbs = await window.api.databases().catch(() => null);
      const sel = document.querySelector('#scaffold-clone-db-select');
      const items = dbs?.ok ? dbs.data : [];
      sel.replaceChildren(...items.map(name => Object.assign(mystack.makeEl('option', 'field__option', name), { value: name })));
    }
    computePreview();
  }

  async function open() {
    const res = await mystack.invokeData(() => window.api.scaffoldInfo());
    if (!res) return;
    info = res;
    presets = (await window.api.presetsList().catch(() => null))?.data || [];
    step = 1;
    customDbName = false;
    pickedZipPath = '';

    const parentSel = document.querySelector('#scaffold-parent-select');
    const parents = res.parents || [];
    parentSel.replaceChildren(...(parents.length ? parents : [res.currentMonth]).map(p => Object.assign(mystack.makeEl('option', 'field__option', p), { value: p })));
    if (res.currentMonth && [...parentSel.options].some(o => o.value === res.currentMonth)) parentSel.value = res.currentMonth;

    const phpSel = document.querySelector('#scaffold-php-runtime');
    const phps = (mystack.state.current?.services || []).filter(s => s.kind === 'php');
    phpSel.replaceChildren(...phps.map(rt => Object.assign(mystack.makeEl('option', 'field__option', rt.name), { value: rt.id })));
    phpSel.value = mystack.state.current?.settings?.phpRuntime || 'php84';
    document.querySelector('#scaffold-https').checked = Boolean(res.httpsAllSites);

    const folderSel = document.querySelector('#scaffold-source-folder');
    folderSel.replaceChildren(...(res.sources?.folders || []).map(f => Object.assign(mystack.makeEl('option', 'field__option', f.label), { value: f.path })));

    const zipSel = document.querySelector('#scaffold-source-zip');
    zipSel.replaceChildren(...(res.sources?.zips || []).map(z => Object.assign(mystack.makeEl('option', 'field__option', z.name), { value: z.path })));

    const sqlSel = document.querySelector('#scaffold-sql-select');
    sqlSel.replaceChildren(...(res.sources?.sqlSamples || []).map(s => Object.assign(mystack.makeEl('option', 'field__option', s.label), { value: s.path })));
    if (res.sources?.defaultSql) {
      sqlSel.value = res.sources.defaultSql;
      document.querySelector('#scaffold-sql-path').value = res.sources.defaultSql;
    }

    document.querySelector('#scaffold-db-port').value = res.mysqlPort || 3306;
    document.querySelector('#scaffold-random-key').value = res.randomKey || '';
    document.querySelector('#scaffold-progress-box').hidden = true;

    const srcPath = folderSel.value;
    if (srcPath) {
      const tpl = await window.api.scaffoldEnvTemplate(srcPath).catch(() => null);
      envTemplate = tpl?.ok ? tpl.data : '';
    }

    renderPresets();
    syncParentRows();
    syncSourceRows();
    syncDbRows();
    updateStepUi();
    computePreview();
    document.querySelector('#scaffold-dialog')?.showModal();
  }

  function init() {
    document.querySelector('#scaffold-cancel')?.addEventListener('click', () => document.querySelector('#scaffold-dialog')?.close());
    document.querySelector('#scaffold-close-btn')?.addEventListener('click', () => document.querySelector('#scaffold-dialog')?.close());
    document.querySelector('#scaffold-prev-btn')?.addEventListener('click', () => { if (step > 1) { step -= 1; updateStepUi(); } });
    document.querySelector('#scaffold-next-btn')?.addEventListener('click', () => {
      if (step === 1 && !document.querySelector('#scaffold-project-name').value.trim()) {
        mystack.toast('Vui lòng nhập tên dự án.', 'warning');
        return;
      }
      if (step < 4) { step += 1; updateStepUi(); }
    });
    document.querySelectorAll('[data-wiz-step]').forEach(btn => {
      btn.addEventListener('click', () => {
        step = Number(btn.dataset.wizStep);
        updateStepUi();
      });
    });

    ['#scaffold-project-name', '#scaffold-parent-new', '#scaffold-parent-select', '#scaffold-access-mode', '#scaffold-https', '#scaffold-db-name', '#scaffold-db-host', '#scaffold-db-port', '#scaffold-random-key'].forEach(sel => {
      document.querySelector(sel)?.addEventListener('input', computePreview);
      document.querySelector(sel)?.addEventListener('change', computePreview);
    });
    document.querySelector('#scaffold-parent-mode')?.addEventListener('change', syncParentRows);
    document.querySelector('#scaffold-source-type')?.addEventListener('change', syncSourceRows);
    document.querySelector('#scaffold-db-mode')?.addEventListener('change', syncDbRows);
    document.querySelector('#scaffold-source-folder')?.addEventListener('change', async event => {
      const tpl = await window.api.scaffoldEnvTemplate(event.target.value).catch(() => null);
      envTemplate = tpl?.ok ? tpl.data : '';
      computePreview();
    });
    document.querySelector('#scaffold-sql-select')?.addEventListener('change', event => {
      document.querySelector('#scaffold-sql-path').value = event.target.value;
    });
    document.querySelector('#scaffold-open-sql-dir')?.addEventListener('click', () => mystack.request(() => window.api.openPath('sqlSamples')));
    document.querySelector('#scaffold-pick-sql')?.addEventListener('click', async () => {
      const sql = await mystack.invokeData(() => window.api.pickSql());
      if (sql) document.querySelector('#scaffold-sql-path').value = sql;
    });
    document.querySelector('#scaffold-pick-zip')?.addEventListener('click', async () => {
      const zip = await mystack.invokeData(() => window.api.pickZip());
      if (zip) {
        pickedZipPath = zip;
        document.querySelector('#scaffold-zip-picked-label').textContent = zip;
      }
    });
    document.querySelector('#scaffold-db-custom-toggle')?.addEventListener('click', () => {
      customDbName = !customDbName;
      document.querySelector('#scaffold-db-name').readOnly = !customDbName;
      document.querySelector('#scaffold-db-custom-toggle').textContent = customDbName ? 'Tự động tên DB' : 'Tùy chỉnh tên DB';
      computePreview();
    });
    document.querySelector('#scaffold-regen-key')?.addEventListener('click', () => {
      const arr = new Uint8Array(16);
      crypto.getRandomValues(arr);
      document.querySelector('#scaffold-random-key').value = [...arr].map(b => b.toString(16).padStart(2, '0')).join('');
      computePreview();
    });
    document.querySelector('#scaffold-copy-env')?.addEventListener('click', () => {
      navigator.clipboard?.writeText(document.querySelector('#scaffold-env-preview').textContent).then(() => mystack.toast('Đã copy .env.', 'success'));
    });
    document.querySelector('#scaffold-save-preset-btn')?.addEventListener('click', () => {
      mystack.modal.promptText({
        title: 'Lưu Preset mới',
        label: 'Tên preset',
        placeholder: 'Ví dụ: NASANI Corporate',
        confirmLabel: 'Lưu',
        onSubmit: async name => {
          const saved = await mystack.invokeData(() => window.api.presetsSave({
            name,
            phpRuntime: document.querySelector('#scaffold-php-runtime').value,
            sourceType: document.querySelector('#scaffold-source-type').value,
            sourcePath: document.querySelector('#scaffold-source-folder').value,
            dbMode: document.querySelector('#scaffold-db-mode').value,
            sqlFile: document.querySelector('#scaffold-sql-path').value,
            accessMode: document.querySelector('#scaffold-access-mode').value,
            speedMode: document.querySelector('#scaffold-speed-mode').value
          }));
          if (saved) {
            presets = (await window.api.presetsList().catch(() => null))?.data || presets;
            renderPresets();
            mystack.toast(`Đã lưu preset "${name}".`, 'success');
          }
        }
      });
    });

    document.querySelector('#scaffold-form')?.addEventListener('submit', async event => {
      event.preventDefault();
      const sourceType = document.querySelector('#scaffold-source-type').value;
      const projectName = document.querySelector('#scaffold-project-name').value.trim();
      const parent = currentParent();
      const dbName = document.querySelector('#scaffold-db-name').value.trim();
      const dbMode = document.querySelector('#scaffold-db-mode').value;
      const accessMode = document.querySelector('#scaffold-access-mode').value;
      const useHttps = document.querySelector('#scaffold-https').checked;
      const siteName = normProj(projectName).replace(/_/g, '-');
      const tld = info?.tld || 'test';
      const sitePath = accessMode === 'path' ? (parent ? `/${parent}/${normProj(projectName)}/` : `/${normProj(projectName)}/`) : '/';
      const appUrl = accessMode === 'path'
        ? `http://localhost\${SITE_PATH}`
        : `${useHttps ? 'https' : 'http'}://${siteName}.${tld}\${SITE_PATH}`;

      const payload = {
        parent,
        projectName,
        sourceType,
        sourcePath: sourceType === 'zip' ? (pickedZipPath || document.querySelector('#scaffold-source-zip').value) : document.querySelector('#scaffold-source-folder').value,
        gitUrl: sourceType === 'git' ? document.querySelector('#scaffold-git-url').value.trim() : '',
        speedMode: document.querySelector('#scaffold-speed-mode').value,
        phpRuntime: document.querySelector('#scaffold-php-runtime').value,
        https: useHttps,
        overwrite: document.querySelector('#scaffold-overwrite').checked,
        dbName,
        dbMode,
        sqlFile: document.querySelector('#scaffold-sql-path').value.trim(),
        cloneFromDb: dbMode === 'clone' ? document.querySelector('#scaffold-clone-db-select').value : '',
        envVars: {
          randomKey: document.querySelector('#scaffold-random-key').value.trim(),
          sitePath,
          appUrl,
          dbHost: document.querySelector('#scaffold-db-host').value.trim() || '127.0.0.1',
          dbPort: document.querySelector('#scaffold-db-port').value.trim() || '3306',
          dbDatabase: dbName
        }
      };

      const box = document.querySelector('#scaffold-progress-box');
      box.hidden = false;
      const res = await mystack.mutate(() => window.api.scaffoldCreate(payload), `Đã tạo dự án ${siteName}.`);
      box.hidden = true;
      if (!res?.result) return;
      document.querySelector('#scaffold-dialog').close();
      if (document.querySelector('#scaffold-autosync').checked) {
        await mystack.mutate(() => window.api.syncHosts(), 'Đã đồng bộ hosts.');
      }
      if (document.querySelector('#scaffold-run-composer').checked) {
        mystack.toast('Đang chạy composer install ở nền…', 'info');
        window.api.projectComposer(res.result.siteName, ['install']).then(() => mystack.toast('Hoàn tất composer install.', 'success'));
      }
      if (document.querySelector('#scaffold-open-editor-after').checked) window.api.openEditor(res.result.siteName);
      if (document.querySelector('#scaffold-open-web-after').checked) {
        window.api.openUrl(`${useHttps ? 'https' : 'http'}://${res.result.siteName}.${tld}/`);
      }
      if (document.querySelector('#scaffold-open-admin-after').checked) {
        window.api.openUrl(`${useHttps ? 'https' : 'http'}://${res.result.siteName}.${tld}/admin`);
      }
    });

    window.api.onScaffoldProgress?.(p => {
      const box = document.querySelector('#scaffold-progress-box');
      const bar = document.querySelector('#scaffold-progress-bar');
      const lbl = document.querySelector('#scaffold-progress-label');
      if (box && !box.hidden) {
        lbl.textContent = p.label || 'Đang xử lý…';
        bar.value = Number(p.percent || 0);
      }
    });
  }

  mystack.modules.scaffold = { init, open };
})();
