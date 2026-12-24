const { generateOfflineVipKey, isValidOfflineVipKey } = require('../core/settings');

const ids = process.argv.slice(2);
const targets = ids.length ? ids : ['INTERNAL', 'TEAM01', 'DEV01'];

for (const id of targets) {
  const key = generateOfflineVipKey(id);
  const ok = isValidOfflineVipKey(key);
  console.log(`${id.toUpperCase()} => ${key} (${ok ? 'valid' : 'invalid'})`);
}
