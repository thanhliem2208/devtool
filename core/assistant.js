const fs = require('node:fs');
const path = require('node:path');

const AI_DEFAULTS = {
  provider: 'local',
  apiKey: '',
  model: 'gemini-2.5-flash',
  baseUrl: 'https://api.openai.com/v1'
};

const TOOL_CATALOG = [
  {
    name: 'get_status',
    description: 'Xem trạng thái các dịch vụ, cổng và kiểm tra sức khỏe hệ thống',
    args: '{}',
    readOnly: true,
    requiresConfirmation: false,
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'diagnose_issues',
    description: 'Chẩn đoán lỗi dịch vụ, cổng bị chiếm, thiếu hosts, sai PHP, thiếu database hoặc đọc log lỗi gần nhất',
    args: '{}',
    readOnly: true,
    requiresConfirmation: false,
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'start_all',
    description: 'Khởi động tất cả dịch vụ đang cài đặt',
    args: '{}',
    readOnly: false,
    requiresConfirmation: false,
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'stop_all',
    description: 'Dừng tất cả dịch vụ đang chạy',
    args: '{}',
    readOnly: false,
    requiresConfirmation: false,
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'start_service',
    description: 'Khởi động một dịch vụ (apache, mariadb, mysql, mailpit)',
    args: '{"id":"apache|mariadb|mysql|mailpit"}',
    readOnly: false,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', enum: ['apache', 'mariadb', 'mysql', 'mailpit'], description: 'ID dịch vụ cần chạy' }
      },
      required: ['id']
    }
  },
  {
    name: 'stop_service',
    description: 'Dừng một dịch vụ (apache, mariadb, mysql, mailpit)',
    args: '{"id":"apache|mariadb|mysql|mailpit"}',
    readOnly: false,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', enum: ['apache', 'mariadb', 'mysql', 'mailpit'], description: 'ID dịch vụ cần dừng' }
      },
      required: ['id']
    }
  },
  {
    name: 'restart_service',
    description: 'Khởi động lại một dịch vụ (apache, mariadb, mysql, mailpit)',
    args: '{"id":"apache|mariadb|mysql|mailpit"}',
    readOnly: false,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', enum: ['apache', 'mariadb', 'mysql', 'mailpit'], description: 'ID dịch vụ cần khởi động lại' }
      },
      required: ['id']
    }
  },
  {
    name: 'get_logs',
    description: 'Xem nhật ký (log) gần nhất của dịch vụ hoặc PHP',
    args: '{"id":"apache|php|mysql|mariadb|mailpit","count":30}',
    readOnly: true,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', enum: ['apache', 'php', 'mysql', 'mariadb', 'mailpit'], description: 'Nguồn log cần xem' },
        count: { type: 'number', description: 'Số dòng log gần nhất (5-500)' }
      }
    }
  },
  {
    name: 'clear_logs',
    description: 'Xóa nội dung file nhật ký của dịch vụ hoặc PHP',
    args: '{"id":"apache|php|mysql|mariadb|mailpit"}',
    readOnly: false,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', enum: ['apache', 'php', 'mysql', 'mariadb', 'mailpit'], description: 'Nguồn log cần xóa' }
      },
      required: ['id']
    }
  },
  {
    name: 'list_php_versions',
    description: 'Liệt kê các phiên bản PHP đã cài và site đang sử dụng từng bản',
    args: '{}',
    readOnly: true,
    requiresConfirmation: false,
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'list_sites',
    description: 'Liệt kê danh sách các site cục bộ, trạng thái chạy/tắt và phiên bản PHP',
    args: '{}',
    readOnly: true,
    requiresConfirmation: false,
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'create_site',
    description: 'Tạo một site mới ở trạng thái tắt (PHP thuần hoặc public root)',
    args: '{"name":"<tên_site>","mode":"plain|public"}',
    readOnly: false,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Tên site (chữ thường, số, gạch ngang)' },
        mode: { type: 'string', enum: ['plain', 'public'], description: 'Kiểu thư mục gốc' }
      },
      required: ['name']
    }
  },
  {
    name: 'toggle_site',
    description: 'Bật (Chạy) hoặc tắt (Dừng) một site và tự động cập nhật Apache',
    args: '{"name":"<tên_site>","enabled":true}',
    readOnly: false,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Tên site' },
        enabled: { type: 'boolean', description: 'true để chạy, false để dừng' }
      },
      required: ['name', 'enabled']
    }
  },
  {
    name: 'set_site_php',
    description: 'Đổi phiên bản PHP cho một site (hoặc để rỗng "" để về PHP mặc định)',
    args: '{"name":"<tên_site>","php":"<id_php_hoặc_rỗng>"}',
    readOnly: false,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Tên site' },
        php: { type: 'string', description: 'ID PHP runtime hoặc chuỗi rỗng để dùng PHP mặc định' }
      },
      required: ['name', 'php']
    }
  },
  {
    name: 'open_site',
    description: 'Mở thư mục mã nguồn của một site',
    args: '{"name":"<tên_site>"}',
    readOnly: false,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Tên site' }
      },
      required: ['name']
    }
  },
  {
    name: 'open_site_url',
    description: 'Mở website của một site trên trình duyệt',
    args: '{"name":"<tên_site>"}',
    readOnly: false,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Tên site' }
      },
      required: ['name']
    }
  },
  {
    name: 'open_terminal',
    description: 'Mở Terminal đã nạp sẵn biến môi trường PHP của một site',
    args: '{"name":"<tên_site>"}',
    readOnly: false,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Tên site' }
      },
      required: ['name']
    }
  },
  {
    name: 'inspect_site_env',
    description: 'Đọc và kiểm tra cấu hình .env của một site (ẩn thông tin nhạy cảm)',
    args: '{"name":"<tên_site>"}',
    readOnly: true,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Tên site' }
      },
      required: ['name']
    }
  },
  {
    name: 'update_site_env',
    description: 'Cập nhật hoặc thêm một biến vào file .env của site',
    args: '{"name":"<tên_site>","key":"<BIEN_ENV>","value":"<giá_trị>"}',
    readOnly: false,
    requiresConfirmation: true,
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Tên site' },
        key: { type: 'string', description: 'Tên biến (chữ hoa, số, _)' },
        value: { type: 'string', description: 'Giá trị mới' }
      },
      required: ['name', 'key', 'value']
    }
  },
  {
    name: 'sync_hosts',
    description: 'Đồng bộ file Windows hosts cho các site',
    args: '{}',
    readOnly: false,
    requiresConfirmation: false,
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'trust_ca',
    description: 'Tin cậy chứng chỉ SSL gốc (CA) của MyStack',
    args: '{}',
    readOnly: false,
    requiresConfirmation: false,
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'list_databases',
    description: 'Liệt kê danh sách database trên máy chủ hiện tại',
    args: '{}',
    readOnly: true,
    requiresConfirmation: false,
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'inspect_database',
    description: 'Xem danh sách các bảng trong một database',
    args: '{"name":"<tên_db>"}',
    readOnly: true,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Tên database' }
      },
      required: ['name']
    }
  },
  {
    name: 'run_sql_query',
    description: 'Chạy truy vấn SQL chỉ đọc (SELECT, SHOW, DESCRIBE, EXPLAIN) trên database cục bộ',
    args: '{"name":"<tên_db>","sql":"SELECT ..."}',
    readOnly: true,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Tên database' },
        sql: { type: 'string', description: 'Câu lệnh SELECT/SHOW/DESCRIBE/EXPLAIN chỉ đọc' }
      },
      required: ['name', 'sql']
    }
  },
  {
    name: 'create_database',
    description: 'Tạo một database mới',
    args: '{"name":"<tên_db>"}',
    readOnly: false,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Tên database mới' }
      },
      required: ['name']
    }
  },
  {
    name: 'backup_database',
    description: 'Sao lưu (backup) database ra file .sql',
    args: '{"name":"<tên_db>"}',
    readOnly: false,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Tên database cần sao lưu' }
      },
      required: ['name']
    }
  },
  {
    name: 'list_backups',
    description: 'Liệt kê các tệp sao lưu .sql trong data/backups và data/sql_samples',
    args: '{}',
    readOnly: true,
    requiresConfirmation: false,
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'drop_database',
    description: 'Xóa vĩnh viễn một database',
    args: '{"name":"<tên_db>"}',
    readOnly: false,
    requiresConfirmation: true,
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Tên database cần xóa' }
      },
      required: ['name']
    }
  },
  {
    name: 'multilang_scan',
    description: 'Quét các bảng và cột ngôn ngữ trong CSDL (hoặc database_null.sql)',
    args: '{"database":"<tên_db>","sourceLang":"vi"}',
    readOnly: true,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        database: { type: 'string', description: 'Tên database (tùy chọn)' },
        sourceLang: { type: 'string', description: 'Mã ngôn ngữ gốc (mặc định vi)' }
      }
    }
  },
  {
    name: 'multilang_execute',
    description: 'Tạo cột đa ngôn ngữ mới và sao chép dữ liệu từ ngôn ngữ gốc',
    args: '{"database":"<tên_db>","sourceLang":"vi","targetLang":"en"}',
    readOnly: false,
    requiresConfirmation: true,
    parameters: {
      type: 'object',
      properties: {
        database: { type: 'string', description: 'Tên database' },
        sourceLang: { type: 'string', description: 'Mã ngôn ngữ gốc' },
        targetLang: { type: 'string', description: 'Mã ngôn ngữ đích' }
      },
      required: ['database', 'targetLang']
    }
  },
  {
    name: 'list_deploy_profiles',
    description: 'Liệt kê danh sách hồ sơ Host Demo (FTP) đã lưu',
    args: '{}',
    readOnly: true,
    requiresConfirmation: false,
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'open_path',
    description: 'Mở thư mục hệ thống (root, www, logs, backups, downloads, sqlSamples)',
    args: '{"key":"root|www|logs|backups|downloads|sqlSamples"}',
    readOnly: false,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        key: { type: 'string', enum: ['root', 'www', 'logs', 'backups', 'downloads', 'sqlSamples'], description: 'Khóa thư mục hệ thống' }
      },
      required: ['key']
    }
  },
  {
    name: 'open_config',
    description: 'Mở tệp cấu hình (php.ini, httpd.conf, vhosts.conf, my.ini, hosts)',
    args: '{"key":"php.ini|httpd.conf|vhosts.conf|my.ini|hosts"}',
    readOnly: false,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        key: { type: 'string', enum: ['php.ini', 'httpd.conf', 'vhosts.conf', 'my.ini', 'hosts'], description: 'Tên tệp cấu hình' }
      },
      required: ['key']
    }
  },
  {
    name: 'open_url',
    description: 'Mở nhanh Mailpit hoặc phpMyAdmin trên trình duyệt',
    args: '{"target":"phpmyadmin|mailpit"}',
    readOnly: false,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'string', enum: ['phpmyadmin', 'mailpit'], description: 'Công cụ cần mở' }
      },
      required: ['target']
    }
  },
  {
    name: 'navigate_ui',
    description: 'Chuyển tab giao diện hoặc mở hộp thoại tạo nhanh dự án',
    args: '{"view":"dashboard|services|sites|databases|terminal|git|backup|nasani|multilang|deploy|tools|logs|settings","action":"open_scaffold"}',
    readOnly: false,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        view: { type: 'string', enum: ['dashboard', 'services', 'sites', 'databases', 'terminal', 'git', 'backup', 'nasani', 'multilang', 'deploy', 'tools', 'logs', 'settings'] },
        action: { type: 'string' }
      },
      required: ['view']
    }
  },
  {
    name: 'validate_nasani_project',
    description: 'Kiểm tra quy chuẩn NASANICORE (table_slug, table_seo, photo-album/static, ảnh upload)',
    args: '{"name":"tên_site"}',
    readOnly: true,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Tên site cần kiểm tra' }
      }
    }
  },
  {
    name: 'pre_deploy_check',
    description: 'Kiểm tra điều kiện an toàn trước khi deploy dự án lên hosting',
    args: '{"name":"tên_site"}',
    readOnly: true,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Tên site cần kiểm tra' }
      }
    }
  },
  {
    name: 'analyze_performance',
    description: 'Phân tích CPU, RAM, ổ đĩa và dung lượng thư mục cache/logs/www',
    args: '{}',
    readOnly: true,
    requiresConfirmation: false,
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'prepare_backup',
    description: 'Chuẩn bị backup dự án (chuyển tới Backup Center hoặc tạo backup)',
    args: '{"name":"tên_site"}',
    readOnly: false,
    requiresConfirmation: false,
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Tên site cần backup' }
      }
    }
  }
];

