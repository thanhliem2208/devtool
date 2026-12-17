const list = document.querySelector('#service-list');
const summary = document.querySelector('#service-summary');

function button(label, className, action, disabled = false) {
  const element = document.createElement('button');
  element.className = `service-row__action ${className}`;
  element.type = 'button';
  element.textContent = label;
  element.disabled = disabled;
  element.addEventListener('click', action);
  return element;
}

function render(payload) {
  if (!payload.ok) { summary.textContent = payload.error; return; }
  const services = payload.data.services;
  const running = services.filter(service => service.state === 'running').length;
  summary.textContent = `${running}/${services.filter(service => service.type === 'service').length} dịch vụ đang chạy`;
  list.replaceChildren(...services.map(service => {
    const row = document.createElement('article');
    row.className = 'service-row';
    const status = document.createElement('span');
    status.className = `service-row__status service-row__status--${service.state}`;
    status.setAttribute('aria-label', service.state);
    const content = document.createElement('div');
    content.className = 'service-row__content';
    const title = document.createElement('h3');
    title.className = 'service-row__title';
    title.textContent = service.name || service.id;
    const description = document.createElement('p');
    description.className = 'service-row__meta';
    description.textContent = `${service.type} · ${service.state}`;
    content.append(title, description);
    const actions = document.createElement('div');
    actions.className = 'service-row__actions';
    actions.append(button('Khởi động', 'service-row__action--primary', () => run(service.id, 'start'), service.state === 'running' || service.state === 'starting'), button('Dừng', '', () => run(service.id, 'stop'), service.state !== 'running'));
    row.append(status, content, actions);
    return row;
  }));
}

async function refresh() { render(await window.api.state()); }
async function run(id, action) { await window.api[action](id); await refresh(); }
document.querySelector('#start-all').addEventListener('click', async () => render(await window.api.startAll()));
document.querySelector('#stop-all').addEventListener('click', async () => render(await window.api.stopAll()));
refresh();
