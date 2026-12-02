'use strict';

const ExcelJS = require('exceljs');
const { parseEnvironmentCookies } = require('./cookie-parser');

const EXPORT_HEADERS = [
  '环境名称', '所属分组', '代理类型', '代理信息', '启动页', '备注',
  '标签', '环境Cookie', '平台名称', '平台地址', '用户账号', '用户密码',
];
const EXPORT_INSTRUCTIONS = [
  '必填，最多 60 字；\n如：环境1', '选填，填写已有分组名称或 ID；\n如：第一组',
  '选填，下拉选择 HTTP、HTTPS 或 SOCKS5；\n不使用代理可留空', '使用代理时填写；\n格式：IP:端口:账号:密码',
  '选填，浏览器启动后打开的网址；\n如：https://example.com', '选填，最多 2000 字；\n用于记录环境用途',
  '选填，多个标签用逗号分隔；\n如：批量,美国', '选填，支持 JSON 或 Netscape Cookie；\n不用时留空',
  '选填，多个账号用逗号分隔；\n各账号按列顺序对应', '选填，多个地址用逗号分隔；\n各账号按列顺序对应',
  '选填，多个账号用逗号分隔；\n各账号按列顺序对应', '选填，多个密码用逗号分隔；\n各账号按列顺序对应',
];
const EXPORT_COLUMN_WIDTHS = [28, 28.375, 34.25, 23.25, 27.375, 16.875, 23.375, 33.75, 28.5, 27.125, 20.5, 20.375];
const EXCEL_CELL_LIMIT = 32000;
const HEADER_STYLE = {
  font: { name: 'Microsoft YaHei', sz: 12, bold: true, color: { rgb: '26364D' } },
  alignment: { horizontal: 'center', vertical: 'center' },
};
const INSTRUCTION_STYLE = {
  font: { name: 'Microsoft YaHei', sz: 11, color: { rgb: '374151' } },
  alignment: { horizontal: 'left', vertical: 'center', wrapText: true },
};
const DATA_STYLE = {
  font: { name: 'Microsoft YaHei', sz: 11, color: { rgb: '374151' } },
  alignment: { horizontal: 'left', vertical: 'center' },
};

function accountHost(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  try { return new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`).hostname.replace(/^www\./i, '').toLowerCase(); }
  catch { return ''; }
}

function cookieHost(cookie) {
  const source = String(cookie?.domain || cookie?.url || '').trim();
  if (!source) return '';
  try {
    const host = source.includes('://') ? new URL(source).hostname : source;
    return host.replace(/^\./, '').replace(/^www\./i, '').toLowerCase();
  } catch { return source.replace(/^\./, '').replace(/^www\./i, '').toLowerCase(); }
}

function domainMatches(cookie, hosts) {
  const domain = cookieHost(cookie);
  return Boolean(domain) && hosts.some(host => domain === host || domain.endsWith(`.${host}`) || host.endsWith(`.${domain}`));
}

function boundedCookieJson(cookies, limit = EXCEL_CELL_LIMIT) {
  const included = [];
  let serialized = '[]';
  for (const cookie of cookies) {
    const next = JSON.stringify([...included, cookie]);
    if (next.length > limit) continue;
    included.push(cookie);
    serialized = next;
  }
  return { text: serialized, exported: included.length, omitted: Math.max(0, cookies.length - included.length) };
}

function environmentExportRecord(row, config, groupName = '') {
  const accounts = Array.isArray(row.accounts) && row.accounts.length ? row.accounts : [row];
  const account = accounts.find(item => item?.accountUrl || item?.platformName || item?.accountUsername) || {};
  const hosts = [...new Set(accounts.map(item => accountHost(item?.accountUrl)).filter(Boolean))];
  const cookieSources = [row.environmentCookies, ...accounts.map(item => item?.accountCookies)];
  const cookies = cookieSources.flatMap((source, index) => parseEnvironmentCookies(source, accounts[index - 1]?.accountUrl || account.accountUrl || ''));
  const filteredCookies = hosts.length ? cookies.filter(cookie => domainMatches(cookie, hosts)) : [];
  const cookieResult = boundedCookieJson(filteredCookies);
  const proxy = config?.proxy || {};
  const proxyEnabled = proxy.enabled !== false && proxy.host && proxy.port;
  const proxyType = String(proxy.scheme || proxy.type || 'http').toLowerCase();
  const normalizedProxyType = proxyType === 'socks5' ? 'SOCKS5' : (proxyType === 'https' ? 'HTTPS' : 'HTTP');
  return {
    values: [
      row.name || '', groupName || '未分组', proxyEnabled ? normalizedProxyType : '',
      proxyEnabled ? [proxy.host, proxy.port, proxy.username || '', proxy.password || ''].join(':') : '',
      row.startUrl || '', row.notes || '', Array.isArray(row.tags) ? row.tags.join(';') : String(row.tags || ''),
      cookieResult.text === '[]' ? '' : cookieResult.text,
      accounts.map(item => item?.platformName || item?.accountName || '').join(','),
      accounts.map(item => item?.accountUrl || '').join(','),
      accounts.map(item => item?.accountUsername || '').join(','),
      accounts.map(item => item?.accountPassword || '').join(','),
    ],
    cookieResult,
  };
}

async function writeRecordsToTemplate(templatePath, destination, records) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Envora';
  workbook.created = new Date();
  const sheet = workbook.addWorksheet('环境配置', { views: [{ showGridLines: true }] });
  sheet.columns = EXPORT_COLUMN_WIDTHS.map((width, index) => ({ key: `column${index + 1}`, width }));
  sheet.addRow(EXPORT_HEADERS);
  sheet.addRow(EXPORT_INSTRUCTIONS);
  const rows = records.length ? records.map(item => item.values) : [[]];
  sheet.getRow(1).height = 24;
  sheet.getRow(2).height = 70;
  for (let column = 1; column <= EXPORT_HEADERS.length; column += 1) {
    Object.assign(sheet.getRow(1).getCell(column), { font: HEADER_STYLE.font, alignment: HEADER_STYLE.alignment });
    Object.assign(sheet.getRow(2).getCell(column), { font: INSTRUCTION_STYLE.font, alignment: INSTRUCTION_STYLE.alignment });
  }
  for (const values of rows) {
    const row = sheet.addRow(values);
    row.height = 24;
    row.eachCell({ includeEmpty: true }, cell => {
      cell.font = DATA_STYLE.font;
      cell.alignment = DATA_STYLE.alignment;
      cell.border = {};
      cell.fill = { type: 'pattern', pattern: 'none' };
    });
  }
  for (let row = 3; row <= Math.max(102, records.length + 2); row += 1) {
    sheet.getCell(row, 3).dataValidation = {
      type: 'list', allowBlank: true, formulae: ['"HTTP,HTTPS,SOCKS5"'],
    };
  }
  await workbook.xlsx.writeFile(destination, { useStyles: true, useSharedStrings: true });
}

module.exports = { EXPORT_HEADERS, accountHost, boundedCookieJson, domainMatches, environmentExportRecord, writeRecordsToTemplate };
