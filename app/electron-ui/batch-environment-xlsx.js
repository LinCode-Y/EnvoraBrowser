const fs = require('fs');
const path = require('path');
const XLSX = require('@e965/xlsx');

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_ENVIRONMENTS = 100;

const HEADER_FIELDS = new Map([
  ['环境名称', 'name'],
  ['名称', 'name'],
  ['所属分组', 'group'],
  ['分组', 'group'],
  ['代理', 'proxy'],
  ['代理类型', 'proxyScheme'],
  ['代理信息', 'proxyAddress'],
  ['启动页', 'startUrl'],
  ['启动网址', 'startUrl'],
  ['备注', 'notes'],
  ['标签', 'tags'],
  ['浏览器内核', 'kernel'],
  ['内核', 'kernel'],
  ['User-Agent', 'userAgent'],
  ['UA', 'userAgent'],
  ['语言', 'localeOverride'],
  ['时区', 'timezoneOverride'],
  ['WebRTC', 'webRtcMode'],
  ['Canvas保护', 'canvasMode'],
  ['音频隔离', 'audioIsolation'],
  ['端口扫描保护', 'portScanProtection'],
  ['本地分辨率', 'nativeResolution'],
  ['保留会话', 'preserveSession'],
  ['WebGL厂商', 'vendor'],
  ['WebGL型号', 'model'],
  ['CPU线程', 'cpuThreads'],
  ['内存GB', 'memoryGB'],
  ['环境Cookie', 'environmentCookies'],
  ['平台名称', 'accountPlatformName'],
  ['平台地址', 'accountUrl'],
  ['用户账号', 'accountUsername'],
  ['用户密码', 'accountPassword'],
  ['账号配置JSON', 'accounts'],
]);

function resolvedCellValue(value) {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== 'object') return value;
  if (Object.prototype.hasOwnProperty.call(value, 'result')) {
    return resolvedCellValue(value.result);
  }
  if (Array.isArray(value.richText)) {
    return value.richText.map(part => String(part?.text || '')).join('');
  }
  if (Object.prototype.hasOwnProperty.call(value, 'text')) return value.text;
  if (Object.prototype.hasOwnProperty.call(value, 'hyperlink')) return value.hyperlink;
  return String(value);
}

function normalizedText(value) {
  return String(resolvedCellValue(value) ?? '').trim();
}

function normalizeHeader(value) {
  const text = normalizedText(value).replace(/\s+/g, '');
  if (/^user-?agent$/i.test(text)) return 'User-Agent';
  if (/^webrtc$/i.test(text)) return 'WebRTC';
  if (/^webgl厂商$/i.test(text)) return 'WebGL厂商';
  if (/^webgl型号$/i.test(text)) return 'WebGL型号';
  if (/^cpu线程$/i.test(text)) return 'CPU线程';
  if (/^内存gb$/i.test(text)) return '内存GB';
  return text;
}

function findHeader(workbook) {
  const candidates = [
    '环境配置',
    ...workbook.SheetNames.filter(name => name !== '环境配置'),
  ].filter(name => workbook.Sheets[name]);

  for (const sheetName of candidates) {
    const worksheet = workbook.Sheets[sheetName];
    const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1:A1');
    const lastCandidateRow = Math.min(range.e.r, 9);
    for (let rowIndex = range.s.r; rowIndex <= lastCandidateRow; rowIndex += 1) {
      const columns = new Map();
      for (let columnIndex = range.s.c; columnIndex <= range.e.c; columnIndex += 1) {
        const cell = worksheet[XLSX.utils.encode_cell({ r: rowIndex, c: columnIndex })];
        const field = HEADER_FIELDS.get(normalizeHeader(cell?.v));
        if (field && !columns.has(field)) columns.set(field, columnIndex);
      }
      if (columns.has('name') && columns.size >= 3) {
        return { worksheet, sheetName, rowIndex, range, columns };
      }
    }
  }
  throw new Error('没有找到“环境配置”表头，请使用下载的 Excel 模板填写。');
}

function normalizeChoice(field, value) {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  const lowered = text.toLowerCase();
  if (['kernel', 'userAgent'].includes(field) && ['auto', '默认', '默认值'].includes(lowered)) {
    return '';
  }
  if (field === 'webRtcMode') {
    return ({ 禁用: 'disable', 关闭: 'disable', 仅代理: 'proxy_only', 代理: 'proxy_only', 默认: 'default' })[text] || lowered;
  }
  if (['canvasMode', 'audioIsolation', 'portScanProtection'].includes(field)) {
    return ({ 自动: 'auto', 开启: 'on', 启用: 'on', 关闭: 'off', 禁用: 'off' })[text] || lowered;
  }
  if (field === 'vendor') {
    return ({ 随机: 'random', 真实: 'real', 英特尔: 'intel', 英伟达: 'nvidia' })[text] || lowered;
  }
  return text;
}

