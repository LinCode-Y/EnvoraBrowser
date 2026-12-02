const fs = require('node:fs');
const path = require('node:path');
const localFontPolicy = path.join(__dirname, 'font-policy-windows.json');
// electron-builder keeps extraResources outside app.asar. Both the packaged
// manager and PowerShell launcher read that same policy file.
const windowsFontPolicy = require(fs.existsSync(localFontPolicy)
  ? localFontPolicy
  : path.join(process.resourcesPath, 'launcher', 'font-policy-windows.json'));

function applyDefaultFontPolicy(config) {
  // An explicit fonts value (including null for native behavior) is an override.
  // Do not infer installed software or randomize fonts per launch.
  if (Object.prototype.hasOwnProperty.call(config, 'fonts')) return;
  config.fonts = {
    allowlist: [...windowsFontPolicy.allowlist],
    emojiFont: windowsFontPolicy.emojiFont,
  };
}

function applyDefaultMediaPolicy(config) {
  if (!Object.prototype.hasOwnProperty.call(config, 'mediaDevices')) {
    config.mediaDevices = { maskLabels: true };
  }
}

function applyDefaultHardwarePrivacy(config) {
  if (!Object.prototype.hasOwnProperty.call(config, 'hardwarePrivacy')) {
    config.hardwarePrivacy = { reduceGpuDiagnostics: true, maskScreenLabels: true, standardizeDisplayColors: true };
  } else if (config.hardwarePrivacy?.reduceGpuDiagnostics === true &&
             config.hardwarePrivacy?.maskScreenLabels === true &&
             !Object.prototype.hasOwnProperty.call(config.hardwarePrivacy, 'standardizeDisplayColors')) {
    // Migrate the previous default privacy policy; preserve native/partial
    // policies and an explicit color-output choice.
    config.hardwarePrivacy.standardizeDisplayColors = true;
  }
}

function voicesForProfile(locale, seed) {
  const pools = {
    'en-US': ['Microsoft David - English (United States)', 'Microsoft Zira - English (United States)', 'Microsoft Mark - English (United States)'],
    'en-GB': ['Microsoft George - English (United Kingdom)', 'Microsoft Hazel - English (United Kingdom)', 'Microsoft Susan - English (United Kingdom)'],
    'fr-FR': ['Microsoft Hortense - French (France)', 'Microsoft Paul - French (France)'],
    'de-DE': ['Microsoft Katja - German (Germany)', 'Microsoft Stefan - German (Germany)'],
    'es-ES': ['Microsoft Helena - Spanish (Spain)', 'Microsoft Pablo - Spanish (Spain)'],
    'it-IT': ['Microsoft Elsa - Italian (Italy)', 'Microsoft Cosimo - Italian (Italy)'],
    'pt-BR': ['Microsoft Maria - Portuguese (Brazil)', 'Microsoft Daniel - Portuguese (Brazil)'],
    'ja-JP': ['Microsoft Ayumi - Japanese (Japan)', 'Microsoft Haruka - Japanese (Japan)'],
    'ko-KR': ['Microsoft Heami - Korean (Korea)'],
    'zh-CN': ['Microsoft Huihui - Chinese (Simplified, PRC)', 'Microsoft Kangkang - Chinese (Simplified, PRC)'],
    'zh-HK': ['Microsoft Tracy - Chinese (Traditional, Hong Kong SAR)'],
    'zh-TW': ['Microsoft Hanhan - Chinese (Traditional, Taiwan)'],
    'ru-RU': ['Microsoft Irina - Russian (Russia)', 'Microsoft Pavel - Russian (Russia)']
  };
  const names = pools[locale] || [`Microsoft ${locale} Voice`];
  const selector = Number.parseInt(String(seed || '').slice(0, 8), 16) || 0;
  const name = names[selector % names.length];
  return [{ name, lang: locale, voiceUri: name, localService: true, default: true }];
}

function systemFontForLocale(language) {
  const parts = String(language || '').trim().replace(/_/g, '-').toLowerCase().split('-');
  if (parts[0] === 'zh') {
    // An explicit BCP 47 script takes precedence over the region.
    const script = parts.find(part => part === 'hans' || part === 'hant');
    const traditional = script ? script === 'hant' : parts.some(part => ['tw', 'hk', 'mo'].includes(part));
    return traditional ? 'Microsoft JhengHei UI' : 'Microsoft YaHei UI';
  }
  if (parts[0] === 'ja') return 'Yu Gothic UI';
  if (parts[0] === 'ko') return 'Malgun Gothic';
  return 'Segoe UI';
}

function shouldAutofillLocale(config, row) {
  return (config?.localeMode || row?.localeMode || 'auto') === 'auto';
}

function normalizeHardwareConcurrency(value) {
  return value;
}

const VALIDATED_GTX_1050_RENDERER =
  'ANGLE (NVIDIA, NVIDIA GeForce GTX 1050 (0x00001C81) Direct3D11 vs_5_0 ps_5_0, D3D11)';
