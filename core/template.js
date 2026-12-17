function replaceString(value, variables) {
  return value.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, key) => {
    const result = key.split('.').reduce((current, part) => current == null ? undefined : current[part], variables);
    return result == null ? '' : String(result).replaceAll('\\', '/');
  });
}

function render(value, variables) {
  if (typeof value === 'string') return replaceString(value, variables);
  if (Array.isArray(value)) return value.map(item => render(item, variables));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, render(item, variables)]));
  return value;
}

module.exports = { render, replaceString };