const SLASH_COMMANDS = [
  { command: '/check', description: 'Kiểm tra tổng thể dự án & lỗi hệ thống' },
  { command: '/fix', description: 'Chẩn đoán & đề xuất hướng xử lý lỗi' },
  { command: '/nasani', description: 'Kiểm tra quy chuẩn NASANICORE (vd: /nasani demo8)' },
  { command: '/env', description: 'Xem .env của site (vd: /env demo8)' },
  { command: '/database', description: 'Phân tích danh sách & dung lượng database' },
  { command: '/deploy', description: 'Kiểm tra an toàn trước khi deploy' },
  { command: '/backup', description: 'Chuẩn bị & xem danh sách bản backup' },
  { command: '/performance', description: 'Phân tích hiệu năng CPU, RAM & ổ đĩa' },
  { command: '/explain', description: 'Giải thích lỗi từ log gần nhất' },
  { command: '/diagnose', description: 'Chẩn đoán lỗi hệ thống & đọc log' },
  { command: '/status', description: 'Xem trạng thái dịch vụ & sức khỏe' },
  { command: '/sites', description: 'Liệt kê danh sách sites & PHP' },
  { command: '/php', description: 'Liệt kê các phiên bản PHP đã cài' },
  { command: '/db', description: 'Liệt kê danh sách database' },
  { command: '/logs', description: 'Xem log (vd: /logs php hoặc /logs apache)' },
  { command: '/hosts', description: 'Đồng bộ file Windows hosts' },
  { command: '/backups', description: 'Liệt kê file .sql backup & mẫu' },
  { command: '/help', description: 'Xem danh sách lệnh hỗ trợ' }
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

function canUseRemoteLlm(cfg) {
  if (!cfg || cfg.provider === 'local') return false;
  if (cfg.provider === 'gemini') return Boolean(cfg.apiKey);
  if (cfg.provider === 'openai') {
    return Boolean(cfg.apiKey) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\b/i.test(cfg.baseUrl || '');
  }
  return false;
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

function normSiteKey(value) {
  return normalizeText(value)
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function resolveSiteName(rawName, sites = []) {
  const raw = String(rawName || '').trim().toLowerCase();
  if (!raw) return '';
  const norm = normSiteKey(raw);
  for (const site of sites) {
    if (!site?.name) continue;
    const name = String(site.name).toLowerCase();
    const host = String(site.host || '').toLowerCase();
    const hostBase = host.replace(/\.[^.]+$/, '');
    if (name === raw || host === raw || normSiteKey(name) === norm || hostBase === norm) {
      return site.name;
    }
  }
  const partial = sites.filter(site => {
    const name = String(site?.name || '').toLowerCase();
    return name.includes(raw) || (norm && normSiteKey(name).includes(norm));
  });
  if (partial.length === 1) return partial[0].name;
  return norm || raw;
}

function resolvePhpRuntime(rawPhp, phpRuntimes = []) {
  const raw = String(rawPhp || '').trim();
  const norm = normalizeText(raw);
  if (!norm || /^(mac dinh|default)$/.test(norm)) return '';
  const lower = raw.toLowerCase();
  for (const rt of phpRuntimes) {
    if (String(rt.id || '').toLowerCase() === lower || String(rt.name || '').toLowerCase() === lower) {
      return rt.id;
    }
  }
  const digits = lower.replace(/[^0-9]/g, '');
  const majorMinor = digits.length >= 2 ? `${digits[0]}.${digits[1]}` : '';
  const majorMinorJoined = digits.length >= 2 ? `${digits[0]}${digits[1]}` : '';
  const candidates = phpRuntimes.filter(rt => {
    const id = String(rt.id || '').toLowerCase();
    const name = String(rt.name || '').toLowerCase();
    const idDigits = id.replace(/[^0-9]/g, '');
    if (id.includes(lower) || name.includes(lower)) return true;
    if (majorMinor && (id.includes(majorMinor) || id.includes(majorMinor.replace('.', '_')) || name.includes(majorMinor))) return true;
    if (majorMinorJoined && (id.includes(majorMinorJoined) || idDigits.startsWith(majorMinorJoined))) return true;
    return false;
  });
  if (candidates.length) {
    const installedFirst = candidates.sort((a, b) => Number(Boolean(b.installed)) - Number(Boolean(a.installed)));
    return installedFirst[0].id;
  }
  return raw;
}

function extractServiceId(norm) {
  if (/\bapache\b/.test(norm)) return 'apache';
  if (/\bmariadb\b/.test(norm)) return 'mariadb';
  if (/\bmysql\b/.test(norm)) return 'mysql';
  if (/\bmailpit\b/.test(norm)) return 'mailpit';
  return '';
}

function extractLogTarget(norm) {
  if (/\bphp\b/.test(norm)) return 'php';
  return extractServiceId(norm);
}

function extractIdentifierAfter(raw, patterns) {
  for (const re of patterns) {
    const m = raw.match(re);
    if (m && m[1]) return m[1].trim();
  }
  return '';
}

function buildHelpReply() {
  return {
    type: 'reply',
    message: [
      '**Lệnh nhanh (gõ `/` hoặc tiếng Việt tự nhiên):**',
      '• `/diagnose` · `/status`: chẩn đoán lỗi, kiểm tra dịch vụ & sức khỏe',
      '• `/sites` · `/php`: danh sách sites, đổi PHP (`đổi php demo8 sang 8.5`), `chạy site <tên>`',
      '• `/env <site>` · `đổi KEY=VAL trong env <site>`: xem & sửa `.env`',
      '• `/db` · `/backups`: danh sách DB, `xem bảng trong database <db>`, `sql <db>: SELECT ...`',
      '• `/logs [php|apache|mysql]` · `/hosts`: xem log, đồng bộ hosts',
      '• **Chuỗi lệnh:** `đổi php demo8 sang 8.5 rồi bật site demo8`'
    ].join('\n'),
    suggestions: ['Chẩn đoán lỗi', 'Danh sách PHP', 'Liệt kê sites']
  };
}

function buildSmartFallback(norm) {
  const suggestions = [];
  if (/php/.test(norm)) suggestions.push('Danh sách PHP', 'Đổi php demo8 sang 8.5');
  if (/site|web|domain|vhost/.test(norm)) suggestions.push('Liệt kê sites', 'Chẩn đoán lỗi');
  if (/db|database|csdl|sql|bang/.test(norm)) suggestions.push('Liệt kê database', 'Danh sách backup');
  if (/loi|error|log|cham|khong chay/.test(norm)) suggestions.push('Chẩn đoán lỗi', 'Xem log lỗi PHP');
  if (!suggestions.length) suggestions.push('Chẩn đoán lỗi', 'Trạng thái hệ thống', 'Liệt kê sites');
  return {
    type: 'reply',
    message: 'Chế độ Offline chưa hiểu yêu cầu này. Chọn gợi ý bên dưới, gõ `/help`, hoặc cấu hình Gemini/OpenAI/Ollama trong Cài đặt AI.',
    suggestions: [...new Set(suggestions)].slice(0, 3)
  };
}

function redactSecrets(text) {
  let out = String(text || '');
  out = out.replace(/((?:DB_PASSWORD|API_KEY|SECRET|TOKEN|PASS|PASSWORD|FTP_PASS|REMOTE_DB_PASS)\s*[:=]\s*)["']?([^\s"'\n\r]+)["']?/gi, '$1[REDACTED]');
  out = out.replace(/(Authorization\s*:\s*Bearer\s+)[^\s\n\r]+/gi, '$1[REDACTED]');
  out = out.replace(/AIza[A-Za-z0-9_-]{20,}/g, '[REDACTED_KEY]');
  out = out.replace(/sk-[A-Za-z0-9_-]{20,}/g, '[REDACTED_KEY]');
  return out;
}

function parseSlashCommand(raw, sites) {
  const parts = raw.trim().split(/\s+/);
  const cmd = parts[0].toLowerCase();
  const arg1 = parts[1] || '';
  const arg2 = parts[2] || '';
  if (cmd === '/diagnose' || cmd === '/check' || cmd === '/fix') return { type: 'tool', tool: 'diagnose_issues', args: {} };
  if (cmd === '/status') return { type: 'tool', tool: 'get_status', args: {} };
  if (cmd === '/sites') return { type: 'tool', tool: 'list_sites', args: {} };
  if (cmd === '/php') return { type: 'tool', tool: 'list_php_versions', args: {} };
  if (cmd === '/db' || cmd === '/database') return { type: 'tool', tool: 'list_databases', args: {} };
  if (cmd === '/hosts') return { type: 'tool', tool: 'sync_hosts', args: {} };
  if (cmd === '/backups') return { type: 'tool', tool: 'list_backups', args: {} };
  if (cmd === '/backup') return { type: 'tool', tool: 'prepare_backup', args: { name: arg1 ? resolveSiteName(arg1, sites) : '' } };
  if (cmd === '/deploy') return { type: 'tool', tool: 'pre_deploy_check', args: { name: arg1 ? resolveSiteName(arg1, sites) : '' } };
  if (cmd === '/nasani') return { type: 'tool', tool: 'validate_nasani_project', args: { name: arg1 ? resolveSiteName(arg1, sites) : '' } };
  if (cmd === '/performance' || cmd === '/perf') return { type: 'tool', tool: 'analyze_performance', args: {} };
  if (cmd === '/explain') return { type: 'tool', tool: 'get_logs', args: { id: arg1 || 'php', count: 40 } };
  if (cmd === '/help') return buildHelpReply();
  if (cmd === '/logs') {
    const id = ['apache', 'php', 'mysql', 'mariadb', 'mailpit'].includes(arg1.toLowerCase()) ? arg1.toLowerCase() : 'apache';
    const num = /^\d+$/.test(arg2) ? Math.min(500, Math.max(5, Number(arg2))) : 30;
    return { type: 'tool', tool: 'get_logs', args: { id, count: num } };
  }
  if (cmd === '/env') {
    if (!arg1) return { type: 'reply', message: 'Cú pháp: `/env <tên_site>` (ví dụ: `/env demo8`).' };
    return { type: 'tool', tool: 'inspect_site_env', args: { name: resolveSiteName(arg1, sites) } };
  }
  return null;
}

function parseLocalIntent(prompt, context = {}) {
  const raw = String(prompt || '').trim();
  const norm = normalizeText(raw);
  const sites = Array.isArray(context.sites) ? context.sites : [];
  const phpRuntimes = Array.isArray(context.phpRuntimes) ? context.phpRuntimes : [];

  if (!norm) {
    return { type: 'reply', message: 'Hãy nhập yêu cầu hoặc gõ `/` để chọn lệnh nhanh.' };
  }

  if (raw.startsWith('/')) {
    const slashRes = parseSlashCommand(raw, sites);
    if (slashRes) return slashRes;
  }

  if (/^(help|giup|huong dan|lenh)\b/.test(norm) || /(lam duoc gi|chuc nang gi|ho tro gi)/.test(norm)) {
    return buildHelpReply();
  }

  const sqlMatch = raw.match(/^(?:sql|truy\s*vấn|truy\s*van|query)\s+([a-zA-Z0-9_-]+)\s*(?::|\s)\s*((?:SELECT|SHOW|DESCRIBE|DESC|EXPLAIN)\b[\s\S]+)$/i);
  if (sqlMatch) {
    return { type: 'tool', tool: 'run_sql_query', args: { name: sqlMatch[1].trim(), sql: sqlMatch[2].trim() } };
  }

  if (/(xoa log|don log|clear log)/.test(norm)) {
    const target = extractLogTarget(norm) || 'apache';
    return { type: 'tool', tool: 'clear_logs', args: { id: target } };
  }

  if (/(xem log|nhat ky|\blog\b)/.test(norm)) {
    const target = extractLogTarget(norm);
    if (target || /(xem log|nhat ky)/.test(norm)) {
      const countMatch = norm.match(/\b(\d{1,3})\b/);
      const count = countMatch ? Math.min(500, Math.max(5, Number(countMatch[1]))) : 30;
      return { type: 'tool', tool: 'get_logs', args: { id: target || 'apache', count } };
    }
  }

  if (/(chan doan|tai sao loi|kiem tra loi|web loi|loi 500|diagnose|fix loi|sua loi|tim loi|khac phuc loi)/.test(norm)) {
    return { type: 'tool', tool: 'diagnose_issues', args: {} };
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

  if (/(danh sach php|liet ke php|phien ban php|cac ban php|php dang cai|cac php)/.test(norm)) {
    return { type: 'tool', tool: 'list_php_versions', args: {} };
  }

  if (/(danh sach backup|file backup|xem backup|file sql mau|cac ban backup|cac file sql)/.test(norm)) {
    return { type: 'tool', tool: 'list_backups', args: {} };
  }

  if (/(ho so deploy|danh sach host demo|xem deploy profile|deploy profile|ho so ftp)/.test(norm)) {
    return { type: 'tool', tool: 'list_deploy_profiles', args: {} };
  }

  const updateEnvMatch =
    raw.match(/(?:đổi|doi|sửa|sua|cập\s*nhật|cap\s*nhat|set|thay)\s+(?:biến\s+|bien\s+)?([A-Za-z0-9_]{1,64})\s*=\s*([^\s]+)\s+(?:trong|cho|của|cua)\s+(?:file\s+)?\.?env\s+(?:của\s+|cua\s+|site\s+)?([a-zA-Z0-9._-]+)/i)
    || raw.match(/(?:cập\s*nhật|cap\s*nhat|set|đổi|doi|sửa|sua)\s+\.?env\s+(?:của\s+|cua\s+|cho\s+|site\s+)?([a-zA-Z0-9._-]+)\s+([A-Za-z0-9_]{1,64})\s*(?:=|\s+)\s*(.+)$/i)
    || raw.match(/(?:đổi|doi|set|cập\s*nhật|cap\s*nhat)\s+([A-Za-z0-9_]{1,64})\s*=\s*([^\s]+)\s+(?:cho|của|cua|trong)\s+(?:site\s+)?([a-zA-Z0-9._-]+)/i);
  if (updateEnvMatch) {
    const isEnvFirst = /(?:\.?env)\s+(?:của|cua|cho|site)/i.test(updateEnvMatch[0]) && updateEnvMatch[0].indexOf('=') > updateEnvMatch[0].toLowerCase().indexOf('env');
    const siteToken = isEnvFirst ? updateEnvMatch[1] : updateEnvMatch[3];
    const keyToken = isEnvFirst ? updateEnvMatch[2] : updateEnvMatch[1];
    const valueToken = (isEnvFirst ? updateEnvMatch[3] : updateEnvMatch[2]).trim();
    return {
      type: 'tool',
      tool: 'update_site_env',
      args: { name: resolveSiteName(siteToken, sites), key: keyToken.toUpperCase(), value: valueToken }
    };
  }

  const inspectEnvMatch = raw.match(/(?:xem|đọc|doc|kiểm\s*tra|kiem\s*tra|check)\s+(?:file\s+)?\.?env(?:\s+(?:của|cua|cho|site))?\s+([a-zA-Z0-9._-]+)/i);
  if (inspectEnvMatch && inspectEnvMatch[1]) {
    return { type: 'tool', tool: 'inspect_site_env', args: { name: resolveSiteName(inspectEnvMatch[1], sites) } };
  }

  const setPhpMatch1 = raw.match(/(?:đổi|doi|chuyển|chuyen|đặt|dat|set|chỉnh|chinh)\s+php\s+(?:của\s+|cua\s+|cho\s+|site\s+)?([a-zA-Z0-9._-]+)\s+(?:sang|thành|thanh|về|ve|to|=)\s+(.+)$/i);
  if (setPhpMatch1) {
    return {
      type: 'tool',
      tool: 'set_site_php',
      args: {
        name: resolveSiteName(setPhpMatch1[1], sites),
        php: resolvePhpRuntime(setPhpMatch1[2], phpRuntimes)
      }
    };
  }

  const setPhpMatch2 = raw.match(/(?:đổi|doi|chuyển|chuyen|set|gán|gan)\s+(?:site\s+)?([a-zA-Z0-9._-]+)\s+(?:sang|dùng|dung|chạy|chay|về|ve)\s+php\s*(.+)$/i);
  if (setPhpMatch2) {
    return {
      type: 'tool',
      tool: 'set_site_php',
      args: {
        name: resolveSiteName(setPhpMatch2[1], sites),
        php: resolvePhpRuntime(setPhpMatch2[2], phpRuntimes)
      }
    };
  }

  const setPhpMatch3 = raw.match(/(?:đổi|doi|đặt|dat|set|gán|gan|dùng|dung|chạy|chay)\s+php\s*(?:về\s+|ve\s+)?(mặc\s+định|mac\s+dinh|default|[a-zA-Z0-9._-]+)\s+(?:cho|của|cua|với|voi)\s+(?:site\s+)?([a-zA-Z0-9._-]+)$/i);
  if (setPhpMatch3) {
    return {
      type: 'tool',
      tool: 'set_site_php',
      args: {
        name: resolveSiteName(setPhpMatch3[2], sites),
        php: resolvePhpRuntime(setPhpMatch3[1], phpRuntimes)
      }
    };
  }

  const serviceId = extractServiceId(norm);
  if (serviceId) {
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

  const toggleExplicit = raw.match(/^(?:(bật|bat|chạy|chay|khởi\s*động|khoi\s*dong|enable)|(dừng|dung|tắt|tat|stop|disable))\s+site\s+([a-zA-Z0-9._-]+)$/i);
  if (toggleExplicit) {
    return {
      type: 'tool',
      tool: 'toggle_site',
      args: {
        name: resolveSiteName(toggleExplicit[3], sites),
        enabled: Boolean(toggleExplicit[1])
      }
    };
  }

  const toggleShort = raw.match(/^(?:(bật|bat|chạy|chay|enable)|(dừng|dung|tắt|tat|stop|disable))\s+([a-zA-Z0-9._-]+)$/i);
  if (toggleShort) {
    const token = toggleShort[3];
    const resolved = resolveSiteName(token, sites);
    if (sites.some(s => s.name === resolved)) {
      return {
        type: 'tool',
        tool: 'toggle_site',
        args: { name: resolved, enabled: Boolean(toggleShort[1]) }
      };
    }
  }

  const openWebMatch = raw.match(/(?:mở\s*web|mo\s*web|mở\s*trang|mo\s*trang|truy\s*cập|truy\s*cap|open\s*web|open\s*url)\s+(?:site\s+)?([a-zA-Z0-9._-]+)/i);
  if (openWebMatch && openWebMatch[1]) {
    return { type: 'tool', tool: 'open_site_url', args: { name: resolveSiteName(openWebMatch[1], sites) } };
  }

  const openTermMatch = raw.match(/(?:mở\s*terminal|mo\s*terminal|terminal\s*cho|open\s*terminal|cli\s*cho)\s+(?:site\s+)?([a-zA-Z0-9._-]+)/i);
  if (openTermMatch && openTermMatch[1]) {
    return { type: 'tool', tool: 'open_terminal', args: { name: resolveSiteName(openTermMatch[1], sites) } };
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

  if (/(mo site|mo thu muc site)\s+([a-z0-9._-]+)/.test(norm)) {
    const m = norm.match(/(?:mo site|mo thu muc site)\s+([a-z0-9._-]+)/);
    if (m) return { type: 'tool', tool: 'open_site', args: { name: resolveSiteName(m[1], sites) } };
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
        message: 'Để thực thi đa ngôn ngữ, vui lòng nêu rõ mã ngôn ngữ đích và tên CSDL. Ví dụ: "thêm ngôn ngữ en cho nasani_db".'
      };
    }
    return {
      type: 'tool',
      tool: 'multilang_execute',
      args: { database, sourceLang, targetLang }
    };
  }

  const inspectDbMatch = raw.match(/(?:xem\s*bảng|xem\s*bang|liệt\s*kê\s*bảng|liet\s*ke\s*bang|kiểm\s*tra\s*database|kiem\s*tra\s*database|kiểm\s*tra\s*csdl|kiem\s*tra\s*csdl|tables)\s+(?:trong\s+|của\s+|cua\s+|cho\s+)?(?:database\s+|csdl\s+|db\s+)?([a-zA-Z0-9_-]+)/i);
  if (inspectDbMatch && inspectDbMatch[1]) {
    return { type: 'tool', tool: 'inspect_database', args: { name: inspectDbMatch[1] } };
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
    const m = raw.match(/(?:xóa|xoa|drop)\s+(?:database|csdl|db)\s+([a-z0-9_-]+)/i);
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

  return buildSmartFallback(norm);
}

function parseLocalPlan(prompt, context = {}) {
  const raw = String(prompt || '').trim();
  const clauses = raw
    .split(/(?:\s*;\s*|\s+(?:rồi|roi|sau\s*đó|sau\s*do)\s+|\s+(?:và|va)\s+)/i)
    .map(part => part.trim())
    .filter(Boolean)
    .slice(0, 4);

  if (clauses.length >= 2) {
    const parsed = clauses.map(clause => parseLocalIntent(clause, context));
    const allSafeTools = parsed.every(item => {
      if (item.type !== 'tool') return false;
      const meta = TOOL_CATALOG.find(t => t.name === item.tool);
      return meta && !meta.requiresConfirmation;
    });
    if (allSafeTools) {
      return { type: 'plan', steps: parsed };
    }
  }

  return parseLocalIntent(raw, context);
}

function buildOpenAiTools() {
  return TOOL_CATALOG.map(t => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters || { type: 'object', properties: {} }
    }
  }));
}

function buildGeminiTools() {
  return [{
    functionDeclarations: TOOL_CATALOG.map(t => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters || { type: 'object', properties: {} }
    }))
  }];
}