const TEMPORARY_GTX_1050_TI_RENDERER =
  'ANGLE (NVIDIA, NVIDIA GeForce GTX 1050 Ti (0x00001C8C) Direct3D11 vs_5_0 ps_5_0, D3D11)';
const RETIRED_GTX_1050_RENDERER =
  'ANGLE (NVIDIA, NVIDIA GeForce GTX 1050 (0x00001C8D) Direct3D11 vs_5_0 ps_5_0, D3D11)';
const TRANSIENT_GTX_1050_RENDERERS = [
  'ANGLE (NVIDIA, NVIDIA GeForce GTX 1050 (0x00001C91) Direct3D11 vs_5_0 ps_5_0, D3D11)',
  'ANGLE (NVIDIA, NVIDIA GeForce GTX 1050 (0x00001C92) Direct3D11 vs_5_0 ps_5_0, D3D11)',
];
const LEGACY_UHD_630_RENDERER =
  'ANGLE (Intel, Intel(R) UHD Graphics 630 (0x00003E92) Direct3D11 vs_5_0 ps_5_0, D3D11)';
const VALIDATED_UHD_630_RENDERER =
  'ANGLE (Intel, Intel(R) UHD Graphics 630 (0x00003E92) Direct3D11 vs_5_0 ps_5_0, D3D11-27.20.100.8681)';

function gtx1050RendererForSeed(seed) {
  return VALIDATED_GTX_1050_RENDERER;
}

function normalizeLegacyGraphicsProfile(config) {
  if (!config?.webgl) return false;
  if ([TEMPORARY_GTX_1050_TI_RENDERER, RETIRED_GTX_1050_RENDERER, ...TRANSIENT_GTX_1050_RENDERERS]
    .includes(config.webgl.unmaskedRenderer)) {
    config.webgl.unmaskedVendor = 'Google Inc. (NVIDIA)';
    config.webgl.unmaskedRenderer = gtx1050RendererForSeed(config.seed);
    config.webgpu = { vendor: 'nvidia', architecture: 'pascal' };
    return true;
  }
  if (config.webgl.unmaskedRenderer === LEGACY_UHD_630_RENDERER) {
    config.webgl.unmaskedVendor = 'Google Inc. (Intel)';
    config.webgl.unmaskedRenderer = VALIDATED_UHD_630_RENDERER;
    config.webgpu = { vendor: 'intel', architecture: 'gen-9' };
    return true;
  }
  return false;
}

function chromiumBrandVersionLists(fullVersion) {
  const normalizedFullVersion = String(fullVersion || '').trim();
  const majorVersion = normalizedFullVersion.split('.')[0];
  const seed = Number.parseInt(majorVersion, 10);
  if (!Number.isInteger(seed) || seed < 0) return null;

  // Match components/embedder_support/user_agent_utils.cc exactly. Chromium
  // derives both GREASE punctuation/version and the unbranded two-entry order
  // from the reported major version. A fixed order is therefore inconsistent
  // as soon as the claimed major changes.
  const greaseChars = [' ', '(', ':', '-', '.', '/', ')', ';', '=', '?', '_'];
  const greaseVersions = ['8', '99', '24'];
  const greaseBrand = `Not${greaseChars[seed % greaseChars.length]}A${greaseChars[(seed + 1) % greaseChars.length]}Brand`;
  const greaseVersion = greaseVersions[seed % greaseVersions.length];
  const order = [seed % 2, (seed + 1) % 2];

  function shuffled(version, grease) {
    const source = [
      { brand: greaseBrand, version: grease },
      { brand: 'Chromium', version },
    ];
    const result = new Array(source.length);
    source.forEach((entry, index) => { result[order[index]] = entry; });
    return result;
  }

  return {
    brands: shuffled(majorVersion, greaseVersion),
    fullVersionList: shuffled(normalizedFullVersion, `${greaseVersion}.0.0.0`),
  };
}

function chromiumReducedVersion(fullVersion) {
  const majorVersion = String(fullVersion || '').trim().split('.')[0];
  const major = Number.parseInt(majorVersion, 10);
  if (!Number.isInteger(major) || major < 0) return '';
  return `${major}.0.0.0`;
}

function chromiumDesktopUserAgent(fullVersion) {
  const reducedVersion = chromiumReducedVersion(fullVersion);
  if (!reducedVersion) return '';
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${reducedVersion} Safari/537.36`;
}

module.exports = {
  applyDefaultHardwarePrivacy,
  applyDefaultMediaPolicy,
  applyDefaultFontPolicy,
  chromiumBrandVersionLists,
  chromiumDesktopUserAgent,
  chromiumReducedVersion,
  gtx1050RendererForSeed,
  normalizeLegacyGraphicsProfile,
  normalizeHardwareConcurrency,
  shouldAutofillLocale,
  systemFontForLocale,
  voicesForProfile,
};
