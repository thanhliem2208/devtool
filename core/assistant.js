const fs = require('node:fs');
const path = require('node:path');

const AI_DEFAULTS = {
  provider: 'local',
  apiKey: '',
  model: 'gemini-2.5-flash',
  baseUrl: 'https://api.openai.com/v1'
};

const TOOL_CATALOG = [
  { name: 'get_status', description: 'Xem trạng thái các dịch vụ, cổng và kiểm tra sức khỏe hệ thống', requiresConfirmation: false },
  { name: 'start_all', description: 'Khởi động tất cả dịch vụ đang cài đặt', requiresConfirmation: false },
  { name: 'stop_all', description: 'Dừng tất cả dịch vụ đang chạy', requiresConfirmation: false },
  { name: 'start_service', description: 'Khởi động một dịch vụ (apache, mariadb, mysql, mailpit)', requiresConfirmation: false },
  { name: 'stop_service', description: 'Dừng một dịch vụ (apache, mariadb, mysql, mailpit)', requiresConfirmation: false },
  { name: 'restart_service', description: 'Khởi động lại một dịch vụ (apache, mariadb, mysql, mailpit)', requiresConfirmation: false },
  { name: 'get_logs', description: 'Xem nhật ký (log) gần nhất của dịch vụ', requiresConfirmation: false },
  { name: 'list_sites', description: 'Liệt kê danh sách các site cục bộ', requiresConfirmation: false },
  { name: 'create_site', description: 'Tạo một site mới (PHP thuần hoặc public root)', requiresConfirmation: false },
  { name: 'open_site', description: 'Mở thư mục của một site', requiresConfirmation: false },
  { name: 'sync_hosts', description: 'Đồng bộ file Windows hosts cho các site', requiresConfirmation: false },
  { name: 'trust_ca', description: 'Tin cậy chứng chỉ SSL gốc (CA) của MyStack', requiresConfirmation: false },
  { name: 'list_databases', description: 'Liệt kê danh sách database trên máy chủ hiện tại', requiresConfirmation: false },
  { name: 'create_database', description: 'Tạo một database mới', requiresConfirmation: false },
  { name: 'backup_database', description: 'Sao lưu (backup) database ra file .sql', requiresConfirmation: false },
  { name: 'drop_database', description: 'Xóa vĩnh viễn một database', requiresConfirmation: true },
  { name: 'multilang_scan', description: 'Quét các bảng và cột ngôn ngữ trong CSDL (hoặc database_null.sql)', requiresConfirmation: false },
  { name: 'multilang_execute', description: 'Tạo cột đa ngôn ngữ mới và sao chép dữ liệu từ ngôn ngữ gốc', requiresConfirmation: true },
  { name: 'open_path', description: 'Mở thư mục hệ thống (root, www, logs, backups, downloads, sqlSamples)', requiresConfirmation: false },
  { name: 'open_config', description: 'Mở tệp cấu hình (php.ini, httpd.conf, vhosts.conf, my.ini, hosts)', requiresConfirmation: false },
  { name: 'open_url', description: 'Mở nhanh Mailpit hoặc phpMyAdmin trên trình duyệt', requiresConfirmation: false },
  { name: 'navigate_ui', description: 'Chuyển tab giao diện hoặc mở hộp thoại tạo nhanh dự án', requiresConfirmation: false }
];

function validateAiConfig(raw = {}) {
  const provider = ['local', 'gemini', 'openai'].includes(raw.provider) ? raw.provider : 'local';
  const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '';
  const model = typeof raw.model === 'string' && raw.model.trim()
    ? raw.model.trim()
    : (provider === 'openai' ? 'gpt-4o-mini' : 'gemini-2.5-flash');
  const baseUrl = typeof raw.baseUrl === 'string' && raw.baseUrl.trim()
    ? raw.baseUrl.trim().replace(/\/+$/, '')
    : 'https://api.openai.com/v1';
  return { provider, apiKey, model, baseUrl };
}