function buildLlmSystemPrompt(contextSummary, includeTextSchema = false) {
  const lines = [
    'Bạn là Trợ lý AI tích hợp trong ứng dụng MyStack (Local Dev Suite).',
    'Hãy sử dụng tool khi cần đọc dữ liệu hệ thống hoặc thực thi thao tác trên MyStack.',
    'Trả lời trực tiếp bằng tiếng Việt ngắn gọn, rõ ràng, không rườm rà (có thể dùng **in đậm** hoặc `code`).'
  ];
  if (includeTextSchema) {
    const toolList = TOOL_CATALOG.map(t => `- ${t.name} ${t.args}: ${t.description}${t.requiresConfirmation ? ' [Cần xác nhận]' : ''}`).join('\n');
    lines.push(
      '',
      'Nếu gọi tool, trả về ĐÚNG MỘT JSON object: {"tool":"<tên_tool>","args":{...},"reply":"<giải thích ngắn>"}',
      'Danh sách tool:',
      toolList
    );
  }
  lines.push('', 'Ngữ cảnh hiện tại của MyStack:', contextSummary);
  return lines.join('\n');
}

function parseToolCandidate(rawJson) {
  try {
    const parsed = JSON.parse(rawJson);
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

function extractJsonToolCall(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  if (candidate.startsWith('{') && candidate.endsWith('}')) {
    const direct = parseToolCandidate(candidate);
    if (direct) return direct;
  }

  for (let start = 0; start < trimmed.length; start += 1) {
    if (trimmed[start] !== '{') continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let end = start; end < trimmed.length; end += 1) {
      const ch = trimmed[end];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\' && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (!inString) {
        if (ch === '{') depth += 1;
        else if (ch === '}') {
          depth -= 1;
          if (depth === 0) {
            const slice = trimmed.slice(start, end + 1);
            if (slice.includes('"tool"')) {
              const found = parseToolCandidate(slice);
              if (found) return found;
            }
            break;
          }
        }
      }
    }
  }
  return null;
}

