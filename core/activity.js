const fs = require('node:fs');
const path = require('node:path');

const MAX_ITEMS = 200;

function readAll(file) {
  if (!file || !fs.existsSync(file)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function appendActivity(file, entry = {}) {
  const list = readAll(file);
  const item = {
    id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    at: new Date().toISOString(),
    category: String(entry.category || 'system'),
    action: String(entry.action || ''),
    target: String(entry.target || ''),
    status: ['ok', 'warn', 'error', 'info'].includes(entry.status) ? entry.status : 'ok',
    detail: String(entry.detail || '').slice(0, 400)
  };
  list.unshift(item);
  const trimmed = list.slice(0, MAX_ITEMS);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(trimmed, null, 2)}\n`, 'utf8');
  return item;
}

function listActivities(file, limit = 50) {
  const cap = Math.max(1, Math.min(MAX_ITEMS, Number(limit) || 50));
  return readAll(file).slice(0, cap);
}

function clearActivities(file) {
  if (!file) return [];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '[]\n', 'utf8');
  return [];
}

module.exports = { appendActivity, listActivities, clearActivities };