function loadAiConfig(file) {
  if (!file || !fs.existsSync(file)) return { ...AI_DEFAULTS };
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return validateAiConfig({ ...AI_DEFAULTS, ...parsed });
  } catch {
    return { ...AI_DEFAULTS };
  }
}

function saveAiConfig(file, raw) {
  const next = validateAiConfig(raw);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return next;
}

function maskAiConfig(cfg) {
  return {
    provider: cfg.provider,
    model: cfg.model,
    baseUrl: cfg.baseUrl,
    hasApiKey: Boolean(cfg.apiKey),
    apiKeyPreview: cfg.apiKey ? `${cfg.apiKey.slice(0, 4)}…${cfg.apiKey.slice(-4)}` : ''
  };
}

function normalizeText(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

function extractServiceId(norm) {
  if (/\bapache\b/.test(norm)) return 'apache';
  if (/\bmariadb\b/.test(norm)) return 'mariadb';
  if (/\bmysql\b/.test(norm)) return 'mysql';
  if (/\bmailpit\b/.test(norm)) return 'mailpit';
  return '';
}

function extractIdentifierAfter(raw, patterns) {
  for (const re of patterns) {
    const m = raw.match(re);
    if (m && m[1]) return m[1].trim();
  }
  return '';
}

function parseLocalIntent(prompt) {
  const raw = String(prompt || '').trim();
  const norm = normalizeText(raw);
  if (!norm) {
    return { type: 'reply', message: 'Hãy nhập yêu cầu để tôi hỗ trợ bạn thao tác trên MyStack.' };
  }

  if (/^(help|giup|huong dan|lenh)\b/.test(norm) || /(lam duoc gi|chuc nang gi|ho tro gi)/.test(norm)) {
    return {
      type: 'reply',
      message: [
        'Tôi có thể thực hiện trực tiếp các thao tác trên MyStack:',
        '• Dịch vụ: "bật tất cả", "dừng tất cả", "khởi động lại apache", "kiểm tra trạng thái"',
        '• Nhật ký: "xem 30 dòng log apache", "xem log mariadb"',
        '• Sites & SSL: "liệt kê sites", "tạo site shop_moi", "đồng bộ hosts", "cài chứng chỉ ssl", "mở tạo nhanh dự án"',
        '• CSDL: "liệt kê database", "tạo database test_db", "backup database nasani_db", "xóa database test_db"',
        '• Đa ngôn ngữ: "quét đa ngôn ngữ nasani_db", "thêm ngôn ngữ en cho nasani_db"',
        '• Công cụ: "mở phpmyadmin", "mở mailpit", "mở thư mục www", "mở file php.ini"'
      ].join('\n')
    };
  }

  if (/(trang thai|suc khoe|health|kiem tra he thong|status)/.test(norm)) {
    return { type: 'tool', tool: 'get_status', args: {} };
  }

  if (/(bat tat ca|chay tat ca|khoi dong tat ca|start all)/.test(norm)) {
    return { type: 'tool', tool: 'start_all', args: {} };
  }

  if (/(dung tat ca|tat tat ca|stop all)/.test(norm)) {
    return { type: 'tool', tool: 'stop_all', args: {} };
  }

  const serviceId = extractServiceId(norm);
  if (serviceId) {
    if (/(xem log|nhat ky|log|loi)/.test(norm)) {
      const countMatch = norm.match(/\b(\d{1,3})\b/);
      const count = countMatch ? Math.min(500, Math.max(5, Number(countMatch[1]))) : 30;
      return { type: 'tool', tool: 'get_logs', args: { id: serviceId, count } };
    }
    if (/(khoi dong lai|restart|tai lai)/.test(norm)) {
      return { type: 'tool', tool: 'restart_service', args: { id: serviceId } };
    }
    if (/(dung|tat|stop)\b/.test(norm)) {
      return { type: 'tool', tool: 'stop_service', args: { id: serviceId } };
    }
    if (/(bat|chay|khoi dong|start)\b/.test(norm)) {
      return { type: 'tool', tool: 'start_service', args: { id: serviceId } };
    }
  }

  if (/(xem log|nhat ky)\b/.test(norm)) {
    return { type: 'tool', tool: 'get_logs', args: { id: 'apache', count: 30 } };
  }

  if (/(dong bo hosts|sync hosts|cap nhat hosts)/.test(norm)) {
    return { type: 'tool', tool: 'sync_hosts', args: {} };
  }

  if (/(tin cay ca|trust ca|chung chi ssl|cai ssl)/.test(norm)) {
    return { type: 'tool', tool: 'trust_ca', args: {} };
  }

  if (/(tao nhanh du an|scaffold)/.test(norm)) {
    return { type: 'tool', tool: 'navigate_ui', args: { view: 'sites', action: 'open_scaffold' } };
  }

  if (/(tao site|them site)\b/.test(norm)) {
    const siteName = extractIdentifierAfter(raw, [
      /(?:tạo|tao|thêm|them)\s+site\s+([a-zA-Z0-9_-]+)/i
    ]);
    if (siteName) {
      return { type: 'tool', tool: 'create_site', args: { name: siteName.toLowerCase(), mode: 'plain' } };
    }
    return { type: 'tool', tool: 'navigate_ui', args: { view: 'sites', action: 'open_scaffold' } };
  }

  if (/(liet ke site|danh sach site|xem site|cac site|list site)/.test(norm)) {
    return { type: 'tool', tool: 'list_sites', args: {} };
  }

  if (/(mo site)\s+([a-z0-9_-]+)/.test(norm)) {
    const m = norm.match(/mo site\s+([a-z0-9_-]+)/);
    if (m) return { type: 'tool', tool: 'open_site', args: { name: m[1] } };
  }

  if (/(quet da ngon ngu|scan multilang|kiem tra da ngon ngu|da ngon ngu)/.test(norm) && !/(them ngon ngu|tao ngon ngu|tao da ngon ngu|thuc thi)/.test(norm)) {
    const db = extractIdentifierAfter(raw, [
      /(?:csdl|database|db|cho)\s+([a-zA-Z0-9_-]+)/i,
      /(?:đa\s*ngôn\s*ngữ|da\s*ngon\s*ngu|multilang)\s+(?!từ\b|tu\b|nguồn\b|nguon\b|source\b)([a-zA-Z0-9_-]+)/i
    ]);
    const srcMatch = raw.match(/(?:nguồn|nguon|source|từ|tu)\s+([a-z0-9_]{2,10})/i);
    if (/(mo tab da ngon ngu|chuyen sang da ngon ngu)/.test(norm)) {
      return { type: 'tool', tool: 'navigate_ui', args: { view: 'multilang' } };
    }
    return { type: 'tool', tool: 'multilang_scan', args: { database: db, sourceLang: srcMatch ? srcMatch[1].toLowerCase() : 'vi' } };
  }

  if (/(them ngon ngu|tao ngon ngu|tao da ngon ngu|thuc thi da ngon ngu|them cot ngon ngu)/.test(norm)) {
    const targetMatch = raw.match(/(?:ngôn ngữ|ngon ngu|mã|ma)\s+([a-z0-9_]{2,10})/i);
    const sourceMatch = raw.match(/(?:từ|tu|source)\s+([a-z0-9_]{2,10})/i);
    const dbMatch = raw.match(/(?:cho|csdl|database|db|vào|vao)\s+([a-zA-Z0-9_-]+)/i);
    const targetLang = targetMatch ? targetMatch[1].toLowerCase() : '';
    const sourceLang = sourceMatch ? sourceMatch[1].toLowerCase() : 'vi';
    const database = dbMatch ? dbMatch[1] : '';
    if (!targetLang || !database) {
      return {
        type: 'reply',
        message: 'Để thực thi đa ngôn ngữ, vui lòng nêu rõ mã ngôn ngữ đích và tên CSDL. Ví dụ: "thêm ngôn ngữ en cho nasani_db" hoặc "tạo đa ngôn ngữ ja từ vi cho nasani_db".'
      };
    }
    return {
      type: 'tool',
      tool: 'multilang_execute',
      args: { database, sourceLang, targetLang }
    };
  }

  if (/(liet ke database|danh sach database|danh sach csdl|liet ke csdl|list db|list database)/.test(norm)) {
    return { type: 'tool', tool: 'list_databases', args: {} };
  }

  if (/(tao database|tao csdl|create database)\b/.test(norm)) {
    const dbName = extractIdentifierAfter(raw, [
      /(?:database|csdl)\s+([a-zA-Z0-9_-]+)/i
    ]);
    if (!dbName) return { type: 'reply', message: 'Vui lòng nêu tên database cần tạo. Ví dụ: "tạo database shop_db".' };
    return { type: 'tool', tool: 'create_database', args: { name: dbName } };
  }

  if (/(backup|sao luu)\s+(?:database|csdl|db)?\s*([a-z0-9_-]+)/.test(norm)) {
    const m = raw.match(/(?:backup|sao\s*lưu|sao\s*luu)\s+(?:database|csdl|db)?\s*([a-zA-Z0-9_-]+)/i);
    if (m && m[1]) return { type: 'tool', tool: 'backup_database', args: { name: m[1] } };
  }

  if (/(xoa|drop)\s+(?:database|csdl|db)\s+([a-z0-9_-]+)/.test(norm)) {
    const m = raw.match(/(?:xóa|xoa|drop)\s+(?:database|csdl|db)\s+([a-zA-Z0-9_-]+)/i);
    if (m && m[1]) return { type: 'tool', tool: 'drop_database', args: { name: m[1] } };
  }

  if (/phpmyadmin/.test(norm)) {
    return { type: 'tool', tool: 'open_url', args: { target: 'phpmyadmin' } };
  }
  if (/mailpit/.test(norm)) {
    return { type: 'tool', tool: 'open_url', args: { target: 'mailpit' } };
  }

  if (/(mo file|mo cau hinh|open config)/.test(norm)) {
    const configs = ['php.ini', 'httpd.conf', 'vhosts.conf', 'my.ini', 'hosts'];
    const found = configs.find(c => norm.includes(c));
    if (found) return { type: 'tool', tool: 'open_config', args: { key: found } };
  }

  if (/(mo thu muc|open folder)/.test(norm)) {
    const map = [
      ['sql', 'sqlSamples'],
      ['backup', 'backups'],
      ['download', 'downloads'],
      ['log', 'logs'],
      ['www', 'www'],
      ['root', 'root'],
      ['goc', 'root']
    ];
    for (const [kw, key] of map) {
      if (norm.includes(kw)) return { type: 'tool', tool: 'open_path', args: { key } };
    }
  }

  if (/(chuyen sang|mo tab)\s+/.test(norm)) {
    if (/dich vu|service/.test(norm)) return { type: 'tool', tool: 'navigate_ui', args: { view: 'services' } };
    if (/site/.test(norm)) return { type: 'tool', tool: 'navigate_ui', args: { view: 'sites' } };
    if (/co so du lieu|database|csdl/.test(norm)) return { type: 'tool', tool: 'navigate_ui', args: { view: 'databases' } };
    if (/da ngon ngu|multilang/.test(norm)) return { type: 'tool', tool: 'navigate_ui', args: { view: 'multilang' } };
    if (/deploy|ftp|host demo/.test(norm)) return { type: 'tool', tool: 'navigate_ui', args: { view: 'deploy' } };
    if (/tro ly|ai/.test(norm)) return { type: 'tool', tool: 'navigate_ui', args: { view: 'assistant' } };
    if (/cong cu|tool/.test(norm)) return { type: 'tool', tool: 'navigate_ui', args: { view: 'tools' } };
    if (/nhat ky|log/.test(norm)) return { type: 'tool', tool: 'navigate_ui', args: { view: 'logs' } };
    if (/cai dat|setting/.test(norm)) return { type: 'tool', tool: 'navigate_ui', args: { view: 'settings' } };
  }

  return {
    type: 'reply',
    message: 'Tôi chưa hiểu rõ yêu cầu này ở chế độ Offline. Bạn có thể gõ "giúp" để xem các lệnh hỗ trợ, hoặc cấu hình API Key (Gemini/OpenAI) trong phần Cài đặt AI để trò chuyện tự nhiên hơn.'
  };
}

function buildLlmSystemPrompt(contextSummary) {
  const toolList = TOOL_CATALOG.map(t => `- ${t.name}: ${t.description}`).join('\n');
  return [
    'Bạn là Trợ lý AI tích hợp trong ứng dụng MyStack (Local Dev Suite).',
    'Khi người dùng yêu cầu thực hiện một chức năng có sẵn trên MyStack, hãy trả về ĐÚNG MỘT JSON object theo định dạng:',
    '{"tool":"<tên_tool>","args":{...},"reply":"<giải thích ngắn gọn bằng tiếng Việt>"}',
    'Nếu chỉ cần trả lời thông thường mà không cần gọi tool, hãy trả lời trực tiếp bằng tiếng Việt ngắn gọn.',
    '',
    'Danh sách tool khả dụng:',
    toolList,
    '',
    'Ngữ cảnh hiện tại của MyStack:',
    contextSummary
  ].join('\n');
}

function extractJsonToolCall(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  if (!candidate.startsWith('{') || !candidate.endsWith('}')) return null;
  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed.tool === 'string' && TOOL_CATALOG.some(t => t.name === parsed.tool)) {
      return {
        type: 'tool',
        tool: parsed.tool,
        args: parsed.args && typeof parsed.args === 'object' ? parsed.args : {},
        preface: typeof parsed.reply === 'string' ? parsed.reply : ''
      };
    }
  } catch {}
  return null;
}