function buildRequestSignal(externalSignal, timeoutMs = 30000) {
  if (externalSignal?.aborted) {
    throw new Error('Đã dừng xử lý theo yêu cầu.');
  }
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (externalSignal && typeof AbortSignal.any === 'function') {
    return AbortSignal.any([timeoutSignal, externalSignal]);
  }
  return timeoutSignal;
}

async function callGeminiOnce(cfg, messages, systemPrompt, options = {}, useTools = true) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
  const contents = messages.map(item => ({
    role: item.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: String(item.content || '') }]
  }));
  const body = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents,
    generationConfig: { temperature: 0.2 }
  };
  if (useTools) {
    body.tools = buildGeminiTools();
  }
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: buildRequestSignal(options.signal),
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    if (useTools && (res.status === 400 || res.status === 422)) {
      return callGeminiOnce(cfg, messages, buildLlmSystemPrompt(options.contextSummary || '', true), options, false);
    }
    const errText = await res.text();
    throw new Error(`Gemini API lỗi (${res.status}): ${errText.slice(0, 200)}`);
  }
  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const fnPart = parts.find(p => p && p.functionCall);
  const textPart = parts.filter(p => typeof p?.text === 'string').map(p => p.text).join('\n').trim();
  if (fnPart?.functionCall?.name && TOOL_CATALOG.some(t => t.name === fnPart.functionCall.name)) {
    return {
      type: 'tool',
      tool: fnPart.functionCall.name,
      args: fnPart.functionCall.args && typeof fnPart.functionCall.args === 'object' ? fnPart.functionCall.args : {},
      preface: textPart
    };
  }
  return extractJsonToolCall(textPart) || { type: 'reply', message: textPart || 'Không nhận được phản hồi từ Gemini.' };
}

