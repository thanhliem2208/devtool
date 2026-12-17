function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateServiceId(id, services) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id) || !services.has(id)) throw new Error('Unknown service');
  return id;
}

function validateUrl(value) {
  if (typeof value !== 'string') throw new Error('URL must be a string');
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only http and https URLs are allowed');
  return url.toString();
}

function validateLogRequest(value, services) {
  if (!isRecord(value)) throw new Error('Log request is required');
  const id = validateServiceId(value.id, services);
  const count = value.count === undefined ? 100 : Number(value.count);
  if (!Number.isInteger(count) || count < 1 || count > 500) throw new Error('Log count must be between 1 and 500');
  return { id, count };
}

module.exports = { isRecord, validateServiceId, validateUrl, validateLogRequest };
