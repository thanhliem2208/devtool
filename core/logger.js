const fs = require('node:fs');
const path = require('node:path');

function createLogger(directory, id, options = {}) {
  const limit = options.limit ?? 200;
  const maxBytes = options.maxBytes ?? 2 * 1024 * 1024;
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, `${id}.log`);
  let lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).slice(-limit) : [];
  function write(line) {
    const text = String(line).replace(/[\r\n]+/g, ' ');
    lines.push(text);
    lines = lines.slice(-limit);
    fs.appendFileSync(file, `${text}\n`);
    if (fs.statSync(file).size > maxBytes) fs.writeFileSync(file, `${lines.join('\n')}\n`);
    return text;
  }
  return { file, write, tail: (count = 20) => lines.slice(-count), clear: () => { lines = []; fs.writeFileSync(file, ''); } };
}

module.exports = { createLogger };