async function callOpenAiOnce(cfg, messages, systemPrompt, options = {}, useTools = true) {
  const url = `${cfg.baseUrl}/chat/completions`;
  const headers = { 'Content-Type': 'application/json' };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
  const body = {
    model: cfg.model,
    messages: [
      { role: 'system', content: systemPrompt },
      ...messages.map(item => ({
        role: item.role === 'assistant' ? 'assistant' : 'user',
        content: String(item.content || '')
      }))
    ],
    temperature: 0.2
  };
  if (useTools) {
    body.tools = buildOpenAiTools();
    body.tool_choice = 'auto';
  }
  const res = await fetch(url, {
    method: 'POST',
    headers,
    signal: buildRequestSignal(options.signal),
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    if (useTools && (res.status === 400 || res.status === 422)) {
      return callOpenAiOnce(cfg, messages, buildLlmSystemPrompt(options.contextSummary || '', true), options, false);
    }
    const errText = await res.text();
    throw new Error(`OpenAI API lỗi (${res.status}): ${errText.slice(0, 200)}`);
  }
  const data = await res.json();
  const msg = data?.choices?.[0]?.message || {};
  const textPart = typeof msg.content === 'string' ? msg.content.trim() : '';
  if (Array.isArray(msg.tool_calls) && msg.tool_calls.length) {
    const fn = msg.tool_calls[0]?.function;
    if (fn?.name && TOOL_CATALOG.some(t => t.name === fn.name)) {
      let args = {};
      try {
        args = typeof fn.arguments === 'string' ? JSON.parse(fn.arguments || '{}') : (fn.arguments || {});
      } catch {}
      return {
        type: 'tool',
        tool: fn.name,
        args: args && typeof args === 'object' ? args : {},
        preface: textPart
      };
    }
  }
  return extractJsonToolCall(textPart) || { type: 'reply', message: textPart || 'Không nhận được phản hồi từ OpenAI.' };
}

async function callRemoteLlmOnce(cfg, messages, systemPrompt, options = {}) {
  try {
    if (cfg.provider === 'gemini') {
      return await callGeminiOnce(cfg, messages, systemPrompt, options, options.useTools !== false);
    }
    if (cfg.provider === 'openai') {
      return await callOpenAiOnce(cfg, messages, systemPrompt, options, options.useTools !== false);
    }
  } catch (error) {
    if (options.signal?.aborted || error?.name === 'AbortError') {
      throw new Error('Đã dừng xử lý theo yêu cầu.');
    }
    throw error;
  }
  return parseLocalIntent(messages[messages.length - 1]?.content || '');
}

async function callRemoteLlm(cfg, prompt, history = [], contextSummary = '', options = {}) {
  const systemPrompt = buildLlmSystemPrompt(redactSecrets(contextSummary));
  const messages = [
    ...history.slice(-6).map(item => ({
      role: item.role === 'assistant' ? 'assistant' : 'user',
      content: redactSecrets(String(item.content || ''))
    })),
    { role: 'user', content: redactSecrets(prompt) }
  ];
  return callRemoteLlmOnce(cfg, messages, systemPrompt, { ...options, contextSummary: redactSecrets(contextSummary) });
}

async function runRemoteAgent(cfg, prompt, history = [], contextSummary = '', executeTool, options = {}) {
  const safeContext = redactSecrets(contextSummary);
  const systemPrompt = buildLlmSystemPrompt(safeContext);
  const messages = [
    ...history.slice(-8).map(item => ({
      role: item.role === 'assistant' ? 'assistant' : 'user',
      content: redactSecrets(String(item.content || ''))
    })),
    { role: 'user', content: redactSecrets(prompt) }
  ];
  const toolsUsed = [];
  let lastExec = null;

  for (let step = 0; step < 3; step += 1) {
    if (options.signal?.aborted) throw new Error('Đã dừng xử lý theo yêu cầu.');
    options.onProgress?.({ stage: 'thinking', step: step + 1 });
    const decision = await callRemoteLlmOnce(cfg, messages, systemPrompt, { signal: options.signal, contextSummary });
    if (decision.type === 'reply') {
      return {
        type: 'reply',
        tool: toolsUsed.join(' → '),
        message: decision.message,
        suggestions: lastExec?.suggestions || []
      };
    }

    if (options.signal?.aborted) throw new Error('Đã dừng xử lý theo yêu cầu.');
    options.onProgress?.({ stage: 'tool', tool: decision.tool });
    const execRes = await executeTool(decision.tool, decision.args, false);
    if (execRes.type === 'confirm') {
      if (decision.preface && execRes.message) {
        execRes.message = `${decision.preface}\n\n${execRes.message}`;
      }
      return execRes;
    }

    toolsUsed.push(decision.tool);
    lastExec = execRes;
    const toolMeta = TOOL_CATALOG.find(t => t.name === decision.tool);
    if (!toolMeta?.readOnly || execRes.uiAction) {
      if (decision.preface && execRes.message) {
        execRes.message = `${decision.preface}\n\n${execRes.message}`;
      }
      execRes.tool = toolsUsed.join(' → ');
      return execRes;
    }

    messages.push({
      role: 'assistant',
      content: JSON.stringify({ tool: decision.tool, args: decision.args, reply: decision.preface || '' })
    });
    messages.push({
      role: 'user',
      content: `[Kết quả từ tool ${decision.tool}]:\n${execRes.message}\n\nHãy tóm tắt ngắn gọn kết quả trên bằng tiếng Việt hoặc gọi tool tiếp theo nếu cần.`
    });
  }

  return lastExec
    ? { ...lastExec, tool: toolsUsed.join(' → ') }
    : { type: 'reply', message: 'Không thể hoàn tất phân tích từ LLM.' };
}

async function testLlmConfig(rawCfg = {}) {
  const cfg = validateAiConfig(rawCfg);
  if (cfg.provider === 'local') {
    return { provider: 'local', model: 'offline-engine', latencyMs: 0, reply: 'Offline Engine luôn sẵn sàng.' };
  }
  if (!canUseRemoteLlm(cfg)) {
    throw new Error('Vui lòng nhập API Key (hoặc dùng http://localhost cho Ollama/LM Studio).');
  }
  const started = Date.now();
  const res = await callRemoteLlmOnce(
    cfg,
    [{ role: 'user', content: 'Trả lời ngắn gọn: OK' }],
    'Bạn là trình kiểm tra kết nối. Chỉ trả lời "OK".',
    { useTools: false }
  );
  return {
    provider: cfg.provider,
    model: cfg.model,
    latencyMs: Date.now() - started,
    reply: res.message || 'OK'
  };
}

module.exports = {
  AI_DEFAULTS,
  TOOL_CATALOG,
  SLASH_COMMANDS,
  validateAiConfig,
  canUseRemoteLlm,
  loadAiConfig,
  saveAiConfig,
  maskAiConfig,
  normalizeText,
  resolveSiteName,
  resolvePhpRuntime,
  parseLocalIntent,
  parseLocalPlan,
  redactSecrets,
  buildOpenAiTools,
  buildGeminiTools,
  extractJsonToolCall,
  callRemoteLlm,
  runRemoteAgent,
  testLlmConfig
};