function parseAccounts(value, rowNumber) {
  const text = normalizedText(value);
  if (!text) return [];
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`Excel 第 ${rowNumber} 行的“账号配置JSON”格式不正确。`);
  }
  if (!Array.isArray(parsed)) {
    throw new Error(`Excel 第 ${rowNumber} 行的“账号配置JSON”必须是数组。`);
  }
  return parsed;
}

function splitAccountValues(value) {
  const text = normalizedText(value);
  if (!text) return [];
  return text.split(/[,，]/).map(item => item.trim());
}

function rowConfig(worksheet, rowIndex, columns) {
  const config = {};
  let proxyScheme = '';
  let proxyAddress = '';
  const account = {};
  for (const [field, columnIndex] of columns.entries()) {
    const cell = worksheet[XLSX.utils.encode_cell({ r: rowIndex, c: columnIndex })];
    const value = resolvedCellValue(cell?.v);
    if (field === 'accounts') {
      if (normalizedText(value)) config.accounts = parseAccounts(value, rowIndex + 1);
      continue;
    }
    if (field === 'proxyScheme') {
      proxyScheme = normalizedText(value);
      continue;
    }
    if (field === 'proxyAddress') {
      proxyAddress = normalizedText(value);
      continue;
    }
    if (field === 'accountPlatformName' || field === 'accountUrl' || field === 'accountUsername' || field === 'accountPassword') {
      account[field] = normalizedText(value);
      continue;
    }
    if (value == null || (typeof value === 'string' && !value.trim())) continue;
    config[field] = normalizeChoice(field, typeof value === 'string' ? value.trim() : value);
  }
  if (proxyAddress) {
    const [host, portText, username = '', ...passwordParts] = proxyAddress.split(':');
    const port = Number(portText);
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error(`Excel 第 ${rowIndex + 1} 行的“代理信息”格式不正确，请填写 IP:端口:账号:密码。`);
    }
    const scheme = String(proxyScheme || 'HTTP').trim().toLowerCase();
    config.proxy = {
      type: ['s5', 'socks5'].includes(scheme) ? 'socks5' : (scheme === 'https' ? 'https' : 'http'),
      host,
      port,
      username,
      password: passwordParts.join(':'),
    };
  }
  if (Object.values(account).some(Boolean)) {
    const platformNames = splitAccountValues(account.accountPlatformName);
    const urls = splitAccountValues(account.accountUrl);
    const usernames = splitAccountValues(account.accountUsername);
    const passwords = splitAccountValues(account.accountPassword);
    const accountCount = Math.max(platformNames.length, urls.length, usernames.length, passwords.length);
    config.accounts = Array.from({ length: accountCount }, (_, index) => ({
      platformName: platformNames[index] || '',
      accountName: platformNames[index] || '',
      accountUrl: urls[index] || '',
      accountUsername: usernames[index] || '',
      accountPassword: passwords[index] || '',
    })).filter(item => Object.values(item).some(Boolean));
  }
  return config;
}

function isInstructionText(value) {
  return /^(?:必填|选填)[，,、；;：:\s]/.test(normalizedText(value));
}

async function parseBatchEnvironmentWorkbook(filePath, options = {}) {
  const resolvedPath = path.resolve(String(filePath || ''));
  if (path.extname(resolvedPath).toLowerCase() !== '.xlsx') {
    throw new Error('请选择 .xlsx 格式的 Excel 文件。');
  }
  let stat;
  try {
    stat = fs.statSync(resolvedPath);
  } catch {
    throw new Error('Excel 文件不存在或已被移动。');
  }
  if (!stat.isFile()) throw new Error('请选择一个 Excel 文件。');
  if (stat.size > (options.maxFileBytes || MAX_FILE_BYTES)) {
    throw new Error('Excel 文件不能超过 10 MB。');
  }

  let workbook;
  try {
    workbook = XLSX.readFile(resolvedPath, { cellDates: true });
  } catch {
    throw new Error('无法读取该 Excel 文件，请确认文件未损坏并且以 .xlsx 格式保存。');
  }
  const { worksheet, sheetName, rowIndex: headerRowIndex, range, columns } = findHeader(workbook);
  const rows = [];
  const maxItems = options.maxItems || MAX_ENVIRONMENTS;
  for (let rowIndex = headerRowIndex + 1; rowIndex <= range.e.r; rowIndex += 1) {
    const nameColumn = columns.get('name');
    const nameCell = worksheet[XLSX.utils.encode_cell({ r: rowIndex, c: nameColumn })];
    if (isInstructionText(nameCell?.v)) continue;
    const config = rowConfig(worksheet, rowIndex, columns);
    if (!Object.keys(config).length) continue;
    if (rows.length >= maxItems) {
      throw new Error(`单次最多识别 ${maxItems} 个环境，请拆分为多个 Excel 文件。`);
    }
    rows.push(config);
  }
  return {
    fileName: path.basename(resolvedPath),
    sheetName,
    rows,
    total: rows.length,
  };
}

module.exports = {
  HEADER_FIELDS,
  MAX_ENVIRONMENTS,
  splitAccountValues,
  parseBatchEnvironmentWorkbook,
};
