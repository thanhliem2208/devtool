const fs = require('node:fs');
const path = require('node:path');

function readTailText(file, tailBytes) {
  const size = fs.statSync(file).size;
  if (size <= tailBytes) return { text: fs.readFileSync(file, 'utf8'), size };
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(tailBytes);
    const bytesRead = fs.readSync(fd, buffer, 0, tailBytes, size - tailBytes);
    return { text: buffer.toString('utf8', 0, bytesRead), size };
  } finally {
    fs.closeSync(fd);
  }
}

function createLogger(directory, id, options = {}) {
  const limit = options.limit ?? 200;
  const maxBytes = options.maxBytes ?? 2 * 1024 * 1024;
  const tailWindow = options.tailWindow ?? 256 * 1024;
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, `${id}.log`);
  let currentBytes = 0;
  let lines = [];
  if (fs.existsSync(file)) {
    const loaded = readTailText(file, tailWindow);
    currentBytes = loaded.size;
    lines = loaded.text.split(/\r?\n/).filter(Boolean).slice(-limit);
  }
  function write(line) {
    const text = String(line).replace(/[\r\n]+/g, ' ');
    lines.push(text);
    while (lines.length > limit) lines.shift();
    const row = `${text}\n`;
    fs.appendFileSync(file, row);
    currentBytes += Buffer.byteLength(row, 'utf8');
    if (currentBytes > maxBytes) {
      const compact = `${lines.join('\n')}\n`;
      fs.writeFileSync(file, compact);
      currentBytes = Buffer.byteLength(compact, 'utf8');
    }
    return text;
  }
  return {
    file,
    write,
    tail: (count = 20) => lines.slice(-count),
    clear: () => {
      lines = [];
      currentBytes = 0;
      fs.writeFileSync(file, '');
    }
  };
}

module.exports = { createLogger };