async function callRemoteLlm(cfg, prompt, history = [], contextSummary = '') {
  const systemPrompt = buildLlmSystemPrompt(contextSummary);
  if (cfg.provider === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
    const contents = [
      ...history.slice(-6).map(item => ({
        role: item.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: String(item.content || '') }]
      })),
      { role: 'user', parts: [{ text: prompt }] }
    ];
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: { temperature: 0.2 }
      })
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Gemini API lỗi (${res.status}): ${errText.slice(0, 200)}`);
    }
    const data = await res.json();
    const replyText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    return extractJsonToolCall(replyText) || { type: 'reply', message: replyText || 'Không nhận được phản hồi từ Gemini.' };
  }

  if (cfg.provider === 'openai') {
    const url = `${cfg.baseUrl}/chat/completions`;
    const messages = [
      { role: 'system', content: systemPrompt },
      ...history.slice(-6).map(item => ({
        role: item.role === 'assistant' ? 'assistant' : 'user',
        content: String(item.content || '')
      })),
      { role: 'user', content: prompt }
    ];
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`
      },
      body: JSON.stringify({
        model: cfg.model,
        messages,
        temperature: 0.2
      })
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`OpenAI API lỗi (${res.status}): ${errText.slice(0, 200)}`);
    }
    const data = await res.json();
    const replyText = data?.choices?.[0]?.message?.content || '';
    return extractJsonToolCall(replyText) || { type: 'reply', message: replyText || 'Không nhận được phản hồi từ OpenAI.' };
  }

  return parseLocalIntent(prompt);
}

module.exports = {
  AI_DEFAULTS,
  TOOL_CATALOG,
  validateAiConfig,
  loadAiConfig,
  saveAiConfig,
  maskAiConfig,
  normalizeText,
  parseLocalIntent,
  extractJsonToolCall,
  callRemoteLlm
};
