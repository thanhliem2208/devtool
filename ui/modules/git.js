(() => {
  const mystack = window.MyStack;
  let activeFile = '';

  function switchSubTab(tab) {
    const target = tab === 'history' ? 'history' : 'changes';
    document.querySelectorAll('[data-git-tab]').forEach(btn => {
      const active = btn.dataset.gitTab === target;
      btn.classList.toggle('sub-tab--active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    const changesPane = document.querySelector('#git-pane-changes');
    const historyPane = document.querySelector('#git-pane-history');
    if (changesPane) changesPane.hidden = target !== 'changes';
    if (historyPane) historyPane.hidden = target !== 'history';
  }

  function setRepoControls(hasRepo, hasSite) {
    const brSel = document.querySelector('#git-branch-select');
    const newBr = document.querySelector('#git-new-branch');
    const pullBtn = document.querySelector('#git-pull-btn');
    const pushBtn = document.querySelector('#git-push-btn');
    const giBtn = document.querySelector('#git-gitignore-btn');
    if (brSel) {
      brSel.disabled = !hasRepo;
      if (!hasRepo) {
        const opt = mystack.makeEl('option', 'field__option', '-- Branch --');
        opt.value = '';
        opt.disabled = true;
        opt.selected = true;
        brSel.replaceChildren(opt);
      }
    }
    if (newBr) newBr.disabled = !hasRepo;
    if (pullBtn) pullBtn.disabled = !hasRepo;
    if (pushBtn) pushBtn.disabled = !hasRepo;
    if (giBtn) giBtn.disabled = !hasSite;
  }

  function populateSites() {
    const sel = document.querySelector('#git-site-select');
    if (!sel) return;
    const sites = mystack.state.current?.sites || [];
    if (!sites.length) {
      const opt = mystack.makeEl('option', 'field__option', '-- Chưa có dự án --');
      opt.value = '';
      opt.disabled = true;
      opt.selected = true;
      sel.replaceChildren(opt);
      return;
    }
    const prev = sel.value;
    const ordered = [...sites].sort((a, b) => (b.hasGit ? 1 : 0) - (a.hasGit ? 1 : 0));
    sel.replaceChildren(...ordered.map(s => Object.assign(mystack.makeEl('option', 'field__option', `${s.name}${s.hasGit ? ' · Git' : ''}`), { value: s.name })));
    if (ordered.some(s => s.name === prev)) sel.value = prev;
  }

  function renderDiff(text) {
    const viewer = document.querySelector('#git-diff-viewer');
    if (!viewer) return;
    if (!text || !text.trim()) {
      viewer.replaceChildren(mystack.makeEl('span', 'diff-line', 'Chọn một tệp thay đổi để xem diff.'));
      return;
    }
    viewer.replaceChildren(...text.split(/\r?\n/).slice(0, 600).map(line => {
      let cls = 'diff-line';
      if (line.startsWith('+') && !line.startsWith('+++')) cls += ' diff-line--add';
      else if (line.startsWith('-') && !line.startsWith('---')) cls += ' diff-line--del';
      else if (line.startsWith('@@') || line.startsWith('diff ') || line.startsWith('index ')) cls += ' diff-line--meta';
      return mystack.makeEl('span', cls, line);
    }));
  }

  function showEmptyState(message) {
    const emptyEl = document.querySelector('#git-empty');
    const emptyText = document.querySelector('#git-empty-text');
    const workspace = document.querySelector('#git-workspace');
    const logEmpty = document.querySelector('#git-log-empty');
    const logList = document.querySelector('#git-log-list');
    if (emptyEl) emptyEl.hidden = false;
    if (emptyText) emptyText.textContent = message;
    if (workspace) workspace.hidden = true;
    if (logEmpty) logEmpty.hidden = false;
    if (logList) {
      logList.hidden = true;
      logList.replaceChildren();
    }
  }

  async function refresh() {
    populateSites();
    const name = document.querySelector('#git-site-select')?.value;
    const badge = document.querySelector('#git-branch-badge');
    const countEl = document.querySelector('#git-changes-count');
    if (!name) {
      if (badge) badge.textContent = 'Chưa chọn';
      if (countEl) countEl.textContent = '0';
      setRepoControls(false, false);
      showEmptyState('Chọn hoặc clone dự án để dùng Git');
      return;
    }
    const status = await mystack.invokeData(() => window.api.gitStatus(name));
    if (!status) return;
    const list = document.querySelector('#git-file-list');
    const logList = document.querySelector('#git-log-list');
    const logEmpty = document.querySelector('#git-log-empty');
    const brSel = document.querySelector('#git-branch-select');
    const emptyEl = document.querySelector('#git-empty');
    const workspace = document.querySelector('#git-workspace');
    const diffFile = document.querySelector('#git-diff-file');

    if (status.gitAvailable === false) {
      if (badge) badge.textContent = 'Chưa cài Git';
      if (countEl) countEl.textContent = '0';
      setRepoControls(false, true);
      showEmptyState('Chưa phát hiện Git for Windows');
      return;
    }
    if (!status.isRepo) {
      if (badge) badge.textContent = 'Chưa có .git';
      if (countEl) countEl.textContent = '0';
      setRepoControls(false, true);
      showEmptyState('Dự án này chưa khởi tạo Git');
      return;
    }

    setRepoControls(true, true);
    if (emptyEl) emptyEl.hidden = true;
    if (workspace) workspace.hidden = false;
    if (badge) badge.textContent = `${status.branch}${status.ahead ? ' ↑' + status.ahead : ''}${status.behind ? ' ↓' + status.behind : ''}`;
    if (countEl) countEl.textContent = String(status.files.length);

    if (!status.files.length) {
      list.replaceChildren(mystack.makeEl('span', 'activity-item__meta', 'Working tree sạch.'));
      if (diffFile) diffFile.textContent = 'Diff';
      renderDiff('');
    } else {
      list.replaceChildren(...status.files.map(f => {
        const btn = mystack.makeEl('button', `git-file-item${f.path === activeFile ? ' git-file-item--active' : ''}`);
        btn.type = 'button';
        btn.append(mystack.makeEl('span', 'item-name__text', f.path), mystack.makeEl('span', 'tag-badge', f.status));
        btn.addEventListener('click', async () => {
          activeFile = f.path;
          list.querySelectorAll('.git-file-item').forEach(el => el.classList.remove('git-file-item--active'));
          btn.classList.add('git-file-item--active');
          if (diffFile) diffFile.textContent = f.path;
          const diff = await mystack.invokeData(() => window.api.gitDiff(name, f.path));
          renderDiff(diff || '');
        });
        return btn;
      }));
    }

    const branches = await window.api.gitBranches(name).catch(() => null);
    if (branches?.ok && brSel) {
      brSel.replaceChildren(...branches.data.map(b => Object.assign(mystack.makeEl('option', 'field__option', b.name), { value: b.name })));
      const cur = branches.data.find(b => b.current);
      if (cur) brSel.value = cur.name;
    }

    const logs = await window.api.gitLog(name, 20).catch(() => null);
    const commits = logs?.ok ? logs.data : [];
    if (logEmpty) logEmpty.hidden = commits.length > 0;
    if (logList) {
      logList.hidden = commits.length === 0;
      logList.replaceChildren(...commits.map(c => {
        const li = mystack.makeEl('li', 'activity-item');
        const body = mystack.makeEl('div', 'activity-item__body');
        body.append(
          mystack.makeEl('strong', 'activity-item__title', c.subject),
          mystack.makeEl('span', 'activity-item__meta', `${c.hash} · ${c.author}`)
        );
        li.append(body, mystack.makeEl('span', 'activity-item__time', c.date));
        return li;
      }));
    }
  }

  function openForSite(name) {
    populateSites();
    const sel = document.querySelector('#git-site-select');
    if (sel) sel.value = name;
    mystack.showView('git');
    refresh();
  }

  function init() {
    document.querySelectorAll('[data-git-tab]').forEach(btn => {
      btn.addEventListener('click', () => switchSubTab(btn.dataset.gitTab));
    });
    document.querySelector('#git-site-select')?.addEventListener('change', () => { activeFile = ''; refresh(); });
    document.querySelector('#git-refresh-btn')?.addEventListener('click', refresh);
    document.querySelector('#git-branch-select')?.addEventListener('change', async event => {
      const name = document.querySelector('#git-site-select').value;
      const res = await mystack.invokeData(() => window.api.gitCheckout(name, event.target.value, false));
      if (res) { mystack.toast(`Đã chuyển sang branch ${event.target.value}.`, 'success'); refresh(); }
    });
    document.querySelector('#git-new-branch')?.addEventListener('click', () => {
      const name = document.querySelector('#git-site-select').value;
      mystack.modal.promptText({
        title: 'Tạo branch mới',
        label: 'Tên branch',
        placeholder: 'feature/ten-tinh-nang',
        confirmLabel: 'Tạo branch',
        onSubmit: async branch => {
          const res = await mystack.invokeData(() => window.api.gitCheckout(name, branch, true));
          if (res) { mystack.toast(`Đã tạo và chuyển sang ${branch}.`, 'success'); refresh(); }
        }
      });
    });
    document.querySelector('#git-pull-btn')?.addEventListener('click', async () => {
      const name = document.querySelector('#git-site-select').value;
      const res = await mystack.invokeData(() => window.api.gitPull(name));
      if (res) { mystack.toast('Pull hoàn tất.', 'success'); refresh(); }
    });
    document.querySelector('#git-push-btn')?.addEventListener('click', async () => {
      const name = document.querySelector('#git-site-select').value;
      const res = await mystack.invokeData(() => window.api.gitPush(name));
      if (res) { mystack.toast('Push hoàn tất.', 'success'); refresh(); }
    });
    document.querySelector('#git-commit-form')?.addEventListener('submit', async event => {
      event.preventDefault();
      const name = document.querySelector('#git-site-select').value;
      const msg = document.querySelector('#git-commit-msg').value.trim();
      if (!msg) return;
      const res = await mystack.invokeData(() => window.api.gitCommit(name, msg, []));
      if (res) {
        document.querySelector('#git-commit-msg').value = '';
        mystack.toast('Commit thành công.', 'success');
        refresh();
      }
    });
    document.querySelector('#git-gitignore-btn')?.addEventListener('click', async () => {
      const name = document.querySelector('#git-site-select').value;
      const res = await mystack.invokeData(() => window.api.gitGitignore(name, ''));
      if (res) mystack.toast(`Đã tạo .gitignore (${res.preset}).`, 'success');
    });
    document.querySelector('#git-clone-btn')?.addEventListener('click', () => {
      mystack.modal.promptText({
        title: 'Clone Git Repository',
        label: 'Git URL (HTTPS hoặc SSH)',
        placeholder: 'https://github.com/org/repo.git',
        confirmLabel: 'Tiếp tục',
        onSubmit: url => {
          const suggested = url.split('/').pop()?.replace(/\.git$/i, '') || 'repo';
          mystack.modal.promptText({
            title: 'Tên thư mục trong www/',
            label: 'Thư mục đích',
            defaultValue: suggested,
            confirmLabel: 'Clone',
            onSubmit: async folder => {
              const res = await mystack.mutate(() => window.api.gitClone(url, folder), `Đã clone vào www/${folder}.`);
              if (res) refresh();
            }
          });
        }
      });
    });
  }

  mystack.modules.git = { init, refresh, populateSites, openForSite };
})();
