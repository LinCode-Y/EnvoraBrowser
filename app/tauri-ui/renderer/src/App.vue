<script setup>
import { t, uiLanguage } from "./i18n.mjs";
import bundledKernel from "../../bundled-kernel.json";
import { ChromeFilled as EnvironmentBrowserIcon } from "@element-plus/icons-vue";
import { ClipboardPaste, FolderPen, FolderPlus, LockKeyhole, NotebookPen, PanelTop, PenLine, Shuffle, Tags, Trash2, UserRoundPlus } from "@lucide/vue";
import EnvoraProxyConfig from "./components/EnvoraProxyConfig.vue";
import EnvoraIpAddress from "./components/EnvoraIpAddress.vue";
import { countryCode, countryFlagUrl } from "./country-flags.mjs";
import EnvoraAccountTotp from "./components/EnvoraAccountTotp.vue";
import { parseTotpInput } from "./totp.mjs";
import chatgptIcon from "../../assets/platform-chatgpt.ico?inline";
import { builtInAccountIcon, savedAccountIcon } from "./account-icons.mjs";
import { Terminal as ApiTerminal, FileCode2 as ApiFileCode, SquareCode as ApiSquareCode, Globe as ApiGlobe, Database as ApiDatabase, UserRound as ApiUser, UsersRound as ApiUsers, CodeXml as ApiCode, Link as ApiLink, Copy as ApiCopy, ClipboardList as ApiClipboard, Inbox as ApiInbox, ChevronDown as ApiDown } from "@lucide/vue";
import EnvoraDialog from "./components/EnvoraDialog.vue";
import EnvoraBindingDialog from "./components/EnvoraBindingDialog.vue";
import EnvoraBatchLaunch from "./components/EnvoraBatchLaunch.vue";
import EnvoraEditorDialog from "./components/EnvoraEditorDialog.vue";
import EnvoraSyncSetupDialog from "./components/EnvoraSyncSetupDialog.vue";
import { Monitor as SectionMonitor, Network as SectionNetwork, ContactRound as SectionContact, Fingerprint as SectionFingerprint, SlidersHorizontal as SectionSliders } from "@lucide/vue";
import { tableCopy } from "./envora-copy";
import { confirmAction, promptAction } from "./confirm-action";
import NavGrid from "./components/EnvoraEnvironmentIcon.vue";
import EnvoraWindowSyncIcon from "./components/EnvoraWindowSyncIcon.vue";
import EnvoraTitlebar from "./components/EnvoraTitlebar.vue";
import EnvoraUpdateButton from "./components/EnvoraUpdateButton.vue";
import EnvoraUpdatePanel from "./components/EnvoraUpdatePanel.vue";
import { useAppUpdates } from "./use-app-updates";
import EnvoraSidebar from "./components/EnvoraSidebar.vue";
import EnvoraPageHeader from "./components/EnvoraPageHeader.vue";
import EnvoraDataTable from "./components/EnvoraDataTable.vue";
import EnvoraSelectionColumn from "./components/EnvoraSelectionColumn.vue";
import EnvoraPagination from "./components/EnvoraPagination.vue";
import EnvoraFilterField from "./components/EnvoraFilterField.vue";
import EnvoraFilterSelect from "./components/EnvoraFilterSelect.vue";
import EnvoraGroupDropdown from "./components/EnvoraGroupDropdown.vue";
import { featureRegistry } from "./feature-catalog.mjs";
import { collectFilteredSelection } from './filtered-selection.mjs';
import EnvoraToolbar from "./components/EnvoraToolbar.vue";
import EnvoraCommandPalette from "./components/EnvoraCommandPalette.vue";
import {
  Folder as NavFolder,
  Connection as NavConnection,
  Cpu as NavCpu,
  Box as NavBox,
  Switch as NavSwitch,
  DataLine as NavApi,
  User as NavUser,
  Delete as NavDelete,
} from "@element-plus/icons-vue";
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  provide,
  reactive,
  ref,
  watch,
} from "vue";
import { ElMessage, cleanIpcError } from "./envora-message";
import EnvoraSettingsDialog from "./components/EnvoraSettingsDialog.vue";
import { parseBatchEnvironmentLines } from "./batch-environment.mjs";
import {
  Refresh,
  Monitor,
  Setting,
  Search,
  Key,
  Connection,
  User,
  Notebook,
  FolderOpened,
  ArrowDown,
  ArrowUp,
  Delete,
  Download,
  Upload,
  Edit,
  Plus,
  Star,
  StarFilled,
  VideoPlay,
  SwitchButton,
} from "@element-plus/icons-vue";
const page = ref("list"),
  loading = ref(false),
  checking = ref(false),
  envs = ref([]),
  query = ref("");
const ipQuery = ref("");
const accountQuery = ref("");
const groupFilter = ref("__all__");
const isEnvironmentPage = computed(() => ["list", "favorites"].includes(page.value));
const favoriteBusyIds = reactive(new Set());
const environmentLoading = ref(true);
const environmentLoadError = ref("");
let environmentLoadGeneration = 0;
function environmentRequestScope() {
  return page.value;
}
async function toggleEnvironmentFavorite(row) {
  if (favoriteBusyIds.has(row.id)) return;
  const scope = environmentRequestScope();
  favoriteBusyIds.add(row.id);
  try {
    const result = await window.kernel.setEnvironmentFavorite({ id: row.id, favorite: !row.isFavorite });
    if (scope !== environmentRequestScope()) return;
    row.isFavorite = result.isFavorite;
    if (page.value === "favorites" && !result.isFavorite) clearTableSelection();
    ElMessage.success(result.isFavorite ? "已设为常用环境" : "已取消常用环境");
    await load();
  } catch (error) {
    if (scope === environmentRequestScope()) ElMessage.error(cleanIpcError(error));
  } finally {
    favoriteBusyIds.delete(row.id);
  }
}
const apiSettings = reactive({
  enabled: true,
  host: "127.0.0.1",
  port: 51888,
});
const apiSaving = ref(false);
const apiPortDraft = ref(51888);
watch(() => apiSettings.port, value => { apiPortDraft.value = value; });
async function useFreeAutomationPort() {
  apiSaving.value = true;
  try { Object.assign(apiSettings, await window.kernel.useFreeApiPort()); ElMessage.success("已切换到空闲端口"); }
  catch (error) { ElMessage.error(error.message); await loadApiSettings(); }
  finally { apiSaving.value = false; }
}
const apiDebugId = ref("");
const apiDebugAccountId = ref("");
const apiDebugQuery = ref("");
const apiDebugBody = ref("");
const apiDebugResponse = ref("");
const apiDebugStatus = ref("");
const apiDebugging = ref(false);
const apiRunnerVisible = ref(false);
const apiEndpointQuery = ref("");
const apiCodeLanguage = ref("Shell");
watch(page, () => {
  ++environmentLoadGeneration;
  environmentLoading.value = false;
}, { flush: "sync" });
const recycleRows = ref([]);
const recycleLoading = ref(false);
const recycleMutating = ref(false);
const recycleAction = ref("");
const recycleActionRowId = ref("");
const selectedRecycleRows = ref([]);
const recycleQuery = ref("");
const recycleDateRange = ref([]);
const recycleCurrentPage = ref(1);
const recyclePageSize = ref(20);
const syncSetupVisible = ref(false);
const syncSelection = ref([]);
const syncMasterId = ref("");
const syncFollowerIds = ref([]);
const syncStarting = ref(false);
const syncStatus = reactive({
  active: false,
  masterId: "",
  followerIds: [],
  startedAt: "",
  eventCount: 0,
  lastEventAt: "",
});
const openingEnvironmentIds = new Set();
const closingEnvironmentIds = reactive(new Set());
const batchLaunch = ref(null);
const environmentLaunchProgress = reactive({});
const activeEnvironmentLaunches = computed(() =>
  Object.values(environmentLaunchProgress),
);
const environmentLaunchPercent = computed(() => {
  const rows = activeEnvironmentLaunches.value;
  if (!rows.length) return 0;
  const average =
    rows.reduce((sum, item) => sum + Number(item.progress || 0), 0) /
      rows.length;
  return average === 100 ? 100 : Math.min(99, Math.round(average));
});
const environmentLaunchCurrent = computed(() =>
  [...activeEnvironmentLaunches.value].sort(
    (left, right) => Number(left.progress || 0) - Number(right.progress || 0),
  )[0],
);
function setEnvironmentLaunchProgress(row, progress, message) {
  if (!row?.id) return;
  environmentLaunchProgress[row.id] = {
    id: row.id,
    name: row.name || String(row.id).slice(0, 8),
    progress: Math.max(0, Math.min(100, Number(progress) || 0)),
    message: message || "正在启动环境",
  };
}
function clearEnvironmentLaunchProgress(id, delay = 0) {
  const entry = environmentLaunchProgress[id];
  if (!delay) {
    delete environmentLaunchProgress[id];
    return;
  }
  window.setTimeout(() => {
    if (environmentLaunchProgress[id] === entry) delete environmentLaunchProgress[id];
  }, delay);
}
function completeEnvironmentLaunchProgress(row, message = "启动完成") {
  openingEnvironmentIds.delete(row.id);
  const entry = environmentLaunchProgress[row.id];
  // Status events, runtime polling and the open response can all finish the
  // same launch. Never recreate a dismissed panel or restart its close timer.
  if (!entry || entry.progress === 100) return;
  setEnvironmentLaunchProgress(row, 100, message);
  clearEnvironmentLaunchProgress(row.id, 700);
}
const groups = ref([]);
const groupQuery = ref("");
const groupCurrentPage = ref(1);
const groupPageSize = ref(20);
const selectedGroups = ref([]);
const proxies = ref([]);
const kernels = ref([]);
const extensions = ref([]);
const extensionLoading = ref(false);
const extensionAddDialogVisible = ref(false);
const extensionLocalPath = ref("");
const extensionPathParts = computed(() => {
  const path = extensionLocalPath.value;
  const split = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"), 0);
  return { parent: path.slice(0, split), folder: path.slice(split) };
});
const extensionAddMethod = ref("store");
const extensionStoreSource = ref("");
const extensionDragActive = ref(false);
const extensionAdding = ref(false);
const extensionQuery = ref("");
const extensionSourceFilter = ref("all");
const extensionCurrentPage = ref(1);
const extensionPageSize = ref(20);
const kernelLoading = ref(false);
const kernelQuery = ref("");
const kernelStatusFilter = ref("all");
const selectedKernels = ref([]);
const downloadingKernelId = ref("");
const kernelCurrentPage = ref(1);
const kernelPageSize = ref(20);
const teamCurrentPage = ref(1);
const teamPageSize = ref(20);
const currentSoftwareVersion = ref("");
const updates = useAppUpdates({
  onError: error => ElMessage.error(cleanIpcError(error)),
  onCurrent: () => ElMessage.success("当前已是最新版本"),
});
const groupDialogVisible = ref(false);
const groupRemarkDialogVisible = ref(false);
const groupRemarkSaving = ref(false);
const groupMemberDialogVisible = ref(false);
const groupMemberSaving = ref(false);
const groupMemberUserIds = ref([]);
const groupMemberTarget = reactive({ id: "", name: "" });
const groupMergeDialogVisible = ref(false);
const groupMergeSaving = ref(false);
const groupMergeTargetId = ref("");
const groupMergeSource = reactive({ id: "", name: "" });
const proxyLibraryDialogVisible = ref(false);
const bindingDialog = ref(null);
const bulkProxyDialogVisible = ref(false);
const bulkProxyText = ref("");
const bulkProxyType = ref("socks5");
const batchEnvironmentDialogVisible = ref(false);
const batchEnvironmentText = ref("");
const batchEnvironmentFileName = ref("");
const batchEnvironmentImporting = ref(false);
const batchEnvironmentDragActive = ref(false);
const batchEnvironmentExporting = ref(false);
const batchEnvironmentCreating = ref(false);
const batchEnvironmentResults = ref({});
const proxyCurrentPage = ref(1);
const proxyPageSize = ref(20);
const proxyQuery = ref("");
const proxyStatusFilter = ref("__all__");
const selectedProxies = ref([]);
const proxyBatchChecking = ref(false);
const proxyLibraryChecking = ref(false);
const editingGroup = reactive({ id: "", name: "", remark: "" });
const groupRemarkEdit = reactive({ id: "", name: "", remark: "" });
const proxyLibraryForm = reactive({
  id: "",
  name: "",
  type: "socks5",
  host: "",
  port: null,
  username: "",
  password: "",
  exitIp: "",
  country: "",
  status: "unchecked",
  latency: 0,
});
const x = ref("自定义");
const referencedProxyId = ref("");
const createProxyQuery = ref("");
const webglMode = ref("自定义");
const currentPage = ref(1);
const pageSize = ref(20);
const environmentTotal = ref(0);
const refreshingData = ref(false);
const selectedEnvs = ref([]);
const selectingAllEnvironments = ref(false);
const batchEnvironmentBusy = ref(false);
const batchEnvironmentAction = ref("");
const batchCloseProgress = ref(null);
let environmentSelectionGeneration = 0;
const envTable = ref(null);
const envTableWidth = ref(0);
watch(envTable, (table, _, onCleanup) => {
  if (!table) return;
  const observer = new ResizeObserver(([entry]) => {
    envTableWidth.value = Math.floor(entry.contentRect.width);
  });
  observer.observe(table.$el);
  onCleanup(() => observer.disconnect());
});

// Leave room for the direction icon, flag, full IPv4 address and cell insets.
const ipColumnWidth = 204;
// Reserve the same space for a text button and its overflow menu in all three tables.
const rowMenuWidth = computed(() => uiLanguage.value === "en-US" ? 166 : 138);
const envColumnWidths = computed(() => {
  const widths = {
    selection: 48, number: 64, id: 116, name: 176, group: 116, ip: ipColumnWidth,
    opened: 144, accounts: 156, tags: 160, notes: 140, created: 145,
    actions: uiLanguage.value === "en-US" ? 194 : 164,
  };
  // Keep the last visible column clear of the pinned actions at the initial scroll position.
  let space = envTableWidth.value - widths.actions - widths.selection - widths.number - widths.id - widths.name;
  for (const key of ["group", "ip", "opened", "accounts", "tags", "notes", "created"]) {
    if (space < widths[key]) {
      widths.name += Math.max(0, space);
      break;
    }
    space -= widths[key];
  }
  return widths;
});
const proxyDialogVisible = ref(false);
const editingProxyAuthExpanded = ref(false);
const accountDialogVisible = ref(false);
const noteDialogVisible = ref(false);
const tagDialogVisible = ref(false);
const nameDialogVisible = ref(false);
const memberDialogVisible = ref(false);
const memberLoading = ref(false);
const cookieMergeDialogVisible = ref(false);
const cookieMergeText = ref("");
let cookieMergeTarget = null;
const accountSaving = ref(false);
const accountCookieLoading = ref(false);
const environmentCookieLoading = ref(false);
const noteSaving = ref(false);
const tagSaving = ref(false);
const nameSaving = ref(false);
const accountEdit = reactive({ id: "", accounts: [], startUrl: "" });
const noteEdit = reactive({ id: "", notes: "" });
const tagEdit = reactive({ id: "", tags: [] });
const nameEdit = reactive({ id: "", name: "" });
const memberEdit = reactive({
  environmentId: "",
  environmentName: "",
  members: [],
  users: [],
  userId: "",
  permission: "operator",
});
const proxySaving = ref(false);
const proxyChecking = ref(false);
const editingProxyCheckError = ref("");
const editingProxyHasCheckResult = ref(false);
const editingProxyMethod = ref("自定义");
const editingReferencedProxyId = ref("");
const editingProxyQuery = ref("");
const editingProxy = reactive({
  id: "",
  type: "socks5",
  host: "",
  port: null,
  username: "",
  password: "",
  exitIp: "",
  country: "",
  timezone: "",
  city: "",
  region: "",
  latitude: "",
  longitude: "",
  latency: 0,
});
const activeTab = ref("basic");
const basicSection = ref(null);
const proxySection = ref(null);
const accountSection = ref(null);
const fingerprintSection = ref(null);
const advancedSection = ref(null);
const sectionMap = {
  basic: basicSection,
  proxy: proxySection,
  account: accountSection,
  fingerprint: fingerprintSection,
  advanced: advancedSection,
};
function scrollToSection(name) {
  activeTab.value = name;
  sectionMap[name]?.value?.scrollIntoView({
    behavior: "smooth",
    block: "start",
  });
}
const graphicsModels = [
  { value: "auto", label: "自动匹配硬件组合池" },
  { value: "uhd620", label: "Intel UHD Graphics 620" },
  { value: "uhd630", label: "Intel UHD Graphics 630" },
  { value: "uhd730", label: "Intel UHD Graphics 730" },
  { value: "uhd770", label: "Intel UHD Graphics 770" },
  { value: "irisxe", label: "Intel Iris Xe Graphics" },
  { value: "gtx1050", label: "NVIDIA GeForce GTX 1050" },
  { value: "gtx1650", label: "NVIDIA GeForce GTX 1650" },
  { value: "gtx1660", label: "NVIDIA GeForce GTX 1660" },
  { value: "rtx2060", label: "NVIDIA GeForce RTX 2060" },
  { value: "rtx3050", label: "NVIDIA GeForce RTX 3050" },
  { value: "rtx3060", label: "NVIDIA GeForce RTX 3060" },
  { value: "rtx3070", label: "NVIDIA GeForce RTX 3070" },
  { value: "rtx4060", label: "NVIDIA GeForce RTX 4060" },
  { value: "rtx4070", label: "NVIDIA GeForce RTX 4070" },
  { value: "rtx4080", label: "NVIDIA GeForce RTX 4080" },
  { value: "rx580", label: "AMD Radeon RX 580" },
  { value: "rx5600xt", label: "AMD Radeon RX 5600 XT" },
  { value: "rx5700xt", label: "AMD Radeon RX 5700 XT" },
  { value: "rx6600", label: "AMD Radeon RX 6600" },
  { value: "rx6700xt", label: "AMD Radeon RX 6700 XT" },
  { value: "rx6800xt", label: "AMD Radeon RX 6800 XT" },
  { value: "rx7600", label: "AMD Radeon RX 7600" },
  { value: "rx7800xt", label: "AMD Radeon RX 7800 XT" },
];
const hardwareFingerprintProfiles = [
  {
    model: "uhd620",
    vendor: "intel",
    cpu: "Intel Core i5-8250U",
    threads: 8,
    memory: 8,
  },
  {
    model: "uhd630",
    vendor: "intel",
    cpu: "Intel Core i5-9400",
    threads: 6,
    memory: 8,
  },
  {
    model: "uhd730",
    vendor: "intel",
    cpu: "Intel Core i5-12400",
    threads: 12,
    memory: 8,
  },
  {
    model: "uhd770",
    vendor: "intel",
    cpu: "Intel Core i7-13700",
    threads: 16,
    memory: 8,
  },
  {
    model: "irisxe",
    vendor: "intel",
    cpu: "Intel Core i5-1135G7",
    threads: 8,
    memory: 8,
  },
  {
    model: "gtx1050",
    vendor: "nvidia",
    cpu: "Intel Core i5-8400",
    threads: 6,
    memory: 8,
  },
  {
    model: "gtx1650",
    vendor: "nvidia",
    cpu: "Intel Core i5-10400",
    threads: 12,
    memory: 8,
  },
  {
    model: "gtx1660",
    vendor: "nvidia",
    cpu: "AMD Ryzen 5 3600",
    threads: 12,
    memory: 8,
  },
  {
    model: "rtx2060",
    vendor: "nvidia",
    cpu: "Intel Core i7-9700",
    threads: 8,
    memory: 8,
  },
  {
    model: "rtx3050",
    vendor: "nvidia",
    cpu: "Intel Core i5-11400",
    threads: 12,
    memory: 16,
  },
  {
    model: "rtx3060",
    vendor: "nvidia",
    cpu: "AMD Ryzen 5 5600X",
    threads: 12,
    memory: 8,
  },
  {
    model: "rtx3070",
    vendor: "nvidia",
    cpu: "Intel Core i7-12700",
    threads: 16,
    memory: 8,
  },
  {
    model: "rtx4060",
    vendor: "nvidia",
    cpu: "Intel Core i5-13400",
    threads: 16,
    memory: 8,
  },
  {
    model: "rtx4070",
    vendor: "nvidia",
    cpu: "Intel Core i5-13600K",
    threads: 20,
    memory: 16,
  },
  {
    model: "rtx4080",
    vendor: "nvidia",
    cpu: "Intel Core i7-13700K",
    threads: 24,
    memory: 32,
  },
  {
    model: "rx580",
    vendor: "amd",
    cpu: "AMD Ryzen 5 2600",
    threads: 12,
    memory: 8,
  },
  {
    model: "rx5600xt",
    vendor: "amd",
    cpu: "AMD Ryzen 5 3600",
    threads: 12,
    memory: 8,
  },
  {
    model: "rx5700xt",
    vendor: "amd",
    cpu: "AMD Ryzen 5 3600",
    threads: 12,
    memory: 16,
  },
  {
    model: "rx6600",
    vendor: "amd",
    cpu: "AMD Ryzen 5 5600",
    threads: 12,
    memory: 8,
  },
  {
    model: "rx6700xt",
    vendor: "amd",
    cpu: "AMD Ryzen 7 5700X",
    threads: 16,
    memory: 8,
  },
  {
    model: "rx6800xt",
    vendor: "amd",
    cpu: "AMD Ryzen 7 5800X",
    threads: 16,
    memory: 16,
  },
  {
    model: "rx7600",
    vendor: "amd",
    cpu: "AMD Ryzen 5 7600",
    threads: 12,
    memory: 8,
  },
  {
    model: "rx7800xt",
    vendor: "amd",
    cpu: "AMD Ryzen 7 7700X",
    threads: 16,
    memory: 32,
  },
];
const timezoneOptions = Intl.supportedValuesOf("timeZone");
const languageOptions = ["en-US", "en-GB", "zh-CN", "zh-TW", "ja-JP", "ko-KR", "de-DE", "fr-FR", "es-ES", "it-IT", "pt-BR", "ru-RU", "vi-VN", "th-TH", "id-ID", "ar-SA"];
const summarySavedConfig = ref(null);
const protectionOptions = computed(() => [
  { label: t("开启"), value: "on" },
  { label: uiLanguage.value === "en-US" ? "Off" : "关闭", value: "off" },
]);
const commonPlatforms = [
  { name: "Facebook", url: "https://facebook.com" },
  { name: "Amazon", url: "https://amazon.com" },
  { name: "LinkedIn", url: "https://linkedin.com" },
  { name: "X", url: "https://x.com" },
  { name: "PayPal", url: "https://paypal.com" },
  { name: "Google", url: "https://accounts.google.com" },
  { name: "Outlook", url: "https://outlook.com" },
  { name: "Walmart", url: "https://walmart.com" },
  { name: "eBay", url: "https://ebay.com" },
  { name: "SHEIN", url: "https://shein.com" },
  { name: "TikTok", url: "https://tiktok.com" },
  { name: "Instagram", url: "https://instagram.com" },
];
function applyCommonPlatform(target, name) {
  const platform = commonPlatforms.find((item) => item.name === name);
  if (platform) {
    target.accountName = platform.name;
    target.accountUrl = platform.url;
  }
}
const legacyPlatformUrls = {
  amazon: "https://www.amazon.com",
  google: "https://accounts.google.com",
  facebook: "https://www.facebook.com",
  instagram: "https://www.instagram.com",
  tiktok: "https://www.tiktok.com",
  x: "https://x.com",
  ebay: "https://www.ebay.com",
  walmart: "https://www.walmart.com",
};
const normalizePlatformUrl = (value) => {
  const text = String(value || "").trim();
  if (!text) return "";
  try {
    return new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`)
      .origin;
  } catch {
    return text;
  }
};
const accountPlatformDomain = (value) => {
  try {
    return new URL(normalizePlatformUrl(value)).hostname.replace(/^www\./i, "");
  } catch {
    return String(value || "").trim() || "—";
  }
};
const accountPlatformLabel = (row) =>
  String(row?.platformName || "").trim() ||
  String(row?.accountName || "").trim() ||
  accountPlatformDomain(
    row?.accountUrl ||
      legacyPlatformUrls[row?.accountPlatform] ||
      row?.accountPlatform,
  );
const createEmptyAccount = () => ({
  platformName: "",
  accountName: "",
  accountUrl: "",
  accountIcon: "",
  accountUsername: "",
  accountPassword: "",
  accountTotpSecret: "",
  accountCookies: "",
});
const rowAccounts = (row) =>
  Array.isArray(row?.accounts) && row.accounts.length
    ? row.accounts
    : row?.accountUrl ||
        row?.accountName ||
        row?.accountUsername ||
        row?.accountPassword ||
        row?.accountTotpSecret ||
        row?.accountCookies
      ? [
          {
            platformName: row.platformName || "",
            accountName: row.accountName || "",
            accountUrl:
              row.accountUrl || legacyPlatformUrls[row.accountPlatform] || "",
            accountIcon: row.accountIcon || "",
            accountUsername: row.accountUsername || "",
            accountPassword: row.accountPassword || "",
            accountTotpSecret: row.accountTotpSecret || "",
            accountCookies: row.accountCookies || "",
          },
        ]
      : [];
const environmentAccountLabel = (row) => {
  const accounts = rowAccounts(row);
  if (!accounts.length) return "—";
  const label = accountPlatformLabel(accounts[0]);
  return accounts.length > 1 ? `${label} +${accounts.length - 1}` : label;
};
const environmentDisplayName = (row) => {
  const name = String(row?.name || "").trim();
  const shortId = String(row?.id || "").slice(0, 8);
  return name || (shortId ? `ID：${shortId}` : "—");
};
const environmentTags = (row) =>
  Array.isArray(row?.tags)
    ? row.tags.filter(Boolean)
    : String(row?.tags || "")
        .split(/[,，]/)
        .map((tag) => tag.trim())
        .filter(Boolean);
function addAccount(target) {
  target.accounts.push(createEmptyAccount());
}
async function removeAccount(target, index) {
  const account = target.accounts[index];
  if (!account) return;
  try {
    await confirmAction("删除这条网站账号配置？保存环境后生效，不会注销网站账号。", "删除网站账号", { type: "warning" });
    const currentIndex = target.accounts.indexOf(account);
    if (currentIndex >= 0) target.accounts.splice(currentIndex, 1);
  } catch (error) {
    if (error !== "cancel" && error !== "close") ElMessage.error(error.message || "删除失败");
  }
}
async function clearEnvironmentCookies(target) {
  try {
    await confirmAction("清空当前表单中的 Cookie 内容？保存环境后生效。", "清空 Cookie", { type: "warning" });
    target.environmentCookies = "";
  } catch (error) {
    if (error !== "cancel" && error !== "close") ElMessage.error(error.message || "清空失败");
  }
}
function clearAccount(account) {
  Object.assign(account, createEmptyAccount());
}
const platformIconDataUri = (domain) => {
  const normalized = String(domain || "").toLowerCase();
  if (!normalized || normalized === "—") return "";
  let svg = "";
  if (normalized.includes("aliexpress")) {
    svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#ff4b12"/><path d="M18 25h28l-2.2 24H20.2L18 25Z" fill="#fff"/><path d="M24 26v-3a8 8 0 0 1 16 0v3" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"/><path d="M25 36c4.8 5 9.2 5 14 0" fill="none" stroke="#ff4b12" stroke-width="3.2" stroke-linecap="round"/></svg>`;
  } else {
    svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#eef4ff"/><circle cx="32" cy="32" r="18" fill="none" stroke="#3973f6" stroke-width="4"/><path d="M14 32h36M32 14c6 6 9 12 9 18s-3 12-9 18c-6-6-9-12-9-18s3-12 9-18Z" fill="none" stroke="#3973f6" stroke-width="3.5" stroke-linecap="round"/></svg>`;
  }
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
};
const accountPlatformIcon = (account) =>
  savedAccountIcon(account?.accountIcon) ||
  builtInAccountIcon(account?.accountUrl, chatgptIcon) ||
  platformIconDataUri(accountPlatformDomain(account?.accountUrl));
function handleAccountIconError(event, account) {
  const fallback = builtInAccountIcon(account?.accountUrl, chatgptIcon) ||
    platformIconDataUri(accountPlatformDomain(account?.accountUrl));
  if (event.currentTarget.getAttribute('src') !== fallback) event.currentTarget.src = fallback;
}
async function accountsWithWebsiteIcons(accounts) {
  for (const [index, account] of accounts.entries()) {
    if (account.accountTotpSecret?.trim()) {
      try { parseTotpInput(account.accountTotpSecret); }
      catch (error) { throw new Error(t("第 {0} 个账号：{1}", index + 1, error.message)); }
    }
  }
  return accounts.map(account => ({
    ...account, accountUrl: normalizePlatformUrl(account.accountUrl),
    accountIcon: savedAccountIcon(account.accountIcon) || builtInAccountIcon(account.accountUrl, chatgptIcon)
  }));
}
function cookieCount(value) {
  const text = String(value || "").trim();
  if (!text) return 0;
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed)
      ? parsed.length
      : Array.isArray(parsed.cookies)
        ? parsed.cookies.length
        : 0;
  } catch {
    return text.split(/\r?\n/).filter((line) => {
      const value = line.trim();
      return (
        value &&
        (!value.startsWith("#") || value.startsWith("#HttpOnly_")) &&
        value.split("\t").length >= 7
      );
    }).length;
  }
}
function parseCookieRecords(value) {
  const text = String(value || "").trim();
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    return (
      Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.cookies)
          ? parsed.cookies
          : []
    ).filter((item) => item?.name);
  } catch {
    return text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const httpOnly = line.startsWith("#HttpOnly_");
        if (line.startsWith("#") && !httpOnly) return null;
        const fields = (httpOnly ? line.slice(10) : line).split("\t");
        if (fields.length < 7) return null;
        return {
          domain: fields[0],
          path: fields[2] || "/",
          secure: fields[3].toUpperCase() === "TRUE",
          expirationDate: Number(fields[4]) || 0,
          name: fields[5],
          value: fields.slice(6).join("\t"),
          httpOnly,
        };
      })
      .filter(Boolean);
  }
}
function mergeCookieTexts(current, incoming) {
  const merged = new Map();
  for (const cookie of [
    ...parseCookieRecords(current),
    ...parseCookieRecords(incoming),
  ]) {
    const domain = String(
      cookie.domain || cookie.host || cookie.url || "",
    ).toLowerCase();
    const key = `${domain}\n${cookie.path || "/"}\n${cookie.name}`;
    merged.set(key, cookie);
  }
  return JSON.stringify([...merged.values()], null, 2);
}
function openCookiePasteMerge(target) {
  cookieMergeTarget = target;
  cookieMergeText.value = "";
  cookieMergeDialogVisible.value = true;
}
function confirmCookiePasteMerge() {
  if (!cookieMergeTarget || !cookieMergeText.value.trim()) return;
  const field = Object.prototype.hasOwnProperty.call(
    cookieMergeTarget,
    "environmentCookies",
  )
    ? "environmentCookies"
    : "accountCookies";
  cookieMergeTarget[field] = mergeCookieTexts(
    cookieMergeTarget[field],
    cookieMergeText.value,
  );
  cookieMergeDialogVisible.value = false;
  ElMessage.success(
    t("合并完成，共 {0} 条 Cookie", cookieCount(cookieMergeTarget[field])),
  );
  cookieMergeTarget = null;
}
function graphicsSelectionFromConfig(config, row) {
  if (row.vendor === "real")
    return { vendor: "real", model: "auto", mode: "真实" };
  const renderer = String(
    config.webgl?.unmaskedRenderer || row.renderer || "",
  ).toLowerCase();
  const modelMatchers = [
    ["uhd graphics 620", "uhd620"],
    ["uhd graphics 630", "uhd630"],
    ["uhd graphics 730", "uhd730"],
    ["uhd graphics 770", "uhd770"],
    ["iris(r) xe", "irisxe"],
    ["iris xe", "irisxe"],
    ["gtx 1050 ti", "gtx1050"],
    ["gtx 1050", "gtx1050"],
    ["gtx 1650", "gtx1650"],
    ["gtx 1660", "gtx1660"],
    ["rtx 2060", "rtx2060"],
    ["rtx 3050", "rtx3050"],
    ["rtx 3060", "rtx3060"],
    ["rtx 3070", "rtx3070"],
    ["rtx 4060", "rtx4060"],
    ["rtx 4070", "rtx4070"],
    ["rtx 4080", "rtx4080"],
    ["rx 580", "rx580"],
    ["rx 5600 xt", "rx5600xt"],
    ["rx 5700 xt", "rx5700xt"],
    ["rx 6600", "rx6600"],
    ["rx 6700 xt", "rx6700xt"],
    ["rx 6800 xt", "rx6800xt"],
    ["rx 7600", "rx7600"],
    ["rx 7800 xt", "rx7800xt"],
  ];
  const model =
    modelMatchers.find(([text]) => renderer.includes(text))?.[1] ||
    row.model ||
    "auto";
  const vendorHint = String(
    config.webgpu?.vendor || config.webgl?.unmaskedVendor || renderer,
  ).toLowerCase();
  const vendor = vendorHint.includes("nvidia")
    ? "nvidia"
    : vendorHint.includes("intel")
      ? "intel"
      : vendorHint.includes("amd") || vendorHint.includes("radeon")
        ? "amd"
        : row.vendor || "random";
  return { vendor, model, mode: "自定义" };
}
const kernelMajor = bundledKernel.version.split(".")[0];
const defaultUserAgent = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${kernelMajor}.0.0.0 Safari/537.36`;
const createDefaultForm = () => ({
  name: "",
  groupId: "__ungrouped__",
  kernel: bundledKernel.id,
  os: "windows",
  uaVersion: kernelMajor,
  ua: "",
  notes: "",
  tags: [],
  accountName: "",
  accountUrl: "",
  accountUsername: "",
  accountPassword: "",
  accountTotpSecret: "",
  accountCookies: "",
  environmentCookies: "",
  accounts: [],
  startUrl: "",
  proxyType: "none",
  ipChannel: "IP2Location",
  host: "",
  port: null,
  username: "",
  password: "",
  vendor: "random",
  model: "auto",
  cpuThreads: 0,
  memoryGB: 0,
  localeOverride: "auto",
  timezoneOverride: "auto",
  canvasMode: "on",
  audioIsolation: "on",
  webRtcMode: "disable",
  portScanProtection: "on",
  nativeResolution: true,
  preserveSession: true,
});
const form = reactive(createDefaultForm());
const editingEnvironmentId = ref("");
const editingOriginalState = ref(null);
const editingState = () => ({
  form: { ...form, accounts: form.accounts.map((account) => ({ ...account })) },
  proxyMethod: x.value,
  referencedProxyId: referencedProxyId.value,
  webglMode: webglMode.value,
});
const summaryGpu = computed(() => {
  if (webglMode.value === "真实") return "真实硬件";
  return (
    graphicsModels.find((gpu) => gpu.value === form.model)?.label || form.model
  );
});
const summaryVendor = computed(() => {
  if (webglMode.value === "真实") return "真实厂商";
  return (
    {
      random: "随机匹配",
      intel: "Google Inc. (Intel)",
      nvidia: "Google Inc. (NVIDIA)",
      amd: "Google Inc. (AMD)",
    }[form.vendor] || form.vendor
  );
});
const selectedHardwareProfile = computed(() =>
  hardwareFingerprintProfiles.find((profile) => profile.model === form.model),
);
const summaryCpu = computed(() => {
  const profile = selectedHardwareProfile.value;
  if (profile && Number(form.cpuThreads) === profile.threads)
    return `${profile.cpu} · ${t("{0} 线程", profile.threads)}`;
  return form.cpuThreads ? t("{0} 线程", form.cpuThreads) : t("自动匹配");
});
const summaryResolution = computed(() => {
  const width = Number(window.screen?.width) || 1920;
  const height = Number(window.screen?.height) || 1080;
  if (form.nativeResolution) return `${width} × ${height}`;
  return `${Math.round(width / 1.25)} × ${Math.round(height / 1.25)}（125%）`;
});
function randomizeFingerprint(showMessage = true) {
  const candidates = hardwareFingerprintProfiles.filter(
    (profile) => profile.model !== form.model,
  );
  const pool = candidates.length ? candidates : hardwareFingerprintProfiles;
  const profile = pool[Math.floor(Math.random() * pool.length)];
  webglMode.value = "自定义";
  form.vendor = profile.vendor;
  form.model = profile.model;
  form.cpuThreads = profile.threads;
  form.memoryGB = profile.memory;
  form.nativeResolution = true;
  form.canvasMode = "on";
  form.audioIsolation = "on";
  form.portScanProtection = "on";
  randomUa();
  if (showMessage) ElMessage.success("随机指纹已刷新");
}
const modeLabel = (value) =>
  ({ auto: "自动生成", on: "已开启", off: "已关闭" })[value] || value;
const countryDisplayNames = computed(() => new Intl.DisplayNames([uiLanguage.value], { type: "region", fallback: "none" }));
const environmentLocation = (row) => {
  if (row.proxyCheckStatus === "failed") return t("出口检测失败");
  const code = countryCode(row?.country);
  if (!code) return t("国家未检测");
  const name = code === "HK" ? t("中国香港") : countryDisplayNames.value.of(code);
  return name ? `${code} - ${name}` : code;
};
const normalizedProxyType = (type) =>
  String(type || "http").toLowerCase() === "socks5h"
    ? "socks5"
    : String(type || "http").toLowerCase();
const proxyAccountTag = (username) => {
  const value = String(username || "");
  return value || "无账号";
};
const proxyReferenceLabel = (proxy) =>
  proxy.name || `${proxy.host}:${proxy.port}`;
const filterProxyReferences = (query) => {
  const keyword = String(query || "")
    .trim()
    .toLowerCase();
  if (!keyword) return proxies.value;
  return proxies.value.filter((proxy) =>
    [proxy.name, proxy.username, proxy.host, proxy.port, proxy.type]
      .join(" ")
      .toLowerCase()
      .includes(keyword),
  );
};
const createProxyOptions = computed(() =>
  filterProxyReferences(createProxyQuery.value),
);
const editingProxyOptions = computed(() =>
  filterProxyReferences(editingProxyQuery.value),
);
const proxyBindingCount = (proxy) =>
  Number(proxy.bindingCount) || 0;
const filteredGroups = computed(() => {
  const keyword = groupQuery.value.trim().toLowerCase();
  if (!keyword) return groups.value;
  return groups.value.filter((group) =>
    String(group.name || "")
      .toLowerCase()
      .includes(keyword),
  );
});
const pagedGroups = computed(() => {
  const start = (groupCurrentPage.value - 1) * groupPageSize.value;
  return filteredGroups.value.slice(start, start + groupPageSize.value);
});
watch([groupQuery, groupPageSize], () => {
  groupCurrentPage.value = 1;
  clearGroupSelection();
});
watch(
  () => filteredGroups.value.length,
  (total) => {
    const lastPage = Math.max(1, Math.ceil(total / groupPageSize.value));
    if (groupCurrentPage.value > lastPage) groupCurrentPage.value = lastPage;
  },
);
const groupEnvironmentCount = (groupId) => {
  const group = groups.value.find((item) => item.id === groupId);
  if (Number.isFinite(Number(group?.environmentCount)))
    return Number(group.environmentCount);
  return envs.value.filter((row) => row.groupId === groupId).length;
};
function showGroupEnvironments(group) {
  groupFilter.value = group.id;
  page.value = "list";
}
const filteredProxies = computed(() => {
  const keyword = proxyQuery.value.trim().toLowerCase();
  return proxies.value.filter((proxy) => {
    const statusMatches =
      proxyStatusFilter.value === "__all__" ||
      proxy.status === proxyStatusFilter.value;
    const keywordMatches =
      !keyword ||
      [
        proxy.name,
        proxy.type,
        proxy.host,
        proxy.port,
        proxy.username,
        proxy.exitIp,
        proxy.country,
      ]
        .join(" ")
        .toLowerCase()
        .includes(keyword);
    return statusMatches && keywordMatches;
  });
});
const pagedProxies = computed(() => {
  const start = (proxyCurrentPage.value - 1) * proxyPageSize.value;
  return filteredProxies.value.slice(start, start + proxyPageSize.value);
});
watch(proxyPageSize, () => {
  proxyCurrentPage.value = 1;
  clearProxySelection();
});
watch([proxyQuery, proxyStatusFilter], () => {
  proxyCurrentPage.value = 1;
  clearProxySelection();
});
watch(
  () => filteredProxies.value.length,
  (total) => {
    const lastPage = Math.max(1, Math.ceil(total / proxyPageSize.value));
    if (proxyCurrentPage.value > lastPage) proxyCurrentPage.value = lastPage;
  },
);
function resetProxyFilters() {
  proxyQuery.value = "";
  proxyStatusFilter.value = "__all__";
}
const proxyResult = ref(null);
const proxyCheckError = ref("");
watch(
  () => [form.proxyType, form.host, form.port, form.username, form.password, x.value, referencedProxyId.value],
  () => {
    if (!checking.value) { proxyResult.value = null; proxyCheckError.value = ""; }
  },
);
watch(
  () => [
    editingProxy.type,
    editingProxy.host,
    editingProxy.port,
    editingProxy.username,
    editingProxy.password,
    editingProxyMethod.value,
    editingReferencedProxyId.value,
  ],
  () => {
    if (proxyChecking.value) return;
    editingProxyHasCheckResult.value = false;
    editingProxyCheckError.value = "";
  },
);
function randomUa() {
  // UA full version identifies the installed browser executable. Randomness
  // belongs in the fingerprint profile, not in a nonexistent Chrome build.
  form.ua = defaultUserAgent;
}
function resetCreateForm() {
  editingEnvironmentId.value = "";
  editingOriginalState.value = null;
  Object.assign(form, createDefaultForm());
  x.value = "自定义";
  referencedProxyId.value = "";
  createProxyQuery.value = "";
  webglMode.value = "自定义";
  activeTab.value = "basic";
  proxyResult.value = null;
  randomizeFingerprint(false);
}
const quickCreating = ref(false);
async function openCreateEnvironment() {
  if (quickCreating.value || loading.value) return;
  quickCreating.value = true;
  try {
    const defaults = createDefaultForm();
    defaults.groupId = groupFilter.value === '__all__' ? '' : groupFilter.value;
    await window.kernel.create(buildEnvironmentCreatePayload(defaults));
    resetEnvironmentFilters();
    page.value = 'list';
    currentPage.value = 1;
    await load();
    ElMessage.success('环境已创建');
  } catch (error) {
    ElMessage.error(cleanIpcError(error, '创建环境失败'));
  } finally {
    quickCreating.value = false;
  }
}
function resetBatchEnvironmentRun() {
  if (batchEnvironmentCreating.value) return;
  batchEnvironmentResults.value = {};
}
async function openBatchEnvironmentDialog() {
  batchEnvironmentText.value = "";
  batchEnvironmentFileName.value = "";
  batchEnvironmentImporting.value = false;
  batchEnvironmentDragActive.value = false;
  resetBatchEnvironmentRun();
  batchEnvironmentDialogVisible.value = true;
  await loadKernels();
}
function applyBatchEnvironmentImport(result) {
  if (!result) return;
  const rows = Array.isArray(result.rows) ? result.rows : [];
  batchEnvironmentText.value = rows
    .map((row) => JSON.stringify(row))
    .join("\n");
  batchEnvironmentFileName.value = result.fileName || "已选择的 Excel 文件";
  resetBatchEnvironmentRun();
  if (rows.length) {
    ElMessage.success(t("已识别 {0} 个环境配置", rows.length));
  } else {
    ElMessage.warning("Excel 中没有可识别的环境配置，请填写后重新导入");
  }
}
async function importBatchEnvironmentFile(loader) {
  if (batchEnvironmentCreating.value || batchEnvironmentImporting.value) return;
  batchEnvironmentImporting.value = true;
  try {
    applyBatchEnvironmentImport(await loader());
  } catch (error) {
    ElMessage.error(cleanIpcError(error, "Excel 识别失败，请检查文件格式"));
  } finally {
    batchEnvironmentImporting.value = false;
    batchEnvironmentDragActive.value = false;
  }
}
async function selectBatchEnvironmentFile() {
  await importBatchEnvironmentFile(() =>
    window.kernel.selectBatchEnvironmentFile(),
  );
}
async function handleBatchEnvironmentDrop(event) {
  batchEnvironmentDragActive.value = false;
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  if (
    !String(file.name || "")
      .toLowerCase()
      .endsWith(".xlsx")
  ) {
    return ElMessage.error("请拖入 .xlsx 格式的 Excel 文件");
  }
  const filePath = window.kernel.getPathForFile?.(file) || file.path || "";
  if (!filePath)
    return ElMessage.error("无法读取该 Excel 文件，请点击选择文件重试");
  await importBatchEnvironmentFile(() =>
    window.kernel.importBatchEnvironmentFile(filePath),
  );
}
async function exportBatchEnvironmentTemplate() {
  try {
    const destination = await window.kernel.exportBatchEnvironmentTemplate();
    if (destination) ElMessage.success("Excel 模板已导出");
  } catch (error) {
    ElMessage.error(cleanIpcError(error, "模板导出失败，请重试"));
  }
}
function batchGroupDetails(config = {}) {
  const requested = String(
    config.group ?? config.groupName ?? config.groupId ?? "",
  ).trim();
  if (
    !requested ||
    ["__ungrouped__", "未分组", "none"].includes(requested.toLowerCase())
  ) {
    return { id: "", label: t("未分组") };
  }
  const matched = groups.value.find(
    (group) =>
      String(group.id) === requested || String(group.name).trim() === requested,
  );
  if (!matched) throw new Error(t("找不到分组“{0}”", requested));
  return { id: matched.id, label: matched.name };
}
function batchProxyDetails(config = {}) {
  const requestedId = String(
    config.proxyId || config.proxyLibraryId || config.proxy?.libraryId || "",
  ).trim();
  if (requestedId) {
    const matched = proxies.value.find(
      (proxy) =>
        String(proxy.id) === requestedId ||
        String(proxy.name || "").trim() === requestedId,
    );
    if (!matched) throw new Error(t("找不到代理“{0}”", requestedId));
    return {
      libraryId: matched.id,
      type: normalizedProxyType(matched.type),
      host: matched.host,
      port: Number(matched.port),
      username: matched.username || "",
      password: matched.password || "",
      label: matched.name || `${matched.host}:${matched.port}`,
    };
  }
  const proxy = config.proxy;
  if (!proxy) return { libraryId: "", type: "none", label: t("直连") };
  return {
    libraryId: String(proxy.libraryId || ""),
    type: normalizedProxyType(proxy.type),
    host: proxy.host,
    port: Number(proxy.port),
    username: proxy.username || "",
    password: proxy.password || "",
    label: `${String(proxy.type || "http").toUpperCase()} · ${proxy.host}:${proxy.port}`,
  };
}
function batchBoolean(value, fallback) {
  if (value == null || value === "") return fallback;
  if (typeof value === "boolean") return value;
  if (
    ["false", "0", "no", "off", "否", "关闭"].includes(
      String(value).trim().toLowerCase(),
    )
  )
    return false;
  if (
    ["true", "1", "yes", "on", "是", "开启"].includes(
      String(value).trim().toLowerCase(),
    )
  )
    return true;
  return fallback;
}
function batchTags(value) {
  if (Array.isArray(value))
    return value
      .map((tag) => String(tag).trim())
      .filter(Boolean)
      .slice(0, 20);
  return String(value || "")
    .split(/[,，]/)
    .map((tag) => tag.trim())
    .filter(Boolean)
    .slice(0, 20);
}
function buildEnvironmentCreatePayload(source, options = {}) {
  const proxyType = source.proxyType || "none";
  return {
    ...source,
    kernel: bundledKernel.id,
    tags: Array.from(source.tags || [], (tag) => String(tag)),
    accountUrl: normalizePlatformUrl(source.accountUrl),
    accounts: (Array.isArray(source.accounts) ? source.accounts : []).map(
      (account) => ({
        ...account,
        accountUrl: normalizePlatformUrl(account.accountUrl),
      }),
    ),
    proxyLibraryId: options.proxyLibraryId || "",
    groupId: source.groupId === "__ungrouped__" ? "" : source.groupId,
    vendor: options.webglMode === "真实" ? "real" : source.vendor,
    model: options.webglMode === "真实" ? "auto" : source.model,
    localeOverride:
      source.localeOverride === "auto" ? "" : source.localeOverride,
    timezoneOverride:
      source.timezoneOverride === "auto" ? "" : source.timezoneOverride,
    userAgent: source.ua || source.userAgent || "",
    proxy:
      proxyType === "none"
        ? "none"
        : `${source.host}:${source.port}:${source.username || ""}:${source.password || ""}`,
  };
}
function buildBatchEnvironmentPayload(config) {
  const group = batchGroupDetails(config);
  const proxy = batchProxyDetails(config);
  const fingerprint =
    hardwareFingerprintProfiles[
      Math.floor(Math.random() * hardwareFingerprintProfiles.length)
    ];
  const kernel = bundledKernel.id;
  const source = {
    ...createDefaultForm(),
    name: config.name || "",
    groupId: group.id || "__ungrouped__",
    kernel,
    os: config.os || "windows",
    ua:
      config.userAgent ||
      config.ua ||
      defaultUserAgent,
    notes: config.notes || "",
    tags: batchTags(config.tags ?? config["标签"]),
    accountName: config.accountName || "",
    accountUrl: config.accountUrl || "",
    accountUsername: config.accountUsername || "",
    accountPassword: config.accountPassword || "",
    accountTotpSecret: config.accountTotpSecret || "",
    accountCookies: config.accountCookies || "",
    startUrl: config.startUrl || "",
    proxyType: proxy.type,
    host: proxy.host || "",
    port: proxy.port || null,
    username: proxy.username || "",
    password: proxy.password || "",
    vendor: config.vendor || fingerprint.vendor,
    model: config.model || fingerprint.model,
    cpuThreads: Number(config.cpuThreads) || fingerprint.threads,
    memoryGB: Number(config.memoryGB) || fingerprint.memory,
    localeOverride: config.localeOverride || "auto",
    timezoneOverride: config.timezoneOverride || "auto",
    canvasMode: config.canvasMode === "off" ? "off" : "on",
    audioIsolation: config.audioIsolation === "off" ? "off" : "on",
    webRtcMode: config.webRtcMode || "disable",
    portScanProtection: config.portScanProtection === "off" ? "off" : "on",
    nativeResolution: true,
    preserveSession: batchBoolean(config.preserveSession, true),
    environmentCookies: config.environmentCookies || "",
    accounts: Array.isArray(config.accounts) ? config.accounts : [],
  };
  return buildEnvironmentCreatePayload(source, {
    proxyLibraryId: proxy.libraryId,
    webglMode: source.vendor === "real" ? "真实" : "自定义",
  });
}
const batchEnvironmentRows = computed(() =>
  parseBatchEnvironmentLines(batchEnvironmentText.value).map((row) => {
    let validationError = row.error;
    let groupLabel = "—";
    let proxyLabel = "—";
    if (!validationError && row.config) {
      try {
        groupLabel = batchGroupDetails(row.config).label;
        proxyLabel = batchProxyDetails(row.config).label;
      } catch (error) {
        validationError = error.message || String(error);
      }
    }
    const result = batchEnvironmentResults.value[row.lineNumber] || {};
    return {
      ...row,
      validationError,
      groupLabel,
      proxyLabel,
      status: validationError ? "invalid" : result.status || "pending",
      resultMessage: validationError || result.message || "等待创建",
    };
  }),
);
const batchEnvironmentSuccessCount = computed(
  () =>
    batchEnvironmentRows.value.filter((row) => row.status === "success").length,
);
const batchEnvironmentFailedCount = computed(
  () =>
    batchEnvironmentRows.value.filter((row) => row.status === "error").length,
);
const batchEnvironmentRemainingCount = computed(
  () =>
    batchEnvironmentRows.value.filter((row) => row.status !== "success").length,
);
const batchEnvironmentHasInvalidRows = computed(() =>
  batchEnvironmentRows.value.some((row) => row.validationError),
);
function updateBatchEnvironmentResult(lineNumber, result) {
  batchEnvironmentResults.value = {
    ...batchEnvironmentResults.value,
    [lineNumber]: result,
  };
}
async function createBatchEnvironments() {
  const rows = batchEnvironmentRows.value;
  if (!rows.length) return ElMessage.error("请先导入包含环境配置的 Excel 文件");
  if (batchEnvironmentHasInvalidRows.value) {
    const first = rows.find((row) => row.validationError);
    return ElMessage.error(
      t("第 {0} 行：{1}", first.lineNumber, first.validationError),
    );
  }
  const targets = rows.filter((row) => row.status !== "success");
  if (!targets.length) return;

  batchEnvironmentCreating.value = true;
  for (const item of targets) {
    updateBatchEnvironmentResult(item.lineNumber, {
      status: "creating",
      message: "正在创建环境…",
    });
    try {
      const row = await window.kernel.create(
        buildBatchEnvironmentPayload(item.config),
      );
      row.cloudPermission = "manager";
      envs.value = [...envs.value, row];
      updateBatchEnvironmentResult(item.lineNumber, {
        status: "success",
        message: t("创建成功 · {0}", row.id || "已同步"),
      });
    } catch (error) {
      updateBatchEnvironmentResult(item.lineNumber, {
        status: "error",
        message: cleanIpcError(error, "创建失败，请重试"),
      });
    }
  }
  batchEnvironmentCreating.value = false;
  try {
    await load();
  } catch {}
  const failed = batchEnvironmentFailedCount.value;
  if (failed) {
    ElMessage.warning(
      t("批量创建完成：成功 {0} 个，失败 {1} 个", batchEnvironmentSuccessCount.value, failed),
    );
  } else {
    ElMessage.success(
      t("已成功创建 {0} 个环境", batchEnvironmentSuccessCount.value),
    );
  }
}
async function openEnvironmentFullEditor(row) {
  try {
    const [details] = await Promise.all([
      window.kernel.getEnvironment(row.id),
      loadKernels(),
    ]);
    row = details.row || row;
    const config = details.config || {};
    summarySavedConfig.value = config;
    const proxy = config.proxy || {};
    const graphics = graphicsSelectionFromConfig(config, row);
    editingEnvironmentId.value = row.id;
    Object.assign(form, createDefaultForm(), {
      name: row.name || "",
      kernel: bundledKernel.id,
      groupId: row.groupId || "__ungrouped__",
      ua: config.userAgent?.ua || "",
      uaVersion: kernelMajor,
      notes: row.notes || "",
      tags: [...environmentTags(row)],
      accountName: row.accountName || "",
      accountUrl: normalizePlatformUrl(
        row.accountUrl || legacyPlatformUrls[row.accountPlatform] || "",
      ),
      accountUsername: row.accountUsername || "",
      accountPassword: row.accountPassword || "",
      accountTotpSecret: row.accountTotpSecret || "",
      accountCookies: row.accountCookies || "",
      environmentCookies:
        row.environmentCookies ||
        rowAccounts(row)
          .map((account) => account.accountCookies || "")
          .filter(Boolean)
          .join("\n"),
      accounts: rowAccounts(row).length
        ? rowAccounts(row).map((account) => ({
            ...createEmptyAccount(),
            ...account,
            accountUrl: normalizePlatformUrl(account.accountUrl),
          }))
        : [],
      startUrl: row.startUrl ?? "",
      proxyType:
        proxy.enabled === false
          ? "none"
          : normalizedProxyType(proxy.scheme || "http"),
      host: proxy.host || "",
      port: Number(proxy.port) || null,
      username: proxy.username || "",
      password: proxy.password || "",
      vendor: graphics.vendor,
      model: graphics.model,
      cpuThreads: Number(config.hardwareConcurrency) || 0,
      memoryGB: Number(config.deviceMemory) || 0,
      localeOverride:
        (config.localeMode || row.localeMode || "auto") === "auto"
          ? "auto"
          : config.locale?.language || "auto",
      timezoneOverride:
        (config.timezoneMode || row.timezoneMode || "auto") === "auto"
          ? "auto"
          : config.timezone || "auto",
      canvasMode: ["on", "off"].includes(config.canvas?.mode)
        ? config.canvas.mode
        : "on",
      audioIsolation:
        typeof config.audioNoise === "boolean"
          ? config.audioNoise
            ? "on"
            : "off"
          : "off",
      webRtcMode: config.webrtc?.mode || "proxy_only",
      portScanProtection:
        typeof config.portScan?.enabled === "boolean"
          ? config.portScan.enabled
            ? "on"
            : "off"
          : "on",
      nativeResolution: true,
      preserveSession: row.preserveSession ?? true,
    });
    referencedProxyId.value = proxy.libraryId || "";
    x.value = proxy.libraryId ? "引用代理" : "自定义";
    webglMode.value = graphics.mode;
    activeTab.value = "basic";
    environmentCookieLoading.value = false;
    if (!row.cookieImportPending && row.status !== "running" && !row.automationPort) {
      environmentCookieLoading.value = true;
      try {
        const result = await window.kernel.getEnvironmentCachedCookies(row.id);
        const cachedCookies = Array.isArray(result?.cookies)
          ? result.cookies
          : [];
        if (result?.cached) {
          // The profile can be empty after logout. Merging an older snapshot
          // here would reintroduce deleted records on the next manual edit.
          form.environmentCookies = cachedCookies.length
            ? JSON.stringify(cachedCookies, null, 2)
            : "";
        }
      } catch {
        ElMessage.warning("暂时无法读取本地 Cookie，已保留现有数据");
      } finally {
        environmentCookieLoading.value = false;
      }
    }
    editingOriginalState.value = editingState();
    page.value = "create";
  } catch (e) {
    ElMessage.error(e.message || String(e));
  }
}
function applyReferencedProxy(id) {
  const proxy = proxies.value.find((item) => item.id === id);
  proxyResult.value = null;
  if (!proxy) return;
  Object.assign(form, {
    proxyType: normalizedProxyType(proxy.type),
    host: proxy.host || "",
    port: Number(proxy.port) || null,
    username: proxy.username || "",
    password: proxy.password || "",
  });
  if (proxy.exitIp)
    proxyResult.value = {
      ip: proxy.exitIp,
      cached: true,
      city: "",
      region: "",
      country: proxy.country || "",
      timezone: "",
    };
}
function formatDateTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const parts = new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const part = (type) => parts.find((item) => item.type === type)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}:${part("second")}`;
}
async function exportSelectedEnvironments() {
  if (!selectedEnvs.value.length || batchEnvironmentExporting.value) return;
  batchEnvironmentExporting.value = true;
  try {
    const result = await window.kernel.exportBatchEnvironments(selectedEnvs.value.map(row => row.id));
    if (!result) return;
    const suffix = result.omittedCookies ? t("，{0} 条超长 Cookie 未写入", result.omittedCookies) : '';
    ElMessage.success(t("已导出 {0} 个环境{1}", result.count, suffix));
  } catch (error) {
    ElMessage.error(cleanIpcError(error, '环境导出失败，请重试'));
  } finally {
    batchEnvironmentExporting.value = false;
  }
}
function formatCompactDateTime(value) {
  const full = formatDateTime(value);
  return /^\d{4}-/.test(full) ? full.slice(5) : full;
}
randomUa();
function environmentFilters() {
  return {
    favoritesOnly: page.value === "favorites",
    query: query.value.trim(),
    ipQuery: ipQuery.value,
    accountQuery: accountQuery.value,
    groupId: groupFilter.value,
  };
}
const filtered = computed(() => {
  const keyword = query.value.trim().toLowerCase();
  return envs.value.filter((row) => {
    const contains = (values, keyword) =>
      !keyword.trim() ||
      values.join(" ").toLowerCase().includes(keyword.trim().toLowerCase());
    const generalMatched = !keyword || [row.name, row.id, row.notes, ...environmentTags(row)]
      .some(value => String(value ?? "").toLowerCase().includes(keyword));
    const ipMatched = contains(
      [row.exitIp || "", row.proxyHost || ""],
      ipQuery.value,
    );
    const accountMatched = contains(
      [
        environmentAccountLabel(row),
        ...rowAccounts(row).flatMap((account) => [
          account.platformName || "",
          account.accountName || "",
          account.accountUsername || "",
          account.accountUrl || "",
        ]),
      ],
      accountQuery.value,
    );
    const groupMatched =
      groupFilter.value === "__all__" ||
      (groupFilter.value === "__ungrouped__"
        ? !row.groupId
        : row.groupId === groupFilter.value);
    return generalMatched && ipMatched && accountMatched && groupMatched;
  });
});
watch(syncMasterId, (id) => { if(syncSetupVisible.value)syncFollowerIds.value=syncSelection.value.filter(row=>row.id!==id).map(row=>row.id); });
async function openSyncSetup(){
  if(syncStatus.active)return openSyncPanel();
  if(selectedEnvs.value.length<2)return ElMessage.warning('请至少选择两个环境');
  if(selectedEnvs.value.length>100)return ElMessage.warning('一次最多同步 100 个环境');
  syncSelection.value=selectedEnvs.value.map(row=>({...row}));
  syncMasterId.value=syncSelection.value[0].id;
  syncFollowerIds.value=syncSelection.value.slice(1).map(row=>row.id);
  syncSetupVisible.value=true;
}
async function openSyncPanel(){try{await window.kernel.openWindowSyncPanel();}catch(error){ElMessage.error(cleanIpcError(error));}}
async function toggleWindowSync() {
  if (syncStarting.value) return;
  if (!syncStatus.active) return openSyncSetup();
  syncStarting.value = true;
  try {
    await window.kernel.stopWindowSync();
    Object.assign(syncStatus, { active: false, masterId: "", followerIds: [], startedAt: "", eventCount: 0, lastEventAt: "" });
    ElMessage.success("窗口同步已关闭");
  } catch (error) {
    ElMessage.error(cleanIpcError(error));
  } finally {
    syncStarting.value = false;
  }
}
const pagedEnvs = computed(() => {
  return filtered.value;
});
const filteredRecycleRows = computed(() => {
  const keyword = recycleQuery.value.trim().toLowerCase();
  const startTime = recycleDateRange.value?.[0]
    ? new Date(`${recycleDateRange.value[0]}T00:00:00`).getTime()
    : null;
  const endTime = recycleDateRange.value?.[1]
    ? new Date(`${recycleDateRange.value[1]}T23:59:59.999`).getTime()
    : null;
  return recycleRows.value.filter((row) => {
    const matchesKeyword =
      !keyword ||
      [row.name, row.id, row.ownerName, row.deletedByName]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(keyword);
    const deletedTime = new Date(row.deletedAt || 0).getTime();
    const matchesDate =
      (!startTime || deletedTime >= startTime) &&
      (!endTime || deletedTime <= endTime);
    return matchesKeyword && matchesDate;
  });
});
const pagedRecycleRows = computed(() => {
  const start = (recycleCurrentPage.value - 1) * recyclePageSize.value;
  return filteredRecycleRows.value.slice(start, start + recyclePageSize.value);
});
watch([recycleQuery, recycleDateRange, recyclePageSize], () => {
  recycleCurrentPage.value = 1;
  clearRecycleSelection();
});
watch(() => filteredRecycleRows.value.length, (total) => {
  recycleCurrentPage.value = Math.min(recycleCurrentPage.value, Math.max(1, Math.ceil(total / recyclePageSize.value)));
});
watch(
  [query, ipQuery, accountQuery, pageSize, groupFilter],
  () => {
    currentPage.value = 1;
    clearTableSelection();
    scheduleEnvironmentPageLoad();
  },
);
watch(currentPage, scheduleEnvironmentPageLoad);
let environmentPageLoadTimer = null;
function scheduleEnvironmentPageLoad() {
  window.clearTimeout(environmentPageLoadTimer);
  if (!isEnvironmentPage.value) return;
  // Cover the debounce interval and invalidate responses for the previous page.
  ++environmentLoadGeneration;
  environmentLoading.value = true;
  environmentLoadError.value = "";
  environmentPageLoadTimer = window.setTimeout(() => {
    if (isEnvironmentPage.value) load().catch(() => {});
  }, 250);
}
const filterRefs = { query, ipQuery, accountQuery, groupFilter, groupQuery, proxyQuery, proxyStatusFilter, kernelQuery, kernelStatusFilter, extensionQuery, extensionSourceFilter, recycleQuery, recycleDateRange };
const filterDefaults = Object.fromEntries(Object.entries(filterRefs).map(([key, value]) => [key, Array.isArray(value.value) ? [...value.value] : value.value]));
const filterKeysByPage = {"list": ["query", "ipQuery", "accountQuery", "groupFilter"], "groups": ["groupQuery"], "proxies": ["proxyQuery", "proxyStatusFilter"], "kernels": ["kernelQuery", "kernelStatusFilter"], "extensions": ["extensionQuery", "extensionSourceFilter"], "recycle": ["recycleQuery", "recycleDateRange"]};
const tableRefreshing = ref(false);
provide("envoraTableRefreshing", tableRefreshing);
async function refreshCurrentTable() {
  if (tableRefreshing.value) return;
  tableRefreshing.value = true;
  window.clearTimeout(environmentPageLoadTimer);
  try {
    const tablePage = page.value === "favorites" ? "list" : page.value;
    for (const key of filterKeysByPage[tablePage] || []) {
      filterRefs[key].value = Array.isArray(filterDefaults[key]) ? [...filterDefaults[key]] : filterDefaults[key];
    }
    const pagination = { list: currentPage, groups: groupCurrentPage, proxies: proxyCurrentPage, kernels: kernelCurrentPage, extensions: extensionCurrentPage, recycle: recycleCurrentPage };
    if (pagination[tablePage]) pagination[tablePage].value = 1;
    clearTableSelection();
    clearGroupSelection();
    clearProxySelection();
    clearRecycleSelection();
    selectedKernels.value = [];
    // Let filter/page watchers settle, then issue one explicit reload.
    await nextTick();
    window.clearTimeout(environmentPageLoadTimer);
    if (page.value === "kernels") await loadKernels();
    else if (page.value === "extensions") await loadExtensions();
    else if (page.value === "recycle") await loadRecycleBin();
    else await load();
  } catch (e) { ElMessage.error(e.message || "刷新失败，请重试"); }
  finally { tableRefreshing.value = false; }
}
provide("envoraRefreshTable", refreshCurrentTable);
watch([extensionQuery, extensionSourceFilter, extensionPageSize], () => {
  extensionCurrentPage.value = 1;
});
watch([kernelQuery, kernelStatusFilter, kernelPageSize], () => {
  kernelCurrentPage.value = 1;
  selectedKernels.value = [];
});
function resetEnvironmentFilters() {
  query.value = "";
  ipQuery.value = "";
  accountQuery.value = "";
  groupFilter.value = "__all__";
}
watch(page, (nextPage, previousPage) => {
  if (nextPage !== previousPage) {
    clearTableSelection();
    clearProxySelection();
    clearRecycleSelection();
    clearGroupSelection();
  }
  if (["list", "favorites"].includes(nextPage) && nextPage !== previousPage) {
    envs.value = [];
    environmentTotal.value = 0;
    currentPage.value = 1;
    scheduleEnvironmentPageLoad();
  }
  if (
    nextPage === "create" &&
    previousPage !== "create" &&
    !editingEnvironmentId.value
  )
    resetCreateForm();
  if (previousPage === "create" && nextPage !== "create") {
    editingEnvironmentId.value = "";
    editingOriginalState.value = null;
  }
  if (nextPage === "recycle") loadRecycleBin();
  if (nextPage === "kernels") loadKernels();
  if (nextPage === "extensions") loadExtensions();
  if (nextPage === "proxies") load();
});
function clearRecycleSelection() {
  selectedRecycleRows.value = [];
}
async function loadRecycleBin(allowDuringMutation = false) {
  if (!hasFeaturePermission("environment.delete")) return;
  if (recycleMutating.value && !allowDuringMutation) return;
  clearRecycleSelection();
  recycleLoading.value = true;
  try {
    recycleRows.value = (await window.kernel.listRecycleBin()) || [];
  } catch (error) {
    ElMessage.error(error.message || "回收站加载失败");
  } finally {
    recycleLoading.value = false;
  }
}
async function restoreRecycledEnvironment(row) {
  return restoreRecycledRows([row]);
}
async function batchRestoreRecycledEnvironments() {
  return restoreRecycledRows([...selectedRecycleRows.value], true);
}
async function restoreRecycledRows(rows, batch = false) {
  if (recycleMutating.value || recycleLoading.value || !hasFeaturePermission("environment.delete")) return;
  const availableIds = new Set(recycleRows.value.map(row => row.id));
  const targets = [...new Map(rows.filter(row => row.id && availableIds.has(row.id)).map(row => [row.id, row])).values()];
  if (!targets.length) return;
  recycleMutating.value = true;
  recycleAction.value = batch ? "batch-restore" : "restore";
  recycleActionRowId.value = batch ? "" : targets[0].id;
  try {
    await confirmAction(
      batch ? t("确定恢复选中的 {0} 个环境吗？", targets.length) : t("确定恢复环境“{0}”吗？", environmentDisplayName(targets[0])),
      batch ? "批量恢复环境" : "恢复环境",
      {
        confirmButtonText: "恢复",
        cancelButtonText: "取消",
        type: "info",
      },
    );
    clearRecycleSelection();
    const restoredIds = new Set();
    let failed = 0;
    let firstError = "";
    for (const target of targets) {
      try {
        await window.kernel.restoreEnvironment(target.id);
        restoredIds.add(target.id);
      } catch (error) {
        failed += 1;
        firstError ||= t(cleanIpcError(error, "恢复失败"));
      }
    }
    recycleRows.value = recycleRows.value.filter(row => !restoredIds.has(row.id));
    await Promise.all([loadRecycleBin(true), load()]);
    if (failed) ElMessage.warning(t("已恢复 {0} 个环境，{1} 个失败：{2}", restoredIds.size, failed, firstError));
    else ElMessage.success(batch ? t("已恢复 {0} 个环境", restoredIds.size) : "环境已恢复");
  } catch (error) {
    if (error !== "cancel" && error !== "close")
      ElMessage.error(error.message || "恢复失败");
  } finally {
    recycleMutating.value = false;
    recycleAction.value = "";
    recycleActionRowId.value = "";
  }
}
async function purgeRecycledEnvironment(row) {
  return purgeRecycledRows([row]);
}
async function batchPurgeRecycledEnvironments() {
  return purgeRecycledRows([...selectedRecycleRows.value], true);
}
async function purgeRecycledRows(rows, batch = false) {
  if (recycleMutating.value || recycleLoading.value || !hasFeaturePermission("environment.delete")) return;
  const availableIds = new Set(recycleRows.value.map(row => row.id));
  const targets = [...new Map(rows.filter(row => row.id && availableIds.has(row.id)).map(row => [row.id, row])).values()];
  if (!targets.length) return;
  recycleMutating.value = true;
  recycleAction.value = batch ? "batch-delete" : "delete";
  recycleActionRowId.value = batch ? "" : targets[0].id;
  const failedIds = [];
  try {
    await confirmAction(
      batch
        ? t("确定永久删除选中的 {0} 个环境吗？删除后将无法恢复。", targets.length)
        : t("彻底删除环境“{0}”后将无法恢复，是否继续？", environmentDisplayName(targets[0])),
      batch ? "批量永久删除环境" : "彻底删除",
      {
        confirmButtonText: "彻底删除",
        cancelButtonText: "取消",
        type: "warning",
      },
    );
    const deletedIds = new Set();
    let firstError = "";
    for (const target of targets) {
      try {
        await window.kernel.purgeEnvironment(target.id);
        deletedIds.add(target.id);
      } catch (error) {
        failedIds.push(target.id);
        firstError ||= t(cleanIpcError(error, "删除失败"));
      }
    }
    recycleRows.value = recycleRows.value.filter(row => !deletedIds.has(row.id));
    await loadRecycleBin(true);
    if (failedIds.length) {
      ElMessage.warning(t("已删除 {0} 个环境，{1} 个失败：{2}", deletedIds.size, failedIds.length, firstError));
    } else {
      ElMessage.success(batch ? t("已永久删除 {0} 个环境", deletedIds.size) : "环境已彻底删除");
    }
  } catch (error) {
    if (error !== "cancel" && error !== "close")
      ElMessage.error(error.message || "彻底删除失败");
  } finally {
    recycleMutating.value = false;
    recycleAction.value = "";
    recycleActionRowId.value = "";
  }
  if (failedIds.length && page.value === "recycle") {
    const failed = new Set(failedIds);
    selectedRecycleRows.value = recycleRows.value.filter(row => failed.has(row.id));
  }
}
function cancelCreateOrEdit() {
  editingEnvironmentId.value = "";
  editingOriginalState.value = null;
  page.value = "list";
}
watch(
  () => environmentTotal.value,
  (total) => {
    const lastPage = Math.max(1, Math.ceil(total / pageSize.value));
    if (currentPage.value > lastPage) currentPage.value = lastPage;
  },
);
function newestLastOpenedAt(currentValue, incomingValue) {
  const currentTime = new Date(currentValue || 0).getTime();
  const incomingTime = new Date(incomingValue || 0).getTime();
  return currentTime > incomingTime
    ? currentValue
    : incomingValue || currentValue || null;
}
function applyEnvironmentPage(environmentPage) {
  const rows = Array.isArray(environmentPage)
    ? environmentPage
    : environmentPage.rows || [];
  environmentTotal.value = Array.isArray(environmentPage)
    ? rows.length
    : Number(environmentPage.total || 0);
  // Reuse selected objects when paging so batch actions see fresh status.
  const currentById = new Map(selectedEnvs.value.map((row) => [row.id, row]));
  for (const row of envs.value) currentById.set(row.id, row);
  const nextRows = rows.map((row) => {
    const current = currentById.get(row.id);
    if (!current) return row;
    const lastOpenedAt = newestLastOpenedAt(
      current.lastOpenedAt,
      row.lastOpenedAt,
    );
    if (openingEnvironmentIds.has(row.id)) {
      const protectedStatus = current.status;
      Object.assign(current, row);
      current.status = protectedStatus;
      current.lastOpenedAt = lastOpenedAt;
      return current;
    }
    Object.assign(current, row);
    current.lastOpenedAt = lastOpenedAt;
    return current;
  });
  // Keep the table data reference stable when only row details have changed.
  if (nextRows.length !== envs.value.length || nextRows.some((row, index) => row !== envs.value[index])) {
    envs.value = nextRows;
  }
  lastEnvironmentRefreshAt = Date.now();
}
async function load() {
  const generation = ++environmentLoadGeneration;
  const scope = environmentRequestScope();
  environmentLoading.value = true;
  environmentLoadError.value = "";
  try {
    const [environmentPage, nextGroups, nextProxies] = await Promise.all([
      window.kernel.list({
        ...environmentFilters(),
        page: currentPage.value,
        pageSize: pageSize.value,
      }),
      window.kernel.listGroups(),
      window.kernel.listProxies({ includeBindings: page.value === "proxies" }),
    ]);
    if (generation !== environmentLoadGeneration || scope !== environmentRequestScope()) return;
    applyEnvironmentPage(environmentPage);
    groups.value = nextGroups;
    proxies.value = nextProxies;
  } catch (error) {
    if (generation === environmentLoadGeneration && scope === environmentRequestScope()) {
      environmentLoadError.value = cleanIpcError(error, "加载失败，请点击刷新重试");
    }
    throw error;
  } finally {
    if (generation === environmentLoadGeneration && scope === environmentRequestScope()) {
      environmentLoading.value = false;
    }
  }
}
function kernelDisplayName(kernel) {
  const name = String(kernel.name || "").trim();
  const major = String(kernel.version || "").match(/^\d+/)?.[0];
  return /^Chromium(?:\s|$)/i.test(name) && major
    ? `Chromium ${major}`
    : name || "浏览器内核";
}
const filteredKernels = computed(() => {
  const keyword = kernelQuery.value.trim().toLowerCase();
  return kernels.value.filter((item) => {
    const statusMatched =
      kernelStatusFilter.value === "all" ||
      (kernelStatusFilter.value === "installed" && item.installed) ||
      (kernelStatusFilter.value === "not-installed" && !item.installed);
    const keywordMatched =
      !keyword ||
      [item.name, item.version, item.platform, item.fileName]
        .join(" ")
        .toLowerCase()
        .includes(keyword);
    return statusMatched && keywordMatched;
  });
});
const paginatedKernels = computed(() =>
  filteredKernels.value.slice(
    (kernelCurrentPage.value - 1) * kernelPageSize.value,
    kernelCurrentPage.value * kernelPageSize.value,
  ),
);
const selectedKernelIds = computed(
  () => new Set(selectedKernels.value.map((item) => String(item.id))),
);
const selectableVisibleKernels = computed(() =>
  paginatedKernels.value.filter((item) => item.installed),
);
const allVisibleKernelsSelected = computed(
  () =>
    selectableVisibleKernels.value.length > 0 &&
    selectableVisibleKernels.value.every((item) =>
      selectedKernelIds.value.has(String(item.id)),
    ),
);
const someVisibleKernelsSelected = computed(
  () =>
    !allVisibleKernelsSelected.value &&
    selectableVisibleKernels.value.some((item) =>
      selectedKernelIds.value.has(String(item.id)),
    ),
);
function toggleKernelSelection(row, checked) {
  const id = String(row.id);
  selectedKernels.value = checked
    ? [...selectedKernels.value.filter((item) => String(item.id) !== id), row]
    : selectedKernels.value.filter((item) => String(item.id) !== id);
}
function toggleVisibleKernelSelection(checked) {
  const visibleIds = new Set(
    selectableVisibleKernels.value.map((item) => String(item.id)),
  );
  const retained = selectedKernels.value.filter(
    (item) => !visibleIds.has(String(item.id)),
  );
  selectedKernels.value = checked
    ? [...retained, ...selectableVisibleKernels.value]
    : retained;
}
async function loadKernels() {
  if (!hasFeaturePermission("kernel.view")) return;
  kernelLoading.value = true;
  try {
    kernels.value = await window.kernel.listKernels();
    form.kernel = bundledKernel.id;
  } catch (error) {
    ElMessage.error(error.message || "内核列表加载失败");
  } finally {
    kernelLoading.value = false;
  }
}
const filteredExtensions = computed(() => {
  const keyword = extensionQuery.value.trim().toLowerCase();
  return extensions.value.filter((item) => {
    const sourceMatched =
      extensionSourceFilter.value === "all" ||
      item.source === extensionSourceFilter.value;
    return (
      sourceMatched &&
      (!keyword ||
        [item.name, item.version, item.description, item.id]
          .join(" ")
          .toLowerCase()
          .includes(keyword))
    );
  });
});
const paginatedExtensions = computed(() =>
  filteredExtensions.value.slice(
    (extensionCurrentPage.value - 1) * extensionPageSize.value,
    extensionCurrentPage.value * extensionPageSize.value,
  ),
);
async function loadExtensions() {
  extensionLoading.value = true;
  try {
    extensions.value = await window.kernel.listExtensions();
  } catch (error) {
    ElMessage.error(cleanIpcError(error, "插件列表加载失败"));
  } finally {
    extensionLoading.value = false;
  }
}
async function uploadExtension() {
  try {
    const rows = await window.kernel.uploadExtension();
    if (rows) {
      extensions.value = rows;
      ElMessage.success("插件已添加，并设为环境默认安装");
    }
  } catch (error) {
    ElMessage.error(cleanIpcError(error, "插件添加失败"));
  }
}
function openExtensionAddDialog() {
  extensionAddMethod.value = "store";
  extensionStoreSource.value = "";
  extensionLocalPath.value = "";
  extensionDragActive.value = false;
  extensionAddDialogVisible.value = true;
}
async function chooseExtensionFolder() {
  try {
    const selected = await window.kernel.selectExtensionFolder();
    if (selected) extensionLocalPath.value = selected;
  } catch (error) {
    ElMessage.error(error.message || "无法选择插件文件夹");
  }
}
function leaveExtensionFolderDrop() {
  extensionDragActive.value = false;
}
function dropExtensionFolder(event) {
  extensionDragActive.value = false;
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  try {
    const source = window.kernel.getPathForFile?.(file) || file.path || "";
    if (!source)
      return ElMessage.warning("无法读取该文件夹，请点击控件进行选择");
    extensionLocalPath.value = source;
  } catch (error) {
    ElMessage.error(error.message || "无法读取拖入的文件夹");
  }
}
async function submitExtensionAdd() {
  if (extensionAdding.value) return;
  const fromStore = extensionAddMethod.value === "store";
  const source = (fromStore ? extensionStoreSource.value : extensionLocalPath.value).trim();
  if (!source) return ElMessage.warning(fromStore ? "请输入谷歌商城插件链接或插件 ID" : "请选择或拖入本地插件文件夹");
  extensionAdding.value = true;
  try {
    const rows = fromStore
      ? await window.kernel.installExtensionFromStore(source)
      : await window.kernel.uploadExtensionSource(source);
    if (!rows) return;
    extensions.value = rows;
    ElMessage.success("插件已添加");
    extensionAddDialogVisible.value = false;
  } catch (error) {
    ElMessage.error(cleanIpcError(error, "插件添加失败"));
  } finally {
    extensionAdding.value = false;
  }
}
async function toggleExtension(row, enabled) {
  try {
    extensions.value = await window.kernel.updateExtension({
      id: row.id,
      enabled,
    });
    ElMessage.success(enabled ? "已开启自动装入" : "已关闭自动装入");
  } catch (error) {
    ElMessage.error(cleanIpcError(error, "插件状态修改失败"));
  }
}
async function deleteExtension(row) {
  try {
    await confirmAction(t("确定删除插件“{0}”吗？", row.name), "删除插件", {
      type: "warning",
      confirmButtonText: "删除",
      cancelButtonText: "取消",
    });
    extensions.value = await window.kernel.deleteExtension(row.id);
    ElMessage.success("插件已删除");
  } catch (error) {
    if (error !== "cancel" && error !== "close")
      ElMessage.error(cleanIpcError(error, "插件删除失败"));
  }
}
async function downloadKernel(row) {
  downloadingKernelId.value = row.id;
  try {
    kernels.value = await window.kernel.downloadKernel(row.id);
    ElMessage.success("内核已安装");
  } catch (error) {
    ElMessage.error(error.message || "内核下载失败");
  } finally {
    downloadingKernelId.value = "";
  }
}
async function uploadKernel() {
  try {
    const versionResult = await promptAction(
      "请输入内核版本，例如 152.0.1",
      "上传内核",
      {
        inputPattern: /^[\w.-]{1,50}$/,
        inputErrorMessage: "版本格式不正确",
        confirmButtonText: "下一步",
        cancelButtonText: "取消",
        closeOnClickModal: false,
      },
    );
    const nameResult = await promptAction(
      "请输入列表中显示的内核名称",
      "内核名称",
      {
        inputValue: `Chromium ${versionResult.value}`,
        confirmButtonText: "选择 ZIP 文件",
        cancelButtonText: "取消",
        closeOnClickModal: false,
      },
    );
    const result = await window.kernel.uploadKernel({
      version: versionResult.value,
      name: nameResult.value,
    });
    if (result) {
      kernels.value = result;
      ElMessage.success("内核已上传到服务器");
    }
  } catch (error) {
    if (error !== "cancel" && error !== "close")
      ElMessage.error(error.message || "上传失败");
  }
}
async function deleteKernel(row) {
  try {
    await confirmAction(
      t("确定删除本机的 {0} 吗？服务器内核会保留，需要时可以重新下载。", row.name),
      "删除本地内核",
      { type: "warning", confirmButtonText: "删除", cancelButtonText: "取消" },
    );
    kernels.value = await window.kernel.deleteKernel(row.id);
    ElMessage.success("本地内核已删除");
  } catch (error) {
    if (error !== "cancel" && error !== "close")
      ElMessage.error(error.message || "删除失败");
  }
}

function onKernelSelectionChange(rows) {
  selectedKernels.value = rows;
}

async function batchDeleteKernels() {
  const rows = selectedKernels.value.filter((item) => item.installed);
  if (!rows.length) return;
  try {
    await confirmAction(
      t("确定删除选中的 {0} 个本地内核吗？服务器内核会保留。", rows.length),
      "批量删除本地内核",
      { type: "warning", confirmButtonText: "删除", cancelButtonText: "取消" },
    );
    await Promise.all(rows.map((item) => window.kernel.deleteKernel(item.id)));
    selectedKernels.value = [];
    await loadKernels();
    ElMessage.success(t("已删除 {0} 个内核", rows.length));
  } catch (error) {
    if (error !== "cancel" && error !== "close")
      ElMessage.error(error.message || "内核删除失败");
  }
}
const formatKernelSize = (bytes) =>
  !bytes
    ? "内置"
    : `${(Number(bytes) / 1024 / 1024).toFixed(Number(bytes) > 1024 * 1024 * 1024 ? 0 : 1)} MB`;
async function refreshData() {
  if (refreshingData.value) return;
  refreshingData.value = true;
  try {
    await load();
    ElMessage.success("刷新成功");
  } catch (error) {
    ElMessage.error(error?.message || "刷新失败，请稍后重试");
  } finally {
    refreshingData.value = false;
  }
}
async function loadWindowSyncStatus() {
  if (syncStarting.value) return;
  const wasActive = syncStatus.active;
  try {
    const status = await window.kernel.getWindowSyncStatus();
    if (syncStarting.value || syncStatus.active !== wasActive) return;
    Object.assign(
      syncStatus,
      status || { active: false, masterId: "", followerIds: [] },
    );
    if (status?.active) {
      syncMasterId.value = status.masterId || "";
      syncFollowerIds.value = Array.isArray(status.followerIds)
        ? [...status.followerIds]
        : [];
    }
  } catch {}
}
async function startWindowSync() {
  if(syncStarting.value)return;
  if(!syncMasterId.value||!syncFollowerIds.value.length)return ElMessage.warning('请选择主控环境及跟随环境');
  const selected=syncSelection.value.map(row=>({...row}));
  syncStarting.value=true;
  try{
    const launchable=selected.filter(row=>row.status!=='running');
    if(launchable.length&&!hasFeaturePermission('environment.run'))throw new Error('当前账号没有启动环境的权限，请选择已运行的环境');
    launchable.forEach(row=>{openingEnvironmentIds.add(row.id);setEnvironmentLaunchProgress(row,4,'等待启动同步');});
    const results=await Promise.allSettled(launchable.map(row=>window.kernel.open(row.id)));
    const failures=[];
    results.forEach((result,index)=>{const row=launchable[index];openingEnvironmentIds.delete(row.id);clearEnvironmentLaunchProgress(row.id);if(result.status==='fulfilled'){Object.assign(row,result.value||{},{status:'running'});const saved=syncSelection.value.find(r=>r.id===row.id);if(saved)Object.assign(saved,row);}else failures.push(`${row.name||row.id}：${cleanIpcError(result.reason)}`);});
    if(failures.length)throw new Error(t("{0} 个环境启动失败，尚未开始同步。{1}", failures.length, failures.slice(0,2).join('；')));
    const status=await window.kernel.startWindowSync({masterId:String(syncMasterId.value),followerIds:Array.from(syncFollowerIds.value,String)});
    Object.assign(syncStatus,status);syncSetupVisible.value=false;
    await openSyncPanel();ElMessage.success(t("窗口同步已启动，共 {0} 个环境", selected.length));
  }catch(error){ElMessage.error(cleanIpcError(error));}finally{syncStarting.value=false;requestRuntimeRefresh();}
}
async function loadApiSettings() {
  try {
    Object.assign(apiSettings, await window.kernel.getApiSettings());
  } catch (e) {
    ElMessage.error(e.message || String(e));
  }
}
function canManageEnvironment(row) { return row?.cloudPermission !== 'viewer'; }
const localEnvironmentPermissions=new Set(['environment.view','environment.create','environment.edit','environment.run','environment.delete','environment.assign','group.view','group.manage','group.create','group.edit','group.delete','proxy.view','proxy.manage','proxy.create','proxy.edit','proxy.check','proxy.delete','kernel.view','kernel.download','api.use','sync.use','settings.view','extension.view','extension.create','extension.edit','extension.delete']);
const hasFeaturePermission = permission => localEnvironmentPermissions.has(permission);
const canCreateEnvironments = computed(() =>
  hasFeaturePermission("environment.create"),
);
async function saveAutomationApiSettings() {
  apiSaving.value = true;
  try {
    Object.assign(
      apiSettings,
      await window.kernel.saveApiSettings({ ...apiSettings, port: apiPortDraft.value, enabled: true }),
    );
    ElMessage.success(
      apiSettings.enabled ? "API 服务已启动" : "API 服务已关闭",
    );
  } catch (e) {
    ElMessage.error(e.message || String(e));
    await loadApiSettings();
  } finally {
    apiSaving.value = false;
  }
}
async function copyApiText(value, message = "已复制") {
  try {
    await navigator.clipboard.writeText(String(value));
    ElMessage.success(message);
  } catch {
    ElMessage.error("复制失败");
  }
}
const apiBaseUrl = computed(
  () => `http://${apiSettings.host}:${apiSettings.port}/api/v1`,
);
const apiListExample = computed(
  () =>
    `curl ${apiBaseUrl.value}/environments`,
);
const apiStartExample = computed(
  () =>
    `curl -X POST ${apiBaseUrl.value}/environments/{id}/start`,
);
const fullEnvironmentBodyExample = {
  name: "API 新建环境",
  kernel: "",
  groupId: "",
  notes: "",
  tags: [],
  startUrl: "",
  proxy: {
    id: "",
    type: "none",
    host: "",
    port: 0,
    username: "",
    password: "",
  },
  userAgent: "",
  vendor: "random",
  model: "auto",
  cpuThreads: 0,
  memoryGB: 0,
  localeOverride: "",
  timezoneOverride: "",
  webRtcMode: "disable",
  canvasMode: "on",
  audioIsolation: "on",
  portScanProtection: "on",
  nativeResolution: true,
  preserveSession: true,
  accounts: [],
  environmentCookies: "",
};
const fullEnvironmentBodyDocs = {
  name: "环境名称",
  kernel: "浏览器内核 ID，可从内核管理列表获取；首次使用时从随附内核包安装",
  groupId: "所属分组 ID，留空表示未分组",
  notes: "环境备注内容",
  tags: "环境标签数组，可填写多个标签",
  startUrl: "启动后打开的页面，留空则不额外打开",
  proxy: "代理配置对象，支持 id、type、host、port、username、password",
  userAgent: "自定义 User-Agent，留空使用当前内核默认值",
  vendor: "显卡厂商策略，可选 real、random、amd、intel、nvidia",
  model: "显卡型号，可填写具体型号或 auto 自动匹配",
  cpuThreads: "CPU 逻辑核心数，0 表示自动匹配",
  memoryGB: "内存容量 GB，0 表示自动匹配",
  localeOverride: "语言，例如 en-US；留空表示跟随代理 IP",
  timezoneOverride: "IANA 时区，例如 America/Los_Angeles；留空表示跟随代理 IP",
  webRtcMode: "WebRTC 策略，可选 disable、proxy_only、default",
  canvasMode: "Canvas 保护策略，可选 auto、on、off",
  audioIsolation: "音频指纹隔离策略，可选 auto、on、off",
  portScanProtection: "端口扫描保护策略，可选 auto、on、off",
  nativeResolution: "是否使用本机分辨率",
  preserveSession: "是否保留代理账号原有的会话标识",
  accounts: "账号平台数组，每项支持名称、地址、账号、密码和 Cookie",
  environmentCookies: "环境级 Cookie，支持 JSON 或 Netscape Cookie 文本",
};
const apiEndpoints = [
  {
    method: "GET",
    path: "/environments",
    title: "获取环境列表",
    description:
      "获取全部环境的精简摘要，不返回密码、Cookie、本机路径和内部日志。",
  },
  {
    method: "GET",
    path: "/environments/{id}",
    title: "获取环境详情",
    description: "根据环境 ID 获取单个环境的详细信息。",
    id: true,
  },
  {
    method: "POST",
    path: "/environments",
    title: "创建环境",
    description:
      "创建新的独立浏览器环境，支持与创建页面一致的代理、硬件、语言、指纹保护、账号和会话配置；创建后不会自动启动。",
    dangerous: true,
    body: { ...fullEnvironmentBodyExample },
    bodyDocs: fullEnvironmentBodyDocs,
  },
  {
    method: "PATCH",
    path: "/environments/{id}",
    title: "修改环境",
    description:
      "修改环境完整配置。只需要提交希望修改的字段，未提交字段保持原值。",
    id: true,
    body: { ...fullEnvironmentBodyExample, name: "新的环境名称" },
    bodyDocs: fullEnvironmentBodyDocs,
  },
  {
    method: "POST",
    path: "/environments/action",
    title: "环境操作",
    description: "统一启动、关闭或永久删除环境。ids 支持一个或多个环境 ID；逐项返回成功或失败，一个失败不会中断其他环境。删除不可恢复。",
    dangerous: true,
    body: { action: "start", ids: [] },
    bodyDocs: { action: "start 启动 / stop 关闭 / delete 永久删除", ids: "非空环境 ID 数组，支持短 ID；重复值只处理一次。返回 total、succeeded、failed 和 results；每项包含 id、success、data 或 message。" },
  },
  {
    method: "GET",
    path: "/groups",
    title: "获取分组列表",
    description: "获取当前已有的全部环境分组。",
  },
  {
    method: "GET",
    path: "/proxies",
    title: "获取代理列表",
    description:
      "获取代理库列表及检测状态（包含代理认证信息）。可选 q 搜索名称、主机或国家。传 page 或 pageSize 时返回 items、total、page、pageSize；不传分页参数时保持数组格式。",
    query: "q=&page=1&pageSize=50",
  },
  {
    method: "GET",
    path: "/environments/{id}/accounts",
    title: "获取环境账号列表",
    id: true,
    description:
      "返回账号 ID、平台、地址、用户名及 hasPassword、hasCookies；不返回密码和 Cookie。旧账号也可直接管理。",
  },
  {
    method: "GET",
    path: "/environments/{id}/accounts/{accountId}",
    title: "获取账号详情",
    id: true,
    accountId: true,
    description:
      "通过账号列表返回的完整账号 ID 获取详情，密码和 Cookie 不返回。",
  },
  {
    method: "POST",
    path: "/environments/{id}/accounts",
    title: "添加环境账号",
    id: true,
    description: "向环境添加一个网站账号，保留其他账号，保存在本机。",
    body: {
      platformName: "Google",
      accountName: "主账号",
      accountUrl: "https://accounts.google.com",
      accountUsername: "",
      accountPassword: "",
      accountCookies: "",
    },
    bodyDocs: {
      platformName: "平台名称",
      accountName: "账号备注名称",
      accountUrl: "网站登录地址",
      accountUsername: "登录用户名",
      accountPassword: "登录密码（仅写入）",
      accountCookies: "Cookie 文本（仅写入）",
    },
  },
  {
    method: "PATCH",
    path: "/environments/{id}/accounts/{accountId}",
    title: "修改单个账号",
    id: true,
    accountId: true,
    description:
      "只更新提交的字段。支持添加账号的六个字段；省略密码和 Cookie 会保留原值，传空字符串可清空。",
    body: { accountUsername: "new-user" },
    bodyDocs: { accountUsername: "新的登录用户名，其他字段保持原值" },
  },
  {
    method: "DELETE",
    path: "/environments/{id}/accounts/{accountId}",
    title: "删除单个账号",
    id: true,
    accountId: true,
    dangerous: true,
    description:
      "删除环境保存的指定账号配置；已运行浏览器中的登录状态需另行退出。",
  },
  {
    method: "GET",
    path: "/proxies/{id}",
    title: "获取代理详情",
    id: true,
    idLabel: "代理 ID",
    description:
      "返回代理库中的完整配置，包括认证信息。代理 ID 使用列表返回的完整 ID。",
  },
  {
    method: "POST",
    path: "/proxies",
    title: "添加代理",
    description: "添加代理到代理库，支持 HTTP 和 SOCKS5。",
    body: {
      name: "我的代理",
      type: "socks5",
      host: "127.0.0.1",
      port: 1080,
      username: "",
      password: "",
    },
    bodyDocs: {
      name: "代理名称，可省略",
      type: "http 或 socks5，默认 http",
      host: "代理主机，不带协议前缀",
      port: "1 到 65535 的整数",
      username: "认证用户名，可为空",
      password: "认证密码，可为空",
    },
  },
  {
    method: "PATCH",
    path: "/proxies/{id}",
    title: "修改代理",
    id: true,
    idLabel: "代理 ID",
    description:
      "只修改提交的字段，支持 name、type、host、port、username、password。复用界面的关联环境更新流程；运行中的浏览器需重新启动才能使用新配置。",
    body: { name: "新的代理名称" },
    bodyDocs: { name: "新的名称；未提交的认证信息保持原值" },
  },
  {
    method: "DELETE",
    path: "/proxies/{id}",
    title: "删除代理",
    id: true,
    idLabel: "代理 ID",
    dangerous: true,
    description:
      "从代理库删除。与界面一致，已绑定环境保留原代理配置；可通过修改环境传 proxy: none 解除。",
  },
  {
    method: "POST",
    path: "/proxies/import",
    title: "批量导入代理",
    description:
      "一次提交 1 到 500 个代理，先校验整批格式再保存。按类型、主机、端口和用户名去重，返回 added 和 skipped。",
    body: {
      proxies: [
        {
          name: "代理一",
          type: "socks5",
          host: "127.0.0.1",
          port: 1080,
          username: "",
          password: "",
        },
      ],
    },
    bodyDocs: { proxies: "代理对象数组，字段与添加代理一致" },
  },
  {
    method: "POST",
    path: "/proxies/{id}/check",
    title: "检测代理连接",
    id: true,
    idLabel: "代理 ID",
    description:
      "使用已保存的代理访问 IP 检测服务，返回 ip、country、city 和 latency 等检测结果。检测可能需要一分钟，不修改代理库配置。",
  },
  {
    method: "PATCH",
    path: "/environments/{id}/proxy",
    title: "绑定环境代理",
    id: true,
    description:
      "将代理库中的代理绑定到已停止的环境。运行中的环境返回 409，请先停止再修改。",
    body: { proxyId: "" },
    bodyDocs: {
      proxyId: "代理列表中的完整 ID；空字符串表示解除绑定并使用直连",
    },
  },
  {
    method: "DELETE",
    path: "/environments/{id}/proxy",
    title: "解除环境代理",
    id: true,
    dangerous: true,
    description: "清除已停止环境的代理配置并切换为直连，保留代理库中的代理。",
  },
  {
    method: "POST",
    path: "/environments/batch/proxy",
    title: "批量更换环境代理",
    description:
      "先校验全部环境的权限和停止状态，再逐个保存。返回 updated、failed 和每个环境的 results，可按结果重试失败的环境。",
    body: { ids: [], proxyId: "" },
    bodyDocs: {
      ids: "1 到 500 个环境 ID，支持短 ID，自动去重",
      proxyId: "完整代理 ID；空字符串表示全部解除代理",
    },
  },
];
const selectedApiEndpoint = ref(apiEndpoints[0]);
const annotatedApiBody = computed(() => {
  const body = selectedApiEndpoint.value.body || {};
  const entries = Object.entries(body);
  const displayWidth = (value) =>
    Array.from(value).reduce(
      (width, character) =>
        width + (/[^\u0000-\u00ff]/.test(character) ? 2 : 1),
      0,
    );
  const lines = entries.map(([key, value], index) => {
    const renderedValue = JSON.stringify(value);
    const comma = index < entries.length - 1 ? "," : "";
    return {
      content: `  "${key}": ${renderedValue}${comma}`,
      description: t(selectedApiEndpoint.value.bodyDocs?.[key] || "请求参数"),
    };
  });
  const descriptionColumn =
    Math.max(0, ...lines.map((line) => displayWidth(line.content))) + 4;
  return `{\n${lines.map((line) => `${line.content}${" ".repeat(descriptionColumn - displayWidth(line.content))}---- ${line.description}`).join("\n")}\n}`;
});
const filteredApiEndpoints = computed(() => {
  const keyword = apiEndpointQuery.value.trim().toLowerCase();
  if (!keyword) return apiEndpoints;
  return apiEndpoints.filter((endpoint) =>
    [t(endpoint.title), endpoint.method, endpoint.path, t(endpoint.description)]
      .join(" ")
      .toLowerCase()
      .includes(keyword),
  );
});
const apiCategories = [
  {
    key: "environments",
    title: "环境管理",
    description: "创建、修改、启动和关闭环境",
  },
  {
    key: "accounts",
    title: "网站账号",
    description: "查看账号，单独添加、修改和删除",
  },
  {
    key: "proxies",
    title: "代理库",
    description: "增删改查、批量导入和连接检测",
  },
  {
    key: "bindings",
    title: "代理绑定",
    description: "绑定、解除和批量更换环境代理",
  },
  { key: "groups", title: "环境分组", description: "查询已有分组" },
];
function apiCategoryKey(endpoint) {
  if (endpoint.path.includes("/accounts")) return "accounts";
  if (endpoint.path.endsWith("/proxy")) return "bindings";
  if (endpoint.path.startsWith("/proxies")) return "proxies";
  if (endpoint.path.startsWith("/groups")) return "groups";
  return "environments";
}
const apiCategoryCards = computed(() =>
  apiCategories.map((category) => ({
    ...category,
    endpoints: apiEndpoints.filter(
      (endpoint) => apiCategoryKey(endpoint) === category.key,
    ),
  })),
);
const apiNavigationGroups = computed(() =>
  apiCategories
    .map((category) => ({
      ...category,
      endpoints: filteredApiEndpoints.value.filter(
        (endpoint) => apiCategoryKey(endpoint) === category.key,
      ),
    }))
    .filter((category) => category.endpoints.length),
);
const selectedApiCategory = computed(
  () =>
    apiCategories.find(
      (category) => category.key === apiCategoryKey(selectedApiEndpoint.value),
    )?.title || "接口详情",
);
function openApiCategory(category) {
  apiEndpointQuery.value = "";
  selectApiEndpoint(category.endpoints[0]);
  page.value = "api-docs";
}
watch(apiDebugId, () => {
  apiDebugAccountId.value = "";
});
const selectedApiPath = computed(() => {
  const environmentId = apiDebugId.value.trim();
  const path = selectedApiEndpoint.value.path
    .replace("{id}", environmentId ? encodeURIComponent(environmentId) : "{id}")
    .replace(
      "{accountId}",
      apiDebugAccountId.value.trim()
        ? encodeURIComponent(apiDebugAccountId.value.trim())
        : "{accountId}",
    );
  return (
    path +
    (selectedApiEndpoint.value.query && apiDebugQuery.value.trim()
      ? `?${apiDebugQuery.value.trim().replace(/^\?/, "")}`
      : "")
  );
});
const apiCodeLanguages = ["Shell", "JavaScript", "Python", "HTTP"];
const apiCodeExamples = computed(() => {
  const endpoint = selectedApiEndpoint.value;
  const url = `${apiBaseUrl.value}${selectedApiPath.value}`;
  const method = endpoint.method;
  const bodyText = apiDebugBody.value.trim();
  const shellBody =
    bodyText && ["POST", "PATCH"].includes(method)
      ? ` -d '${bodyText.replace(/'/g, "'\\''").replace(/\s+/g, " ")}'`
      : "";
  const jsBody =
    bodyText && ["POST", "PATCH"].includes(method)
      ? `,\n  body: JSON.stringify(${bodyText})`
      : "";
  const pythonBody =
    bodyText && ["POST", "PATCH"].includes(method)
      ? `,\n    json=${bodyText}`
      : "";
  return {
    Shell: `curl -X ${method} -H "Content-Type: application/json"${shellBody} "${url}"`,
    JavaScript: `const response = await fetch("${url}", {\n  method: "${method}",\n  headers: {\n    "Content-Type": "application/json"\n  }${jsBody}\n});\n\nconsole.log(await response.json());`,
    Python: `import requests\n\nresponse = requests.${method.toLowerCase()}(\n    "${url}",\n    headers={\n        "Content-Type": "application/json",\n    }${pythonBody}\n)\nprint(response.json())`,
    HTTP: `${method} ${selectedApiPath.value} HTTP/1.1\nHost: ${apiSettings.host}:${apiSettings.port}\nContent-Type: application/json${bodyText ? `\n\n${bodyText}` : ""}`,
  };
});
const activeApiCode = computed(
  () => apiCodeExamples.value[apiCodeLanguage.value],
);
function apiDirectoryIcon(category, endpoint) {
  if (!endpoint) return category === 'accounts' ? ApiUser : category === 'proxies' ? ApiCode : ApiDatabase;
  if (endpoint.method === 'DELETE') return ApiClipboard;
  if (endpoint.method === 'PATCH') return ApiLink;
  if (category === 'accounts') return endpoint.method === 'POST' ? ApiUsers : ApiClipboard;
  return endpoint.path.endsWith('/action') ? ApiCode : ApiDatabase;
}
function clearApiRunner() { apiDebugResponse.value = ''; apiDebugStatus.value = ''; apiDebugId.value = ''; apiDebugAccountId.value = ''; apiDebugQuery.value = ''; apiDebugBody.value = selectedApiEndpoint.value.body ? JSON.stringify(selectedApiEndpoint.value.body, null, 2) : ''; }
const apiResponseExample = `{
  "code": 0,
  "data": {}
}`;
function selectApiEndpoint(endpoint) {
  if (Boolean(endpoint.idLabel) !== Boolean(selectedApiEndpoint.value.idLabel))
    apiDebugId.value = "";
  if (!endpoint.accountId) apiDebugAccountId.value = "";
  selectedApiEndpoint.value = endpoint;
  apiDebugQuery.value = endpoint.query || "";
  apiDebugBody.value = endpoint.body
    ? JSON.stringify(endpoint.body, null, 2)
    : "";
  apiDebugResponse.value = "";
  apiDebugStatus.value = "";
}
async function runApiDebug() {
  const endpoint = selectedApiEndpoint.value;
  if (endpoint.id && !apiDebugId.value.trim())
    return ElMessage.warning(t("请先填写{0}", t(endpoint.idLabel || "环境 ID")));
  if (endpoint.accountId && !apiDebugAccountId.value.trim())
    return ElMessage.warning("请先填写账号 ID");
  if (endpoint.dangerous) {
    try {
      await confirmAction(
        t("“{0}”会真实执行，确定继续吗？", t(endpoint.title)),
        "确认调试",
        {
          confirmButtonText: "继续执行",
          cancelButtonText: "取消",
          type: "warning",
        },
      );
    } catch {
      return;
    }
  }
  let body;
  if (apiDebugBody.value.trim()) {
    try {
      body = JSON.parse(apiDebugBody.value);
    } catch {
      return ElMessage.error("Body 不是有效的 JSON");
    }
  }
  apiDebugging.value = true;
  apiDebugResponse.value = "";
  const startedAt = performance.now();
  try {
    const response = await fetch(
      `${apiBaseUrl.value}${selectedApiPath.value}`,
      {
        method: endpoint.method,
        headers: {
          "Content-Type": "application/json",
        },
        body:
          ["POST", "PATCH"].includes(endpoint.method) && body !== undefined
            ? JSON.stringify(body)
            : undefined,
      },
    );
    const text = await response.text();
    try {
      apiDebugResponse.value = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      apiDebugResponse.value = text;
    }
    apiDebugStatus.value = `${response.status} ${response.ok ? "成功" : "失败"} · ${Math.round(performance.now() - startedAt)} ms`;
  } catch (e) {
    apiDebugStatus.value = "请求失败";
    apiDebugResponse.value = e.message || String(e);
  } finally {
    apiDebugging.value = false;
  }
}
const groupName = (id) =>
  groups.value.find((group) => group.id === id)?.name || t("未分组");
function openGroupDialog(group = null) {
  Object.assign(editingGroup, {
    id: group?.id || "",
    name: group?.name || "",
    remark: group?.remark || "",
  });
  groupDialogVisible.value = true;
}
async function saveGroup() {
  try {
    await window.kernel.saveGroup({ ...editingGroup });
    groups.value = await window.kernel.listGroups();
    groupDialogVisible.value = false;
    ElMessage.success("分组已保存");
  } catch (e) {
    ElMessage.error(cleanIpcError(e, "保存分组失败，请稍后重试"));
  }
}
function openGroupRemarkEditor(group) {
  Object.assign(groupRemarkEdit, {
    id: group.id,
    name: group.name || "",
    remark: group.remark || "",
  });
  groupRemarkDialogVisible.value = true;
}
async function saveGroupRemark() {
  groupRemarkSaving.value = true;
  try {
    await window.kernel.saveGroup({
      id: groupRemarkEdit.id,
      name: groupRemarkEdit.name,
      remark: groupRemarkEdit.remark,
    });
    groups.value = await window.kernel.listGroups();
    groupRemarkDialogVisible.value = false;
    ElMessage.success("分组备注已保存");
  } catch (e) {
    ElMessage.error(e.message || String(e));
  } finally {
    groupRemarkSaving.value = false;
  }
}
async function deleteGroup(group) {
  try {
    await confirmAction(t("删除分组“{0}”？其中的环境会移至“未分组”，环境本身会保留。", group.name), "删除分组", { type: "warning" });
    await window.kernel.deleteGroup(group.id);
    await load();
    ElMessage.success("分组已删除");
  } catch (e) {
    if (e === "cancel" || e === "close") return;
    ElMessage.error(cleanIpcError(e, "删除分组失败，请稍后重试"));
  }
}
async function batchDeleteGroups() {
  const rows = [...selectedGroups.value];
  if (!rows.length) return;
  try {
    await confirmAction(
      t("确定删除选中的 {0} 个分组吗？分组内的环境将移动到未分组。", rows.length),
      "批量删除分组",
      {
        type: "warning",
        confirmButtonText: "删除",
        cancelButtonText: "取消",
        closeOnClickModal: false,
      },
    );
    const results = await Promise.allSettled(
      rows.map((group) => window.kernel.deleteGroup(group.id)),
    );
    const failed = results.filter((result) => result.status === "rejected");
    clearGroupSelection();
    await load();
    if (failed.length) {
      ElMessage.warning(
        t("已删除 {0} 个，{1} 个删除失败", rows.length - failed.length, failed.length),
      );
    } else {
      ElMessage.success(t("已删除 {0} 个分组", rows.length));
    }
  } catch (error) {
    if (error !== "cancel" && error !== "close")
      ElMessage.error(error?.message || "批量删除失败");
  }
}
function clearGroupSelection() {
  selectedGroups.value = [];
}
async function assignGroup(row, groupId) {
  try {
    await window.kernel.assignGroup({ id: row.id, groupId });
    row.groupId = groupId;
    ElMessage.success("环境分组已更新");
  } catch (e) {
    ElMessage.error(e.message);
  }
}
const accountCards = ref(null);
async function addEditorAccount() {
  addAccount(accountEdit);
  await nextTick();
  const added = accountCards.value?.querySelector(".account-entry-card:last-of-type");
  added?.scrollIntoView({ block: "nearest" });
  added?.querySelector("input")?.focus({ preventScroll: true });
}
async function openAccountEditor(row) {
  let latestRow;
  try {
    const details = await window.kernel.getEnvironment(row.id);
    latestRow = details?.row || row;
    Object.assign(row, latestRow);
  } catch (error) {
    ElMessage.error(error.message || "账号信息加载失败");
    return;
  }
  const accounts = rowAccounts(latestRow);
  Object.assign(accountEdit, {
    id: latestRow.id,
    accounts: accounts.length
      ? accounts.map((account) => ({
          ...createEmptyAccount(),
          ...account,
          accountName:
            String(account.accountName || "").trim() ||
            accountPlatformDomain(account.accountUrl) ||
            String(account.platformName || "").trim() ||
            "自定义平台",

          accountUrl: normalizePlatformUrl(account.accountUrl),
        }))
      : [],
    startUrl: latestRow.startUrl || "",
  });
  accountDialogVisible.value = true;
  accountCookieLoading.value = false;
}
async function saveAccountEditor() {
  accountSaving.value = true;
  try {
    const accounts = await accountsWithWebsiteIcons(accountEdit.accounts);
    const first = accounts[0] || createEmptyAccount();
    const input = {
      ...first,
      id: accountEdit.id,
      accounts,
      startUrl: accountEdit.startUrl.trim(),
      changedFields: [
        "accounts",
        "startUrl",
        "accountName",
        "accountUrl",
        "accountUsername",
        "accountPassword",
        "accountTotpSecret",
      ],
    };
    const updated = await window.kernel.updateEnvironmentConfig(input);
    const row = envs.value.find((item) => item.id === updated.id);
    if (row) Object.assign(row, updated);
    accountDialogVisible.value = false;
    ElMessage.success("账号平台已保存");
  } catch (e) {
    ElMessage.error(e.message || String(e));
  } finally {
    accountSaving.value = false;
  }
}
function openNoteEditor(row) {
  Object.assign(noteEdit, { id: row.id, notes: row.notes || "" });
  noteDialogVisible.value = true;
}
function openNameEditor(row) {
  Object.assign(nameEdit, { id: row.id, name: row.name || "" });
  nameDialogVisible.value = true;
}
async function saveNameEditor() {
  const name = nameEdit.name.trim();
  nameSaving.value = true;
  try {
    const updated = await window.kernel.updateEnvironmentConfig({
      id: nameEdit.id,
      name,
      changedFields: ["name"],
    });
    const row = envs.value.find((item) => item.id === updated.id);
    if (row) row.name = updated.name;
    nameDialogVisible.value = false;
    ElMessage.success(name ? "环境名称已保存" : "环境名称已清空");
  } catch (e) {
    ElMessage.error(e.message || String(e));
  } finally {
    nameSaving.value = false;
  }
}
function openTagEditor(row) {
  Object.assign(tagEdit, { id: row.id, tags: [...environmentTags(row)] });
  tagDialogVisible.value = true;
}
async function saveTagEditor() {
  tagSaving.value = true;
  try {
    const tags = [
      ...new Set(tagEdit.tags.map((tag) => String(tag).trim()).filter(Boolean)),
    ].slice(0, 20);
    const updated = await window.kernel.updateEnvironmentConfig({
      id: tagEdit.id,
      tags,
      changedFields: ["tags"],
    });
    const row = envs.value.find((item) => item.id === updated.id);
    if (row) row.tags = updated.tags || [];
    tagDialogVisible.value = false;
    ElMessage.success("标签已保存");
  } catch (e) {
    ElMessage.error(e.message || String(e));
  } finally {
    tagSaving.value = false;
  }
}
async function saveNoteEditor() {
  noteSaving.value = true;
  try {
    const updated = await window.kernel.updateEnvironmentConfig({
      ...noteEdit,
      changedFields: ["notes"],
    });
    const row = envs.value.find((item) => item.id === updated.id);
    if (row) row.notes = updated.notes || "";
    noteDialogVisible.value = false;
    ElMessage.success("备注已保存");
  } catch (e) {
    ElMessage.error(e.message || String(e));
  } finally {
    noteSaving.value = false;
  }
}
function openProxyLibraryDialog(proxy = null) {
  Object.assign(
    proxyLibraryForm,
    proxy ? { ...proxy, port: Number(proxy.port) || null } : {
      id: "",
      name: "",
      type: "socks5",
      host: "",
      port: null,
      username: "",
      password: "",
      exitIp: "",
      country: "",
      status: "unchecked",
      latency: 0,
    },
  );
  proxyLibraryDialogVisible.value = true;
}
function handleLibraryProxyPaste(event) {
  const text = event.clipboardData?.getData("text")?.trim();
  const match = text?.match(
    /^([^:\s]+)[:\s]+(\d{1,5})[:\s]+([^:\s]+)[:\s]+(.+)$/,
  );
  if (!match) return;
  event.preventDefault();
  Object.assign(proxyLibraryForm, {
    host: match[1],
    port: Number(match[2]),
    username: match[3],
    password: match[4].trim(),
  });
}
async function checkLibraryProxy() {
  proxyLibraryChecking.value = true;
  try {
    const result = await window.kernel.checkProxy({
      type: proxyLibraryForm.type,
      host: proxyLibraryForm.host,
      port: proxyLibraryForm.port,
      username: proxyLibraryForm.username,
      password: proxyLibraryForm.password,
      channel: "IP2Location",
    });
    if (!result?.ip) throw new Error("代理检测未返回出口 IP");
    Object.assign(proxyLibraryForm, {
      exitIp: result.ip,
      country: result.country || "",
      status: "active",
      latency: result.latency || 0,
    });
    ElMessage.success(
      !proxyLibraryForm.username && !proxyLibraryForm.password
        ? t("代理连接正常 · 免认证/IP 白名单 · {0}", result.ip)
        : "代理连接正常",
    );
  } catch (e) {
    proxyLibraryForm.status = "failed";
    ElMessage.error(friendlyProxyCheckError(e));
  } finally {
    proxyLibraryChecking.value = false;
  }
}
async function saveLibraryProxy() {
  try {
    await window.kernel.saveProxy({ ...proxyLibraryForm });
    proxies.value = await window.kernel.listProxies({ includeBindings: page.value === "proxies" });
    proxyLibraryDialogVisible.value = false;
    ElMessage.success("代理已保存");
  } catch (e) {
    ElMessage.error(e.message);
  }
}
async function deleteLibraryProxy(proxy) {
  try {
    await confirmAction(t("确定删除代理“{0}”吗？", proxy.name), "删除代理", {
      type: "warning",
      confirmButtonText: "删除",
      cancelButtonText: "取消",
    });
    await window.kernel.deleteProxy(proxy.id);
    proxies.value = await window.kernel.listProxies({ includeBindings: page.value === "proxies" });
    ElMessage.success("代理已删除");
  } catch (e) {
    if (e !== "cancel" && e !== "close")
      ElMessage.error(e.message || String(e));
  }
}
function clearProxySelection() {
  selectedProxies.value = [];
}
async function deleteSelectedProxies() {
  if (!selectedProxies.value.length) return;
  try {
    await confirmAction(
      t("确定删除选中的 {0} 个代理吗？", selectedProxies.value.length),
      "批量删除代理",
      { type: "warning", confirmButtonText: "删除", cancelButtonText: "取消" },
    );
    const result = await window.kernel.deleteProxies(
      selectedProxies.value.map((proxy) => proxy.id),
    );
    proxies.value = await window.kernel.listProxies({ includeBindings: page.value === "proxies" });
    clearProxySelection();
    ElMessage.success(t("已删除 {0} 个代理", result.deleted));
  } catch (e) {
    if (e !== "cancel" && e !== "close")
      ElMessage.error(e.message || String(e));
  }
}
async function checkSelectedProxies() {
  const rows = [...selectedProxies.value];
  if (!rows.length || proxyBatchChecking.value) return;
  proxyBatchChecking.value = true;
  let cursor = 0;
  const updates = [];
  const worker = async () => {
    while (cursor < rows.length) {
      const proxy = rows[cursor++];
      try {
        const result = await window.kernel.checkProxy({
          ...proxy,
          channel: "IP2Location",
        });
        if (!result?.ip) throw new Error("代理检测未返回出口 IP");
        updates.push({
          id: proxy.id,
          exitIp: result.ip,
          country: result.country || "",
          status: "active",
          latency: result.latency || 0,
        });
      } catch {
        updates.push({
          id: proxy.id,
          exitIp: "",
          country: "",
          status: "failed",
          latency: 0,
        });
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(4, rows.length) }, worker));
    await window.kernel.updateProxies(updates);
    proxies.value = await window.kernel.listProxies({ includeBindings: page.value === "proxies" });
    const success = updates.filter((item) => item.status === "active").length;
    clearProxySelection();
    ElMessage.success(
      t("测速完成：{0} 个可用，{1} 个失败", success, updates.length - success),
    );
  } catch (e) {
    ElMessage.error(e.message || String(e));
  } finally {
    proxyBatchChecking.value = false;
  }
}
function openBulkProxyDialog() {
  bulkProxyText.value = "";
  bulkProxyType.value = "socks5";
  bulkProxyDialogVisible.value = true;
}
async function saveBulkProxies() {
  const lines = bulkProxyText.value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const parsed = [];
  const invalid = [];
  lines.forEach((line, index) => {
    const match = line.match(
      /^([^:\s]+)[:\s]+(\d{1,5})(?:[:\s]+([^:\s]+))?(?:[:\s]+(.+))?$/,
    );
    const port = match ? Number(match[2]) : 0;
    if (!match || port < 1 || port > 65535) invalid.push(index + 1);
    else
      parsed.push({
        type: bulkProxyType.value,
        host: match[1],
        port,
        username: match[3] || "",
        password: (match[4] || "").trim(),
      });
  });
  if (invalid.length)
    return ElMessage.error(t("第 {0} 行格式不正确", invalid.slice(0, 8).join("、")));
  if (!parsed.length) return ElMessage.error("请至少输入一个代理");
  try {
    const result = await window.kernel.saveProxies(parsed);
    proxies.value = await window.kernel.listProxies({ includeBindings: page.value === "proxies" });
    bulkProxyDialogVisible.value = false;
    ElMessage.success(
      t("已添加 {0} 个代理{1}", result.added, result.skipped ? t("，跳过 {0} 个重复项", result.skipped) : ""),
    );
  } catch (e) {
    ElMessage.error(e.message);
  }
}
async function checkProxy() {
  checking.value = true;
  proxyCheckError.value = "";
  proxyResult.value = null;
  try {
    const result = await window.kernel.checkProxy({
      type: form.proxyType,
      host: form.host,
      port: form.port,
      username: form.username,
      password: form.password,
      channel: "IP2Location",
    });
    if (!result?.ip) throw new Error("代理检测未返回出口 IP");
    proxyResult.value = result;
  } catch (e) {
    proxyCheckError.value = friendlyProxyCheckError(e);
  } finally {
    checking.value = false;
  }
}
function handleProxyPaste(event) {
  const text = event.clipboardData?.getData("text")?.trim();
  if (!text) return;
  const match = text.match(
    /^([^:\s]+)[:\s]+(\d{1,5})[:\s]+([^:\s]+)[:\s]+(.+)$/,
  );
  if (!match) return;
  const port = Number(match[2]);
  if (port < 1 || port > 65535) return;
  event.preventDefault();
  form.host = match[1];
  form.port = port;
  form.username = match[3];
  form.password = match[4].trim();
  if (form.proxyType === "none") form.proxyType = "socks5";
  ElMessage.success("代理信息已自动填充");
}
async function openProxyEditor(row) {
  editingProxyAuthExpanded.value = false;
  editingProxyCheckError.value = "";
  editingProxyHasCheckResult.value = false;
  editingProxyMethod.value = "自定义";
  editingReferencedProxyId.value = "";
  editingProxyQuery.value = "";
  Object.assign(editingProxy, {
    id: row.id,
    type: row.proxyType || (row.proxyHost === "直连" ? "none" : "socks5"),
    host:
      row.proxyHost && row.proxyHost !== "直连"
        ? row.proxyHost.split(":")[0]
        : "",
    port: Number(row.proxyHost?.split(":")[1]) || null,
    username: row.proxyUsername || "",
    password: row.proxyPassword || "",
    exitIp: row.exitIp || "",
    country: row.country || "",
    timezone: "",
    city: "",
    region: "",
    latitude: "",
    longitude: "",
    latency: Number(row.latency) || 0,
  });
  proxyDialogVisible.value = true;
  try {
    const proxy = await window.kernel.getProxy(row.id);
    Object.assign(editingProxy, proxy, {
      id: row.id,
      port: Number(proxy.port) || null,
      exitIp: row.exitIp || "",
      country: row.country || "",
    });
    if (proxy.proxyLibraryId) {
      editingProxyMethod.value = "引用代理";
      editingReferencedProxyId.value = proxy.proxyLibraryId;
    }
  } catch (e) {
    proxyDialogVisible.value = false;
    ElMessage.error(e.message);
  }
}
function applyEditingReferencedProxy(id) {
  editingProxyCheckError.value = "";
  editingProxyHasCheckResult.value = false;
  const proxy = proxies.value.find((item) => item.id === id);
  if (!proxy) return;
  Object.assign(editingProxy, {
    type: normalizedProxyType(proxy.type),
    host: proxy.host || "",
    port: Number(proxy.port) || null,
    username: proxy.username || "",
    password: proxy.password || "",
    exitIp: proxy.exitIp || "",
    country: proxy.country || "",
    timezone: proxy.timezone || "",
    city: proxy.city || "",
    region: proxy.region || "",
    latitude: proxy.latitude ?? "",
    longitude: proxy.longitude ?? "",
    latency: Number(proxy.latency) || 0,
  });
}
function handleEditingProxyPaste(event) {
  const text = event.clipboardData?.getData("text")?.trim();
  if (!text) return;
  const match = text.match(
    /^([^:\s]+)[:\s]+(\d{1,5})[:\s]+([^:\s]+)[:\s]+(.+)$/,
  );
  if (!match) return;
  event.preventDefault();
  Object.assign(editingProxy, {
    type: editingProxy.type === "none" ? "socks5" : editingProxy.type,
    host: match[1],
    port: Number(match[2]),
    username: match[3],
    password: match[4].trim(),
  });
}
function friendlyProxyCheckError(error) {
  const message = String(error?.message || error || "");
  if (/timed?\s*out|timeout|超时/i.test(message))
    return "连接超时，请确认代理可用后重试";
  if (/auth|407|账号|密码|credential/i.test(message))
    return "认证失败，请检查代理账号和密码";
  if (/refused|无法连接|connect|network|fetch/i.test(message))
    return "无法连接代理，请检查地址和端口";
  return "请检查代理信息是否正确，然后重新检测";
}
async function checkEditingProxy() {
  proxyChecking.value = true;
  editingProxyCheckError.value = "";
  editingProxyHasCheckResult.value = false;
  try {
    const result = await window.kernel.checkProxy({
      type: editingProxy.type,
      host: editingProxy.host,
      port: editingProxy.port,
      username: editingProxy.username,
      password: editingProxy.password,
      channel: "IP2Location",
    });
    if (!result?.ip) throw new Error("代理检测未返回出口 IP");
    editingProxy.exitIp = result.ip;
    editingProxy.country = result.country || "";
    editingProxy.timezone = result.timezone || "";
    editingProxy.city = result.city || "";
    editingProxy.region = result.region || "";
    editingProxy.latitude = result.latitude ?? "";
    editingProxy.longitude = result.longitude ?? "";
    editingProxy.latency = Number(result.latency) || 0;
    editingProxyHasCheckResult.value = true;
    const updated = await window.kernel.updateProxy({
      ...editingProxy,
      checkResultValid: true,
      proxyLibraryId:
        editingProxyMethod.value === "引用代理"
          ? editingReferencedProxyId.value
          : "",
    });
    const index = envs.value.findIndex((row) => row.id === updated.id);
    if (index >= 0) {
      const lastOpenedAt = newestLastOpenedAt(
        envs.value[index].lastOpenedAt,
        updated.lastOpenedAt,
      );
      envs.value[index] = { ...updated, lastOpenedAt };
    }
    ElMessage.success(
      !editingProxy.username && !editingProxy.password
        ? t("代理连接正常 · 免认证/IP 白名单 · {0}", result.ip)
        : t("代理连接正常并已保存：{0}", result.ip),
    );
  } catch (e) {
    editingProxy.exitIp = "";
    editingProxy.country = "";
    editingProxy.timezone = "";
    editingProxy.city = "";
    editingProxy.region = "";
    editingProxy.latitude = "";
    editingProxy.longitude = "";
    editingProxy.latency = 0;
    editingProxyCheckError.value = friendlyProxyCheckError(e);
    editingProxyHasCheckResult.value = true;
  } finally {
    proxyChecking.value = false;
  }
}
async function saveEditingProxy() {
  if (
    editingProxyMethod.value === "引用代理" &&
    !editingReferencedProxyId.value
  ) {
    return ElMessage.error("请先从代理管理中选择一个代理");
  }
  proxySaving.value = true;
  try {
    const updated = await window.kernel.updateProxy({
      ...editingProxy,
      checkResultValid:
        editingProxyHasCheckResult.value && !editingProxyCheckError.value,
      proxyLibraryId:
        editingProxyMethod.value === "引用代理"
          ? editingReferencedProxyId.value
          : "",
    });
    const index = envs.value.findIndex((row) => row.id === updated.id);
    if (index >= 0) envs.value[index] = updated;
    proxyDialogVisible.value = false;
    ElMessage.success("代理已修改，重新启动环境后生效");
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    proxySaving.value = false;
  }
}
async function saveEnvironmentEdits() {
  if (!editingEnvironmentId.value || loading.value) return;
  if (x.value === "引用代理" && !referencedProxyId.value) {
    ElMessage.error("请先从代理管理中选择一个代理");
    activeTab.value = "proxy";
    scrollToSection("proxy");
    return;
  }
  if (
    form.proxyType !== "none" &&
    (!String(form.host || "").trim() ||
      !Number.isInteger(Number(form.port)) ||
      Number(form.port) < 1 ||
      Number(form.port) > 65535)
  ) {
    ElMessage.error("请填写有效的代理主机和端口");
    activeTab.value = "proxy";
    scrollToSection("proxy");
    return;
  }
  loading.value = true;
  try {
    if (editingEnvironmentId.value) {
      const before = editingOriginalState.value;
      const now = editingState();
      if (before && JSON.stringify(now) === JSON.stringify(before)) {
        editingEnvironmentId.value = "";
        editingOriginalState.value = null;
        page.value = "list";
        ElMessage.info("环境配置没有修改");
        return;
      }
      const changedFields = Object.keys(now.form).filter(
        (key) =>
          JSON.stringify(now.form[key]) !== JSON.stringify(before?.form?.[key]),
      );
      if (
        now.proxyMethod !== before?.proxyMethod ||
        now.referencedProxyId !== before?.referencedProxyId
      )
        changedFields.push("proxyLibraryId");
      if (now.webglMode !== before?.webglMode) changedFields.push("webglMode");
      const updated = await window.kernel.updateEnvironmentConfig({
        id: editingEnvironmentId.value,
        ...form,
        tags: Array.from(form.tags || [], (tag) => String(tag)),
        accountUrl: normalizePlatformUrl(form.accountUrl),
        accounts: await accountsWithWebsiteIcons(form.accounts),
        changedFields,
        proxyLibraryId: x.value === "引用代理" ? referencedProxyId.value : "",
        groupId: form.groupId === "__ungrouped__" ? "" : form.groupId,
        localeOverride:
          form.localeOverride === "auto" ? "" : form.localeOverride,
        timezoneOverride:
          form.timezoneOverride === "auto" ? "" : form.timezoneOverride,
      });
      const index = envs.value.findIndex((row) => row.id === updated.id);
      if (index >= 0) envs.value[index] = { ...envs.value[index], ...updated };
      editingEnvironmentId.value = "";
      editingOriginalState.value = null;
      page.value = "list";
      ElMessage.success("环境配置已保存，重新启动环境后生效");
      return;
    }
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    loading.value = false;
  }
}
async function action(type, row) {
  const opening = type === "open";
  const closing = type === "close";
  if (closingEnvironmentIds.has(row.id)) return;
  if (closing) closingEnvironmentIds.add(row.id);
  if (opening && (openingEnvironmentIds.has(row.id) || ["running", "launching"].includes(row.status))) return;
  try {
    if (opening) {
      openingEnvironmentIds.add(row.id);
      row.status = "launching";
      setEnvironmentLaunchProgress(row, 4, "等待启动");
    }
    if (type === "remove") {
      await confirmAction(
        t("确定将环境“{0}”移入回收站吗？之后可以恢复。", environmentDisplayName(row)),
        "删除环境",
        {
          confirmButtonText: "删除",
          cancelButtonText: "取消",
          type: "warning",
        },
      );
    }
    const result = await window.kernel[type](row.id);
    if (opening) {
      row.status = "running";
      row.automationPort = result?.automationPort ?? row.automationPort;
      row.lastOpenedAt = newestLastOpenedAt(row.lastOpenedAt, result?.lastOpenedAt);
      completeEnvironmentLaunchProgress(row);
      await loadKernels();
    } else if (closing) {
      row.status = "stopped";
      row.automationPort = 0;
    }
    if (type === "remove")
      envs.value = envs.value.filter((x) => x.id !== row.id);
    ElMessage.success(
      type === "open"
        ? "环境已启动"
        : type === "close"
          ? "环境已关闭"
          : "环境已移入回收站",
    );
  } catch (e) {
    if (opening) row.status = "stopped";
    if (opening) clearEnvironmentLaunchProgress(row.id);
    if (e !== "cancel" && e !== "close")
      ElMessage.error(
        cleanIpcError(
          e,
          opening ? "浏览器启动失败，请重试" : "操作失败，请重试",
        ),
      );
  } finally {
    if (opening || closing) requestRuntimeRefresh();
    if (closing) closingEnvironmentIds.delete(row.id);
    if (opening) {
      openingEnvironmentIds.delete(row.id);
    }
  }
}
function openGroupMergeDialog(group) {
  Object.assign(groupMergeSource, { id: group.id, name: group.name || "" });
  groupMergeTargetId.value = "";
  groupMergeDialogVisible.value = true;
}
async function mergeGroup() {
  if (!groupMergeTargetId.value) return ElMessage.warning("请选择合并到哪个分组");
  if (groupMergeSaving.value) return;
  groupMergeSaving.value = true;
  try {
    const sourceId = String(groupMergeSource.id);
    const targetId = String(groupMergeTargetId.value);
    const result = await window.kernel.mergeGroup({ sourceId, targetId });
    groupMergeDialogVisible.value = false;
    await load();
    ElMessage.success(t("已合并分组，并迁移 {0} 个环境", result.moved || 0));
  } catch (error) {
    ElMessage.error(cleanIpcError(error, "合并分组失败"));
  } finally {
    groupMergeSaving.value = false;
  }
}
const rowMaintenanceIds = reactive(new Set());
async function duplicateEnvironment(row) {
  if (rowMaintenanceIds.has(row.id)) return;
  rowMaintenanceIds.add(row.id);
  try {
    const created = await window.kernel.duplicateEnvironment(row.id);
    created.cloudPermission = "manager";
    await load();
    ElMessage.success(t("已复制为“{0}”", created.name));
  } catch (error) {
    ElMessage.error(cleanIpcError(error, "复制环境失败"));
  } finally {
    rowMaintenanceIds.delete(row.id);
  }
}
async function clearEnvironmentCache(row) {
  if (rowMaintenanceIds.has(row.id)) return;
  rowMaintenanceIds.add(row.id);
  try {
    const result = await window.kernel.clearEnvironmentCache(row.id);
    const megabytes = Number(result?.clearedBytes || 0) / 1024 / 1024;
    ElMessage.success(megabytes >= 0.1 ? t("缓存已清理，释放 {0} MB", megabytes.toFixed(1)) : "缓存已清理");
  } catch (error) {
    ElMessage.error(cleanIpcError(error, "清理缓存失败"));
  } finally {
    rowMaintenanceIds.delete(row.id);
  }
}
async function focusEnvironmentWindow(row) {
  try {
    await window.kernel.focusWindow(row.id);
  } catch (e) {
    ElMessage.error(e.message || String(e));
    requestRuntimeRefresh();
  }
}
function canSelectEnvironment(row) {
  return row.cloudPermission !== 'viewer' &&
    (hasFeaturePermission('environment.run') ||
      hasFeaturePermission('environment.assign') ||
      hasFeaturePermission('environment.delete'));
}
function clearTableSelection() {
  ++environmentSelectionGeneration;
  selectingAllEnvironments.value = false;
  selectedEnvs.value = [];
}
async function selectAllFilteredEnvironments() {
  if (selectingAllEnvironments.value || batchEnvironmentBusy.value || environmentLoading.value) return;
  if (currentPage.value === 1 && pagedEnvs.value.length === environmentTotal.value) {
    selectedEnvs.value = pagedEnvs.value.filter(canSelectEnvironment);
    return;
  }
  const generation = ++environmentSelectionGeneration;
  const scope = environmentRequestScope();
  const table = envTable.value;
  const filters = environmentFilters();
  const current = () => generation === environmentSelectionGeneration && scope === environmentRequestScope() && table === envTable.value;
  selectingAllEnvironments.value = true;
  try {
    const rows = await collectFilteredSelection(pagination =>
      window.kernel.list({ ...filters, ...pagination, selectionOnly: true }), current);
    if (!rows || !current() || !table) return;
    const visible = new Map(envs.value.map(row => [String(row.id), row]));
    selectedEnvs.value = rows.map(row => visible.get(String(row.id)) || row).filter(canSelectEnvironment);
  } catch (error) {
    if (current()) ElMessage.error(cleanIpcError(error, '全选失败，请重试'));
  } finally {
    if (generation === environmentSelectionGeneration) selectingAllEnvironments.value = false;
  }
}
async function runEnvironmentBatch(action, actionKey = "") {
  if (batchEnvironmentBusy.value || selectingAllEnvironments.value) return;
  batchEnvironmentBusy.value = true;
  batchEnvironmentAction.value = actionKey;
  try { await action(); }
  finally { batchEnvironmentBusy.value = false; batchEnvironmentAction.value = ""; }
}
async function batchOpen() {
  if (!selectedEnvs.value.length) return;
  const launchable = selectedEnvs.value.filter(
    (row) => !openingEnvironmentIds.has(row.id) && !["running", "launching"].includes(row.status),
  );
  if (!launchable.length) {
    ElMessage.info("选中的环境均已在运行或正在启动");
    return;
  }
  // Keep a fixed denominator, including queued rows on other pages.
  batchLaunch.value = {
    skipped: selectedEnvs.value.length - launchable.length,
    items: new Map(launchable.map(row => [row.id, {
      name: row.name || row.id, state: "pending", progress: 0, message: "等待启动",
    }])),
  };
  const failures = [];
  try {
    await Promise.all(launchable.map(async row => {
      const item = batchLaunch.value.items.get(row.id);
      openingEnvironmentIds.add(row.id);
      clearEnvironmentLaunchProgress(row.id);
      row.status = "launching";
      try {
        const result = await window.kernel.openInBackground(row.id);
        Object.assign(row, result, { status: "running" });
        item.state = "success";
      } catch (error) {
        row.status = "stopped";
        item.state = "failed";
        failures.push(`${item.name}：${cleanIpcError(error, "启动失败")}`);
      } finally {
        item.progress = 100;
        openingEnvironmentIds.delete(row.id);
      }
    }));
    requestRuntimeRefresh();
    await Promise.all([new Promise(resolve => setTimeout(resolve, 700)), loadKernels()]);
  } finally {
    batchLaunch.value = null;
  }
  const succeeded = launchable.length - failures.length;
  if (succeeded) ElMessage.success(t("已启动 {0} 个环境", succeeded));
  if (failures.length) {
    ElMessage.warning(
      t("{0} 个环境启动失败：{1}", failures.length, failures.slice(0, 2).join("；")),
    );
  }
}
async function batchClose() {
  if (!selectedEnvs.value.length) return;
  // Selection order can differ from the list order, including across pages.
  const running = selectedEnvs.value
    .filter((row) => ["running", "launching", "launch-complete"].includes(row.status))
    .sort((a, b) => b.number - a.number);
  if (!running.length) {
    ElMessage.info("选中的环境均未运行");
    return;
  }
  const failures = [];
  try {
    for (const [index, row] of running.entries()) {
      batchCloseProgress.value = { index: index + 1, total: running.length };
      await nextTick();
      try {
        await window.kernel.close(row.id);
        row.status = "stopped";
        row.automationPort = 0;
      } catch (error) {
        failures.push(`${row.name || row.id}：${cleanIpcError(error, "关闭失败")}`);
      }
    }
  } finally {
    batchCloseProgress.value = null;
    requestRuntimeRefresh();
  }
  const succeeded = running.length - failures.length;
  if (failures.length) {
    ElMessage.warning(t("已关闭 {0} 个环境，{1} 个关闭失败：{2}", succeeded, failures.length, failures.slice(0, 2).join("；")));
  } else {
    ElMessage.success(t("已关闭 {0} 个环境", succeeded));
  }
}
async function batchMoveGroup(groupId) {
  if (!selectedEnvs.value.length) return;
  try {
    const results = await Promise.allSettled(
      selectedEnvs.value.map((row) =>
        window.kernel.assignGroup({ id: row.id, groupId }),
      ),
    );
    const moved = results.filter(
      (result) => result.status === "fulfilled",
    ).length;
    await load();
    if (groupFilter.value !== "__all__" && groupFilter.value !== (groupId || "__ungrouped__")) {
      clearTableSelection();
    }
    if (moved)
      ElMessage.success(t("已将 {0} 个环境移动到“{1}”", moved, groupName(groupId)));
    if (moved !== results.length)
      ElMessage.warning(t("{0} 个环境移动失败", results.length - moved));
  } catch (e) {
    ElMessage.error(e.message || String(e));
  }
}
async function batchDelete() {
  if (!selectedEnvs.value.length) return;
  const rows = [...selectedEnvs.value];
  try {
    await confirmAction(
      t("确定将选中的 {0} 个环境移入回收站吗？之后可以恢复。", rows.length),
      "批量删除环境",
      { confirmButtonText: "删除", cancelButtonText: "取消", type: "warning" },
    );
    const result = await window.kernel.removeMany(
      rows.map((row) => row.id),
    );
    clearTableSelection();
    await load();
    ElMessage.success(t("已将 {0} 个环境移入回收站", result.deleted));
  } catch (e) {
    if (e !== "cancel" && e !== "close")
      ElMessage.error(e.message || String(e));
  }
}
let statusTimer = null;
let environmentListRefreshInFlight = false;
let lastEnvironmentRefreshAt = 0;
let runtimeRevision = 0;
// Actions update the affected rows immediately. Coalesce any follow-up reads
// into the next background poll, without disturbing foreground loads or filters.
function requestRuntimeRefresh() {
  ++runtimeRevision;
  lastEnvironmentRefreshAt = 0;
}
let removeEnvironmentStatusListener = null;
onMounted(async () => {
  window.kernel
    .getAppVersion()
    .then((version) => {
      currentSoftwareVersion.value = version;
    })
    .catch(() => {});
  await Promise.all([load(), loadApiSettings(), loadKernels(), loadWindowSyncStatus()]);
  removeEnvironmentStatusListener = window.kernel.onEnvironmentStatus?.(
    ({ id, status, lastOpenedAt, progress, launchMessage, network, passwordSyncStatus }) => {
      const batchItem = batchLaunch.value?.items.get(id);
      if (batchItem?.state === "pending" && status === "launching") {
        batchItem.progress = Math.max(batchItem.progress, Math.min(Number(progress) || 0, 99));
        if (launchMessage) batchItem.message = launchMessage;
      }
      const row = envs.value.find((item) => item.id === id)
        || selectedEnvs.value.find((item) => item.id === id);
      if (!row) return;
      if (passwordSyncStatus) {
        if (passwordSyncStatus === 'partial' && row.passwordSyncStatus !== 'partial')
          ElMessage.warning(t("{0}：部分账号未能保存到浏览器密码库，请检查重复账号或在密码管理器中处理已有记录。", row.name || '此环境'));
        row.passwordSyncStatus = passwordSyncStatus;
      }
      if (network) Object.assign(row, network);
      if (status === "stopped") openingEnvironmentIds.delete(id);
      row.status = status;
      if (status === "launching" && !batchItem)
        setEnvironmentLaunchProgress(
          row,
          progress ?? environmentLaunchProgress[id]?.progress ?? 8,
          launchMessage || environmentLaunchProgress[id]?.message,
        );
      if (status === "running") {
        completeEnvironmentLaunchProgress(row, launchMessage || "启动完成");
      }
      if (status === "stopped") clearEnvironmentLaunchProgress(id);
      if (lastOpenedAt) row.lastOpenedAt = lastOpenedAt;
      if (status === "stopped") row.automationPort = 0;
    },
  );
  statusTimer = window.setInterval(async () => {
    if (
      !["list", "favorites", "sync"].includes(page.value) ||
      batchCloseProgress.value ||
      environmentLoading.value ||
      environmentListRefreshInFlight
    )
      return;
    environmentListRefreshInFlight = true;
    const generation = environmentLoadGeneration;
    const revision = runtimeRevision;
    const scope = environmentRequestScope();
    const stale = () => batchCloseProgress.value || revision !== runtimeRevision ||
      generation !== environmentLoadGeneration || scope !== environmentRequestScope();
    try {
      const runtime = await window.kernel.listRuntime();
      if (stale()) return;
      if (!runtime.visible) {
        lastEnvironmentRefreshAt = 0;
        return;
      }
      const runtimeById = new Map(runtime.rows.map((row) => [row.id, row]));
      for (const row of envs.value) {
        const current = runtimeById.get(row.id);
        if (!current) continue;
        if (current.network) Object.assign(row, current.network);
        if (batchLaunch.value?.items.get(row.id)?.state === "pending") continue;
        if (openingEnvironmentIds.has(row.id)) {
          if (current.status === "stopped") {
            openingEnvironmentIds.delete(row.id);
            row.status = "stopped";
            row.automationPort = 0;
            clearEnvironmentLaunchProgress(row.id);
          } else if (current.status === "running") {
            openingEnvironmentIds.delete(row.id);
            row.status = "running";
            row.automationPort = current.automationPort;
            completeEnvironmentLaunchProgress(row);
          }
          continue;
        }
        row.status = current.status;
        row.automationPort = current.automationPort;
        row.lastOpenedAt = newestLastOpenedAt(
          row.lastOpenedAt,
          current.lastOpenedAt,
        );
      }
      if (Date.now() - lastEnvironmentRefreshAt < 30000) {
        if (isEnvironmentPage.value || syncStatus.active) await loadWindowSyncStatus();
        return;
      }
      const environmentPage = await window.kernel.list({
        ...environmentFilters(),
        page: currentPage.value,
        pageSize: pageSize.value,
      });
      if (stale()) return;
      applyEnvironmentPage(environmentPage);
      if (isEnvironmentPage.value || syncStatus.active) await loadWindowSyncStatus();
    } catch {
    } finally {
      environmentListRefreshInFlight = false;
    }
  }, 3000);
});
onUnmounted(() => {
  window.clearTimeout(environmentPageLoadTimer);
  if (statusTimer) window.clearInterval(statusTimer);
  removeEnvironmentStatusListener?.();
});

function readUiPreference(key, fallback) {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}
const sidebarCollapsed = ref(
  readUiPreference("envora.sidebar", "expanded") === "collapsed",
);
const workspaceMain = ref(null);
let sidebarMotion;
async function toggleSidebar() {
  const main = workspaceMain.value;
  const animate = main && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const from = animate ? main.getBoundingClientRect().width : 0;
  const layoutWidth = animate ? main.offsetWidth : 0;
  sidebarMotion?.cancel();
  sidebarCollapsed.value = !sidebarCollapsed.value;
  if (!from || !layoutWidth) return;
  await nextTick();
  const to = main.offsetWidth;
  if (to && from !== to) {
    // Keep the table at its old layout width until the transform finishes.
    // On reversal, start at the currently visible width rather than an endpoint.
    const frame = width => ({ width: layoutWidth + "px", transform: `scaleX(${width / layoutWidth})` });
    sidebarMotion = main.animate(
      [frame(from), frame(to)],
      { duration: 120, easing: "cubic-bezier(.22, .68, .35, 1)" },
    );
  }
}
const tableDensity = ref(
  readUiPreference("envora.table-density", "comfortable"),
);
const commandOpen = ref(false);
const settingsOpen = ref(false);
provide("envoraTableDensity", tableDensity);
watch(sidebarCollapsed, (value) => {
  try {
    localStorage.setItem("envora.sidebar", value ? "collapsed" : "expanded");
  } catch {}
  if (window.envoraPersistentPreferencesReady) window.kernel.saveSoftwarePreferences({ uiPreferences: { 'envora.sidebar': value ? 'collapsed' : 'expanded' } }).catch(() => {});
});
watch(tableDensity, (value) => {
  try {
    localStorage.setItem("envora.table-density", value);
  } catch {}
  if (window.envoraPersistentPreferencesReady) window.kernel.saveSoftwarePreferences({ uiPreferences: { 'envora.table-density': value } }).catch(() => {});
});
const menuIcons = { key: Key, star: Star, environment: NavGrid, folder: NavFolder, connection: NavConnection, cpu: NavCpu, box: NavBox, switch: NavSwitch, api: NavApi, settings: Setting, user: NavUser, delete: NavDelete, notebook: Notebook };
const pageDefinitions = Object.fromEntries(Object.entries(featureRegistry.pages).map(([id, item]) => [id, { ...item, icon: menuIcons[item.icon] || NavGrid }]));
const pageMeta = computed(
  () =>
    pageDefinitions[page.value] || {
      title: editingEnvironmentId.value ? "编辑环境" : "创建环境",
      description: "设置浏览器、网络与设备信息，准备新的环境。",
      category: "浏览器资源",
    },
);
const localPageIds = new Set(['list', 'favorites', 'groups', 'proxies', 'extensions', 'recycle', 'api']);
const navigationGroups = computed(() => featureRegistry.navigation({ role: 'owner' }).map(group => ({
  label: group.label === '团队协作' ? '环境管理' : group.label,
  items: group.items.filter(item => localPageIds.has(item.id)).map(item => pageDefinitions[item.id]),
})).filter(group => group.items.length));
function navigateTo(id) {
  if (id === "settings") {
    settingsOpen.value = true;
    return;
  }
  if (
    navigationGroups.value.some((group) =>
      group.items.some((item) => item.id === id),
    )
  )
    page.value = id;
}
function handleWorkspaceShortcut(event) {
  if (settingsOpen.value) return;
  if (
    (event.ctrlKey || event.metaKey) &&
    event.key.toLowerCase() === "k"
  ) {
    event.preventDefault();
    commandOpen.value = !commandOpen.value;
  }
}
watch(() => t(pageMeta.value.title), title => { document.title = "Envora · " + title; }, { immediate: true });
onMounted(() => window.addEventListener("keydown", handleWorkspaceShortcut));
onUnmounted(() =>
  window.removeEventListener("keydown", handleWorkspaceShortcut),
);
</script>
<template>
  <EnvoraTitlebar
    :version="currentSoftwareVersion"
    :title="$t(pageMeta.title)"
    :update-label="updates.titleLabel"
    @show-update="updates.dialogVisible = true"
  />
  <EnvoraDialog v-model="updates.dialogVisible" :title="$t('软件更新')" width="560px" align-center :close-on-click-modal="false" :close-on-press-escape="updates.state.status !== 'installing'" :show-close="updates.state.status !== 'installing'">
    <EnvoraUpdatePanel :state="updates.state" :current-version="currentSoftwareVersion" :busy="updates.busy" @action="updates.run" @dismiss="updates.dialogVisible = false" />
  </EnvoraDialog>
  <div
    class="shell envora-shell"
    :class="{ 'sidebar-collapsed': sidebarCollapsed }"
  >
    <EnvoraSidebar
      :page="page"
      :groups="navigationGroups"
      :collapsed="sidebarCollapsed"
      :version="currentSoftwareVersion"
      :can-create="canCreateEnvironments"
      :creating="quickCreating"
      :sync-active="syncStatus.active"
      @navigate="navigateTo"
      @create="openCreateEnvironment"
      @batch-create="openBatchEnvironmentDialog"
      @search="commandOpen = true"
    />
    <main ref="workspaceMain">
      <EnvoraPageHeader v-if="!isEnvironmentPage || !selectedEnvs.length" :title="$t(pageMeta.title)" :collapsed="sidebarCollapsed" @toggle="toggleSidebar"
        @search="commandOpen = true" @settings="settingsOpen = true">
        <EnvoraUpdateButton :state="updates.state" :busy="updates.busy" @check="updates.checkFromHeader" />
      </EnvoraPageHeader>
      <section v-if="isEnvironmentPage" class="content">
        <EnvoraToolbar :selected-count="selectedEnvs.length" :selecting="selectingAllEnvironments" :batch-busy="batchEnvironmentBusy" @select-all="selectAllFilteredEnvironments" @clear-selection="clearTableSelection" class="environment-filter-container">
          <div class="environment-filter-bar">
            <div class="filter-main-group">
              <EnvoraFilterField :label="$t('所属分组')"><EnvoraFilterSelect
                v-model="groupFilter"
                :placeholder="$t('选择分组')"
                class="group-select"
                popper-class="environment-group-dropdown environment-list-group-dropdown"
              >
                <template #prefix>
                  <el-icon><FolderOpened /></el-icon>
                </template>
                <el-option :label="$t('全部分组')" value="__all__">
                  <div class="environment-group-option">
                    <el-icon><FolderOpened /></el-icon><span>{{ $t('全部分组') }}</span>
                  </div>
                </el-option>
                <el-option :label="$t('未分组')" value="__ungrouped__">
                  <div class="environment-group-option">
                    <el-icon><FolderOpened /></el-icon><span>{{ $t('未分组') }}</span>
                  </div>
                </el-option>
                <el-option
                  v-for="group in groups"
                  :key="group.id"
                  :label="group.name"
                  :value="group.id"
                >
                  <div class="environment-group-option" :title="group.name">
                    <el-icon><FolderOpened /></el-icon
                    ><span>{{ group.name }}</span>
                  </div>
                </el-option>
              </EnvoraFilterSelect></EnvoraFilterField>
              <EnvoraFilterField :label="$t('搜索环境')" wide>
                <el-input v-model="query" :placeholder="$t('搜索环境名称、ID、备注或标签')" :aria-label="$t('搜索环境名称、ID、备注或标签')" :prefix-icon="Search" clearable />
              </EnvoraFilterField>
            </div>

            <div class="filter-action-group"><el-button :icon="EnvoraWindowSyncIcon" v-if="syncStatus.active && !selectedEnvs.length && hasFeaturePermission('sync.use')" class="batch-sync-button" :loading="syncStarting" @click="toggleWindowSync">{{ $t('关闭同步') }}</el-button><el-button :icon="EnvoraWindowSyncIcon" v-if="syncStatus.active && hasFeaturePermission('sync.use')" class="sync-panel-reopen" @click="openSyncPanel">{{ $t('同步操作窗') }}</el-button>



            </div>
          </div>
        <template #selection-extra>
          <fieldset class="envora-batch-row" :disabled="selectingAllEnvironments || batchEnvironmentBusy" :aria-label="$t('其他批量操作')">
            <el-button :icon="EnvoraWindowSyncIcon" v-if="hasFeaturePermission('sync.use')" class="batch-sync-button" :loading="syncStarting" @click="toggleWindowSync"><span>{{ syncStatus.active ? $t('关闭同步') : $t('启动同步') }}</span></el-button>
            <el-button :icon="Download" class="batch-export-button" :loading="batchEnvironmentExporting" :disabled="batchEnvironmentExporting" @click="exportSelectedEnvironments"><span>{{ $t('批量导出') }}</span></el-button>
            <EnvoraGroupDropdown v-if="hasFeaturePermission('environment.assign')" :groups="groups" popper-class="move-group-dropdown" :disabled="selectingAllEnvironments || batchEnvironmentBusy" @command="batchMoveGroup">
              <el-button :icon="FolderOpened" class="move-group-button" type="warning"><span>{{ $t('移动分组') }}</span><el-icon class="move-group-chevron"><ArrowDown /></el-icon></el-button>
            </EnvoraGroupDropdown>
          </fieldset>
          <EnvoraPageHeader compact :title="$t(pageMeta.title)" :collapsed="sidebarCollapsed" @toggle="toggleSidebar"
            @search="commandOpen = true" @settings="settingsOpen = true">
            <EnvoraUpdateButton :state="updates.state" :busy="updates.busy" @check="updates.checkFromHeader" />
          </EnvoraPageHeader>
        </template>
        <template #batch>
          <el-button :icon="VideoPlay" v-if="hasFeaturePermission('environment.run')" class="batch-start-button" type="primary" :loading="batchEnvironmentAction === 'start'" @click="runEnvironmentBatch(batchOpen, 'start')"><span>{{ $t('批量启动') }}</span></el-button>
          <el-button :icon="SwitchButton" v-if="hasFeaturePermission('environment.run')" class="batch-close-button" :loading="batchEnvironmentAction === 'close'" @click="runEnvironmentBatch(batchClose, 'close')">
            <span>{{ batchCloseProgress ? $t('关闭中 {0}/{1}', batchCloseProgress.index, batchCloseProgress.total) : $t('批量关闭') }}</span>
          </el-button>
          <el-button :icon="Delete" v-if="hasFeaturePermission('environment.delete')" class="batch-delete-button" type="danger" :loading="batchEnvironmentAction === 'delete'" @click="runEnvironmentBatch(batchDelete, 'delete')"><span>{{ $t('批量删除') }}</span></el-button>
        </template></EnvoraToolbar>
        <div class="table-area" :inert="batchEnvironmentBusy || selectingAllEnvironments || undefined">
          <EnvoraDataTable
            :empty-text="$t(environmentLoadError ? '环境加载失败' : page === 'favorites' ? '暂无常用环境' : tableCopy.environments.emptyTitle)"
            :empty-description="$t(environmentLoadError || (page === 'favorites' ? '' : tableCopy.environments.emptyDescription))"
            :label="$t(page === 'favorites' ? '常用环境' : tableCopy.environments.title)"
            ref="envTable"
            :loading="environmentLoading"
            :data="pagedEnvs"
            row-key="id"
            height="100%"
          >
            <EnvoraSelectionColumn
              v-model="selectedEnvs"
              :rows="pagedEnvs"
              :width="envColumnWidths.selection"
              :selectable="canSelectEnvironment"
              :disabled="batchEnvironmentBusy || selectingAllEnvironments"
            />
            <el-table-column
              prop="number"
              :label="$t(tableCopy.environments.columns.number)"
              :width="envColumnWidths.number"
            />
            <el-table-column
              :label="$t(tableCopy.environments.columns.id)"
              :width="envColumnWidths.id"
              ><template #default="{ row }"
                ><span class="environment-id-cell">{{
                  row.id.slice(0, 8)
                }}</span></template
              ></el-table-column
            >
            <el-table-column
              :label="$t(tableCopy.environments.columns.name)"
              :min-width="envColumnWidths.name"
              ><template #default="{ row }"
                ><button
                  class="editable-table-cell environment-name-button"
                  @click="openNameEditor(row)"
                >
                  <EnvironmentBrowserIcon class="environment-browser-icon" width="18" height="18" aria-hidden="true" /><span>{{ String(row.name || "").trim() || $t('未命名环境') }}</span>
                </button></template
              ></el-table-column
            >
            <el-table-column
              :label="$t(tableCopy.environments.columns.group)"
              :width="envColumnWidths.group"
              ><template #default="{ row }"
                ><span class="group-name-cell">{{
                  groupName(row.groupId)
                }}</span></template
              ></el-table-column
            >
            <el-table-column
              :label="$t(tableCopy.environments.columns.ip)"
              :min-width="envColumnWidths.ip"
              ><template #default="{ row }"
                ><button class="editable-table-cell proxy-cell" @click="openProxyEditor(row)">
                  <EnvoraIpAddress
                    :address="row.exitIp"
                    :country="row.country"
                    :location="environmentLocation(row)"
                    :fallback="row.proxyHost === '直连' ? $t('直连') : $t('未检测')"
                  />
                </button></template
              ></el-table-column
            ><el-table-column
              :label="$t(tableCopy.environments.columns.opened)"
              :width="envColumnWidths.opened"
              ><template #default="{ row }"
                ><el-tooltip
                  :content="formatDateTime(row.lastOpenedAt)"
                  placement="top"
                  :show-after="250"
                  ><span>{{ formatCompactDateTime(row.lastOpenedAt) }}</span></el-tooltip
                ></template></el-table-column
            ><el-table-column
              :label="$t(tableCopy.environments.columns.accounts)"
              :width="envColumnWidths.accounts"
              ><template #default="{ row }"
                ><button
                  class="editable-table-cell account-platform-cell"
                  :class="{ 'empty-editable-cell': !rowAccounts(row).length }"
                  :aria-label="rowAccounts(row).length ? undefined : $t('添加账号')"
                  @click="openAccountEditor(row)"
                >
                  <img
                    v-if="rowAccounts(row)[0]?.accountUrl"
                    :src="accountPlatformIcon(rowAccounts(row)[0])"
                    @error="handleAccountIconError($event, rowAccounts(row)[0])"
                  /><span>{{ environmentAccountLabel(row) }}</span>
                </button></template
              ></el-table-column
            ><el-table-column
              :label="$t(tableCopy.environments.columns.tags)"
              :min-width="envColumnWidths.tags"
              ><template #default="{ row }"
                ><button
                  class="editable-table-cell tag-table-cell"
                  :class="{
                    'empty-editable-cell': !environmentTags(row).length,
                  }"
                  :aria-label="environmentTags(row).length ? undefined : $t('添加标签')"
                  @click="openTagEditor(row)"
                >
                  <template v-if="environmentTags(row).length"
                    ><el-tag
                      v-for="tag in environmentTags(row).slice(0, 2)"
                      :key="tag"
                      size="small"
                      effect="plain"
                      >{{ tag }}</el-tag
                    ><span v-if="environmentTags(row).length > 2"
                      >+{{ environmentTags(row).length - 2 }}</span
                    ></template
                  ><span v-else>—</span>
                </button></template
              ></el-table-column
            ><el-table-column
              :label="$t(tableCopy.environments.columns.notes)"
              :min-width="envColumnWidths.notes"
              show-overflow-tooltip
              ><template #default="{ row }"
                ><button
                  class="editable-table-cell note-table-cell"
                  :class="{ 'empty-editable-cell': !row.notes?.trim() }"
                  :aria-label="row.notes?.trim() ? undefined : $t('添加备注')"
                  @click="openNoteEditor(row)"
                >
                  {{ row.notes?.trim() || "—" }}
                </button></template
              ></el-table-column
            ><el-table-column
              :label="$t(tableCopy.environments.columns.created)"
              :width="envColumnWidths.created"
              ><template #default="{ row }"
                ><el-tooltip
                  :content="formatDateTime(row.createdAt)"
                  placement="top"
                  :show-after="250"
                  ><span>{{ formatCompactDateTime(row.createdAt) }}</span></el-tooltip
                ></template></el-table-column
            ><el-table-column
              :label="$t(tableCopy.environments.columns.actions)"
              :width="envColumnWidths.actions"
              fixed="right"
              class-name="environment-actions-column"
              ><template #default="{ row }"
                ><div class="row-actions">
                  <button
                    v-if="row.status === 'running'"
                    type="button"
                    class="focus-environment-button"
                    :title="$t('切换到浏览器窗口')"
                    :aria-label="$t('切换到浏览器窗口')"
                    @click="focusEnvironmentWindow(row)"
                  >
                    <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                      <rect x="1.75" y="2.75" width="16.5" height="14.5" rx="3"
                        stroke="currentColor" stroke-width="1.5" fill-opacity=".08" />
                      <path d="M1.5 8V5.5A3 3 0 0 1 4.5 2.5h11a3 3 0 0 1 3 3V8Z" />
                      <g fill="white">
                        <circle cx="5" cy="5.25" r=".9" />
                        <circle cx="8" cy="5.25" r=".9" />
                      </g>
                    </svg>
                  </button>
                  <span v-else class="focus-environment-space" aria-hidden="true"></span>
                  <el-button
                    v-if="hasFeaturePermission('environment.run')"
                    size="small"
                    class="environment-action-button"
                    :class="{
                      'environment-launching':
                        row.status === 'launching' ||
                        row.status === 'launch-complete',
                    }"
                    :disabled="
                      closingEnvironmentIds.has(row.id) ||
                      row.status === 'launching' ||
                      row.status === 'launch-complete' ||
                      row.cloudPermission === 'viewer'
                    "
                    :type="row.status === 'running' ? 'danger' : 'primary'"
                    @click="
                      action(row.status === 'running' ? 'close' : 'open', row)
                    "
                    ><i
                      v-if="
                        row.status === 'launching' ||
                        row.status === 'launch-complete'
                      "
                      class="launch-spinner"
                    ></i
                    ><svg
                      v-else-if="row.status !== 'running'"
                      class="launch-browser-icon"
                      viewBox="0 0 20 20"
                      aria-hidden="true"
                    >
                      <circle cx="10" cy="10" r="8" />
                      <circle cx="10" cy="10" r="3.15" />
                      <path
                        d="M10 2h6.9M3.1 6l3.45 5.96M10 18l3.45-5.96"
                      /></svg
                    ><span>{{
                      row.status === "running" ? $t('关闭') : $t('启动')
                    }}</span></el-button
                  >
                  <el-dropdown trigger="click" popper-class="row-actions-menu">
                    <button class="more-action" :aria-label="$t('更多操作')">
                      <span></span><span></span><span></span>
                    </button>
                    <template #dropdown>
                      <el-dropdown-menu>
                        <el-dropdown-item :disabled="favoriteBusyIds.has(row.id)" @click="toggleEnvironmentFavorite(row)">
                          <el-icon class="row-action-menu-icon"><StarFilled v-if="row.isFavorite" /><Star v-else /></el-icon>
                          <span>{{ row.isFavorite ? $t('取消常用') : $t('设为常用') }}</span>
                        </el-dropdown-item>
                        <el-dropdown-item
                          v-if="
                            row.cloudPermission !== 'viewer' &&
                            hasFeaturePermission('environment.edit')
                          "
                          @click="openEnvironmentFullEditor(row)"
                          ><el-icon class="row-action-menu-icon"
                            ><Edit /></el-icon
                          ><span>{{ $t('编辑环境') }}</span></el-dropdown-item
                        >
                        <el-dropdown-item
                          v-if="
                            canManageEnvironment(row) &&
                            hasFeaturePermission('environment.edit')
                          "
                          :disabled="rowMaintenanceIds.has(row.id)"
                          @click="duplicateEnvironment(row)"
                          ><el-icon class="row-action-menu-icon"
                            ><ApiCopy /></el-icon
                          ><span>{{ $t('复制环境') }}</span></el-dropdown-item
                        >
                        <el-dropdown-item
                          v-if="
                            row.status === 'running' &&
                            hasFeaturePermission('environment.run')
                          "
                          :disabled="closingEnvironmentIds.has(row.id)"
                          @click="action('close', row)"
                          ><el-icon class="row-action-menu-icon"
                            ><Monitor /></el-icon
                          ><span>{{ $t('关闭环境') }}</span></el-dropdown-item
                        >
                        <el-dropdown-item
                          v-if="
                            canManageEnvironment(row) &&
                            hasFeaturePermission('environment.edit')
                          "
                          :disabled="
                            row.status !== 'stopped' ||
                            rowMaintenanceIds.has(row.id)
                          "
                          @click="clearEnvironmentCache(row)"
                          ><el-icon class="row-action-menu-icon"
                            ><Refresh /></el-icon
                          ><span>{{ $t('清理缓存') }}</span></el-dropdown-item
                        >
                        <el-dropdown-item
                          v-if="
                            canManageEnvironment(row) &&
                            hasFeaturePermission('environment.delete')
                          "
                          divided
                          class="envora-menu-danger danger-item"
                          @click="action('remove', row)"
                          ><el-icon class="row-action-menu-icon"
                            ><Delete /></el-icon
                          ><span>{{ $t('删除环境') }}</span></el-dropdown-item
                        >
                      </el-dropdown-menu>
                    </template>
                  </el-dropdown>
                </div></template
              ></el-table-column
            ><template #footer><EnvoraPagination
          v-model:current-page="currentPage"
          v-model:page-size="pageSize"
          :total="environmentTotal"
          :disabled="environmentLoading"
          ><span v-if="environmentLoading">{{ $t('正在加载环境…') }}</span><span v-else-if="environmentLoadError && !envs.length">{{ $t('加载失败，请刷新重试') }}</span><span v-else>{{ $t('共') }} {{ environmentTotal }} {{ $t('个环境') }}</span></EnvoraPagination
        ></template></EnvoraDataTable>
        </div>
      </section>
      <section
        v-else-if="page === 'recycle'"
        class="content recycle-page proxies-page"
      >
        <EnvoraToolbar
          :selected-count="selectedRecycleRows.length"
          :batch-busy="recycleMutating || recycleLoading"
          @select-all="selectedRecycleRows = [...filteredRecycleRows]"
          @clear-selection="clearRecycleSelection"
          class="environment-filter-container proxy-filter-container recycle-filter-container"
        >
          <div class="environment-filter-bar">
            <div class="filter-main-group">
              <EnvoraFilterField :label="$t('移除日期')" wide><el-date-picker
                v-model="recycleDateRange"
                class="recycle-date-picker"
                type="daterange"
                :range-separator="$t('至')"
                :start-placeholder="$t('开始日期')"
                :end-placeholder="$t('结束日期')"
                value-format="YYYY-MM-DD"
                unlink-panels
                clearable
              /></EnvoraFilterField>
              <EnvoraFilterField :label="$t('环境搜索')" wide><el-input
                v-model="recycleQuery"
                :placeholder="$t('查找已移除的环境')"
                :prefix-icon="Search"
                clearable
                class="main-search-input"
              /></EnvoraFilterField>
            </div>
            <div class="filter-action-group">

            </div>
          </div>
          <template #batch>
            <el-button :icon="Refresh"
              v-if="hasFeaturePermission('environment.delete')"
              class="batch-restore-button"
              type="primary"
              :loading="recycleAction === 'batch-restore'"
              :disabled="recycleLoading || !selectedRecycleRows.length"
              @click="batchRestoreRecycledEnvironments"
            ><span>{{ $t('批量恢复') }}</span></el-button>
            <el-button :icon="Delete"
              v-if="hasFeaturePermission('environment.delete')"
              class="batch-delete-button"
              type="danger"
              :loading="recycleAction === 'batch-delete'"
              :disabled="recycleLoading || !selectedRecycleRows.length"
              @click="batchPurgeRecycledEnvironments"
            ><span>{{ $t('批量删除') }}</span></el-button>
          </template>
        </EnvoraToolbar>
        <div class="table-area recycle-table-area">
          <EnvoraDataTable
            :empty-text="$t(tableCopy.recycle.emptyTitle)"
            :empty-description="$t(tableCopy.recycle.emptyDescription)"
            :label="$t(tableCopy.recycle.title)"
            :data="pagedRecycleRows"
            :loading="recycleLoading"
            height="100%"
            row-key="id"
          >
            <EnvoraSelectionColumn
              v-if="hasFeaturePermission('environment.delete')"
              v-model="selectedRecycleRows"
              :rows="pagedRecycleRows"
              :disabled="recycleMutating"
            />
            <el-table-column
              prop="number"
              :label="$t(tableCopy.recycle.columns.number)"
              width="90"
            />
            <el-table-column :label="$t(tableCopy.recycle.columns.id)" width="140"
              ><template #default="{ row }"
                ><span class="environment-id-cell">{{
                  row.id.slice(0, 8)
                }}</span></template
              ></el-table-column
            >
            <el-table-column
              :label="$t(tableCopy.recycle.columns.name)"
              min-width="240"
              ><template #default="{ row }">{{
                environmentDisplayName(row)
              }}</template></el-table-column
            >
            <el-table-column
              prop="ownerName"
              :label="$t(tableCopy.recycle.columns.owner)"
              min-width="150"
            />
            <el-table-column
              prop="deletedByName"
              :label="$t(tableCopy.recycle.columns.deletedBy)"
              min-width="150"
              ><template #default="{ row }">{{
                row.deletedByName || "—"
              }}</template></el-table-column
            >
            <el-table-column
              :label="$t(tableCopy.recycle.columns.created)"
              width="180"
              ><template #default="{ row }">{{
                formatDateTime(row.createdAt)
              }}</template></el-table-column
            >
            <el-table-column
              :label="$t(tableCopy.recycle.columns.deleted)"
              width="180"
              ><template #default="{ row }">{{
                formatDateTime(row.deletedAt)
              }}</template></el-table-column
            >
            <el-table-column
              :label="$t(tableCopy.recycle.columns.actions)"
              :width="rowMenuWidth"
              fixed="right"
              class-name="group-actions-column"
            >
              <template #default="{ row }">
                <div class="group-row-actions">
                  <el-button :icon="Refresh"
                    class="group-row-edit"
                    plain
                    :disabled="recycleMutating"
                    :loading="recycleAction === 'restore' && recycleActionRowId === row.id"
                    @click="restoreRecycledEnvironment(row)"
                  >
                    <span>{{ $t('恢复') }}</span>
                  </el-button>
                  <el-dropdown trigger="click" popper-class="row-actions-menu" :disabled="recycleMutating">
                    <button class="more-action" :aria-label="$t('更多操作')" :disabled="recycleMutating">
                      <span></span><span></span><span></span>
                    </button>
                    <template #dropdown>
                      <el-dropdown-menu>
                        <el-dropdown-item
                          class="envora-menu-danger danger-item"
                          @click="purgeRecycledEnvironment(row)"
                        >
                          <el-icon class="row-action-menu-icon"
                            ><Delete /></el-icon
                          ><span>{{ $t('彻底删除') }}</span>
                        </el-dropdown-item>
                      </el-dropdown-menu>
                    </template>
                  </el-dropdown>
                </div>
              </template>
            </el-table-column>
          <template #footer><EnvoraPagination
          v-model:current-page="recycleCurrentPage"
          v-model:page-size="recyclePageSize"
          :total="filteredRecycleRows.length"
          >{{ $t('共') }} {{ filteredRecycleRows.length }} {{ $t('个已删除环境') }}</EnvoraPagination
        ></template></EnvoraDataTable>
        </div>
      </section>
      <section v-else-if="page === 'groups'" class="content groups-page">
        <EnvoraToolbar :selected-count="selectedGroups.length"
          @select-all="selectedGroups = [...filteredGroups]"
          @clear-selection="clearGroupSelection"
          class="environment-filter-container groups-filter-container"
        >
          <div class="environment-filter-bar">
            <div class="filter-main-group">
              <EnvoraFilterField :label="$t('分组名称')" wide><el-input
                v-model="groupQuery"
                :placeholder="$t('输入关键词查找分组')"
                :prefix-icon="Search"
                clearable
                class="main-search-input"
              /></EnvoraFilterField>
            </div>
            <div class="filter-action-group">

              <el-button
                v-if="hasFeaturePermission('group.create')"
                type="primary"
                class="groups-create-button"
                @click="openGroupDialog()"
                ><span class="groups-create-icon"><el-icon><Plus /></el-icon></span
                ><span>{{ $t('新建分组') }}</span></el-button
              >

            </div>
          </div>
        <template #batch>
                <el-button :icon="Delete"
                  v-if="hasFeaturePermission('group.delete')"
                  class="batch-delete-button"
                  type="danger"
                  :disabled="!selectedGroups.length"
                  @click="batchDeleteGroups"
                  ><span>{{ $t('批量删除') }}</span></el-button
                >
              </template></EnvoraToolbar>
        <div class="table-area groups-table-area">
          <EnvoraDataTable
            :empty-text="$t(tableCopy.groups.emptyTitle)"
            :empty-description="$t(tableCopy.groups.emptyDescription)"
            :label="$t(tableCopy.groups.title)"
            :data="pagedGroups"
            height="100%"
            row-key="id"
          >
            <EnvoraSelectionColumn
              v-if="hasFeaturePermission('group.delete')"
              v-model="selectedGroups"
              :rows="pagedGroups"
            />
            <el-table-column
              :label="$t(tableCopy.groups.columns.name)"
              min-width="184"
            >
              <template #default="{ row: group }">
                <button
                  class="group-table-name"
                  @click="showGroupEnvironments(group)"
                >
                  <span class="group-card-icon"><el-icon><NavFolder /></el-icon></span>
                  <span>{{ group.name }}</span>
                </button>
              </template>
            </el-table-column>
            <el-table-column
              :label="$t(tableCopy.groups.columns.count)"
              min-width="104"
            >
              <template #default="{ row: group }">
                <button
                  class="group-table-count"
                  @click="showGroupEnvironments(group)"
                >
                  {{ groupEnvironmentCount(group.id) }}
                </button>
              </template>
            </el-table-column>
            <el-table-column
              :label="$t(tableCopy.groups.columns.creator)"
              min-width="110"
            >
              <template #default="{ row: group }">{{
                group.createdByName || "—"
              }}</template>
            </el-table-column>
            <el-table-column
              :label="$t(tableCopy.groups.columns.notes)"
              min-width="140"
              show-overflow-tooltip
            >
              <template #default="{ row: group }">
                <button
                  class="editable-table-cell note-table-cell group-remark-cell"
                  :class="{ 'empty-editable-cell': !group.remark }"
                  @click="openGroupRemarkEditor(group)"
                >
                  {{ group.remark || $t('添加备注') }}
                </button>
              </template>
            </el-table-column>
            <el-table-column
              :label="$t(tableCopy.groups.columns.created)"
              min-width="144"
            >
              <template #default="{ row: group }">
                <el-tooltip
                  :content="formatDateTime(group.createdAt)"
                  placement="top"
                  :show-after="250"
                ><span>{{ formatCompactDateTime(group.createdAt) }}</span></el-tooltip>
              </template>
            </el-table-column>
            <el-table-column
              :label="$t(tableCopy.groups.columns.actions)"
              :width="rowMenuWidth"
              fixed="right"
              class-name="group-actions-column"
            >
              <template #default="{ row: group }">
                <div class="group-row-actions">
                  <el-button :icon="Edit"
                    v-if="hasFeaturePermission('group.edit')"
                    class="group-row-edit table-edit-action"
                    plain
                    @click="openGroupDialog(group)"
                  >
                    <span>{{ $t('编辑') }}</span>
                  </el-button>
                  <el-dropdown
                    v-if="hasFeaturePermission('group.edit') || hasFeaturePermission('group.delete')"
                    trigger="click"
                    popper-class="row-actions-menu"
                  >
                    <button class="more-action" :aria-label="$t('更多操作')">
                      <span></span><span></span><span></span>
                    </button>
                    <template #dropdown>
                      <el-dropdown-menu>
                        <el-dropdown-item
                          v-if="hasFeaturePermission('group.edit') && hasFeaturePermission('group.delete')"
                          @click="openGroupMergeDialog(group)"
                        >
                          <el-icon class="row-action-menu-icon"><NavSwitch /></el-icon
                          ><span>{{ $t('合并分组') }}</span>
                        </el-dropdown-item>
                        <el-dropdown-item
                          v-if="hasFeaturePermission('group.delete')"
                          divided
                          class="envora-menu-danger danger-item"
                          @click="deleteGroup(group)"
                        >
                          <el-icon class="row-action-menu-icon"
                            ><Delete /></el-icon
                          ><span>{{ $t('删除分组') }}</span>
                        </el-dropdown-item>
                      </el-dropdown-menu>
                    </template>
                  </el-dropdown>
                </div>
              </template>
            </el-table-column>
          <template #footer><EnvoraPagination
          v-model:current-page="groupCurrentPage"
          v-model:page-size="groupPageSize"
          :total="filteredGroups.length"
          >{{ $t('共') }} {{ filteredGroups.length }} {{ $t('个分组') }}</EnvoraPagination
        ></template></EnvoraDataTable>
        </div>
      </section>
      <section v-else-if="page === 'proxies'" class="content proxies-page">
        <EnvoraToolbar :selected-count="selectedProxies.length"
          :batch-busy="proxyBatchChecking"
          @select-all="selectedProxies = [...filteredProxies]"
          @clear-selection="clearProxySelection"
          class="environment-filter-container proxy-filter-container"
        >
          <div class="environment-filter-bar">
            <div class="filter-main-group">
              <EnvoraFilterField :label="$t('连接状态')"><EnvoraFilterSelect
                v-model="proxyStatusFilter"
                class="group-select"
                :placeholder="$t('全部状态')"
                popper-class="environment-group-dropdown"
              >
                <el-option :label="$t('全部状态')" value="__all__" />
                <el-option :label="$t('可用')" value="active" />
                <el-option :label="$t('失败')" value="failed" />
                <el-option :label="$t('未检测')" value="unchecked" />
              </EnvoraFilterSelect></EnvoraFilterField>
              <EnvoraFilterField :label="$t('代理搜索')" wide><el-input
                v-model="proxyQuery"
                :placeholder="$t('按代理名称、连接地址、账号或 IP 查找')"
                :prefix-icon="Search"
                clearable
                class="main-search-input"
              /></EnvoraFilterField>
            </div>
            <div class="filter-action-group">


              <el-button
                v-if="hasFeaturePermission('proxy.create')"
                type="primary"
                class="proxy-add-button"
                @click="openBulkProxyDialog"
                >{{ $t('＋ 添加代理') }}</el-button
              >

            </div>
          </div>
        <template #batch>
                <el-button :icon="Refresh"
                  v-if="hasFeaturePermission('proxy.check')"
                  class="batch-start-button"
                  type="primary"
                  :disabled="!selectedProxies.length"
                  :loading="proxyBatchChecking"
                  @click="checkSelectedProxies"
                  ><span>{{ $t('批量测速') }}</span></el-button
                >
                <el-button :icon="Delete"
                  v-if="hasFeaturePermission('proxy.delete')"
                  class="batch-delete-button"
                  type="danger"
                  :disabled="!selectedProxies.length || proxyBatchChecking"
                  @click="deleteSelectedProxies"
                  ><span>{{ $t('批量删除') }}</span></el-button
                >
              </template></EnvoraToolbar>
        <div class="table-area">
          <EnvoraDataTable
            :empty-text="$t(tableCopy.proxies.emptyTitle)"
            :empty-description="$t(tableCopy.proxies.emptyDescription)"
            :label="$t(tableCopy.proxies.title)"
            :data="pagedProxies"
            height="100%"
            row-key="id"
          >
            <EnvoraSelectionColumn v-model="selectedProxies" :rows="pagedProxies" :disabled="proxyBatchChecking" />
            <el-table-column
              :label="$t(tableCopy.proxies.columns.name)"
              min-width="108"
              ><template #default="{ row }"
                ><span class="proxy-name-cell">{{ row.name }}</span
                ><small>{{ row.type.toUpperCase() }}</small></template
              ></el-table-column
            >
            <el-table-column
              :label="$t(tableCopy.proxies.columns.address)"
              min-width="202"
              ><template #default="{ row }"
                ><span class="proxy-address-cell"
                  >{{ row.host }}:{{ row.port }}</span
                ></template
              ></el-table-column
            >
            <el-table-column
              :label="$t(tableCopy.proxies.columns.ip)"
              :min-width="ipColumnWidth"
            >
              <template #default="{ row }">
                <EnvoraIpAddress :address="row.exitIp" :country="row.country" />
              </template>
            </el-table-column>
            <el-table-column
              :label="$t(tableCopy.proxies.columns.status)"
              width="94"
              ><template #default="{ row }"
                ><el-tag
                  :type="
                    row.status === 'active'
                      ? 'success'
                      : row.status === 'failed'
                        ? 'danger'
                        : 'info'
                  "
                  >{{
                    row.status === "active"
                      ? $t('可用')
                      : row.status === "failed"
                        ? $t('失败')
                        : $t('未检测')
                  }}</el-tag
                ></template
              ></el-table-column
            >
            <el-table-column
              :label="$t(tableCopy.proxies.columns.environments)"
              :width="uiLanguage === 'en-US' ? 132 : 94"
              ><template #default="{ row }">{{
                proxyBindingCount(row)
              }}</template></el-table-column
            >
            <el-table-column
              :label="$t(tableCopy.proxies.columns.actions)"
              :width="rowMenuWidth"
              fixed="right"
              class-name="group-actions-column"
              ><template #default="{ row }"
                ><div class="group-row-actions">
                  <el-button :icon="Edit"
                    v-if="hasFeaturePermission('proxy.edit')"
                    class="group-row-edit table-edit-action"
                    plain
                    @click="openProxyLibraryDialog(row)"
                    ><span>{{ $t('编辑') }}</span></el-button
                  ><el-dropdown
                    v-if="hasFeaturePermission('proxy.edit') || hasFeaturePermission('proxy.delete')"
                    trigger="click"
                    popper-class="row-actions-menu"
                    ><button class="more-action">
                      <span></span><span></span><span></span></button
                    ><template #dropdown
                      ><el-dropdown-menu
                        ><el-dropdown-item
                          v-if="hasFeaturePermission('proxy.edit')"
                          @click="bindingDialog.open('proxy', row, proxyReferenceLabel(row))"
                          ><el-icon class="row-action-menu-icon"><Connection /></el-icon
                          ><span>{{ $t('关联环境') }}</span></el-dropdown-item
                        ><el-dropdown-item
                          v-if="hasFeaturePermission('proxy.delete')"
                          divided
                          class="envora-menu-danger danger-item"
                          @click="deleteLibraryProxy(row)"
                          ><el-icon class="row-action-menu-icon"
                            ><Delete /></el-icon
                          ><span>{{ $t('删除代理') }}</span></el-dropdown-item
                        ></el-dropdown-menu
                      ></template
                    ></el-dropdown
                  >
                </div></template
              ></el-table-column
            >
          <template #footer><EnvoraPagination
          v-model:current-page="proxyCurrentPage"
          v-model:page-size="proxyPageSize"
          :total="filteredProxies.length"
          >{{ $t('共') }} {{ filteredProxies.length }} {{ $t('个代理') }}</EnvoraPagination
        ></template></EnvoraDataTable>
        </div>
      </section>
      <section
        v-else-if="page === 'extensions'"
        class="content extensions-page"
      >
        <EnvoraToolbar class="environment-filter-container extension-toolbar">
          <div class="environment-filter-bar">
            <div class="filter-main-group">
              <EnvoraFilterField :label="$t('安装来源')"><EnvoraFilterSelect
                v-model="extensionSourceFilter"
                class="group-select"
                popper-class="environment-group-dropdown"
              >
                <template #prefix
                  ><el-icon><FolderOpened /></el-icon
                ></template>
                <el-option :label="$t('全部插件')" value="all" />
                <el-option :label="$t('本地上传')" value="upload" />
                <el-option :label="$t('应用商店')" value="store" />
              </EnvoraFilterSelect></EnvoraFilterField>
              <EnvoraFilterField :label="$t('扩展搜索')" wide><el-input
                v-model="extensionQuery"
                clearable
                class="main-search-input"
                :placeholder="$t('查找扩展：名称、版本或标识')"
                :prefix-icon="Search"
              /></EnvoraFilterField>
            </div>
            <div class="filter-action-group extension-actions">
              <el-button
                class="proxy-add-button"
                type="primary"
                @click="openExtensionAddDialog"
                >{{ $t('＋ 添加插件') }}</el-button
              >

            </div>
          </div>
        </EnvoraToolbar>
        <div
          class="table-card extension-table-card"
          v-loading="extensionLoading"
        >
          <EnvoraDataTable
            :empty-text="$t(tableCopy.extensions.emptyTitle)"
            :empty-description="$t(tableCopy.extensions.emptyDescription)"
            :label="$t(tableCopy.extensions.title)"
            :data="paginatedExtensions"
            height="100%"
          >
            <el-table-column
              :label="$t(tableCopy.extensions.columns.name)"
              min-width="270"
            >
              <template #default="{ row }"
                ><div class="extension-name-cell">
                  <span
                    :class="[
                      'extension-app-icon',
                      { 'has-own-icon': row.iconDataUrl },
                    ]"
                    ><img
                      v-if="row.iconDataUrl"
                      :src="row.iconDataUrl"
                      alt="" /><svg
                      v-else
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                    >
                      <rect x="3.5" y="3.5" width="17" height="17" rx="4" />
                      <rect x="7" y="7" width="3.4" height="3.4" rx="1" />
                      <rect x="13.6" y="7" width="3.4" height="3.4" rx="1" />
                      <rect x="7" y="13.6" width="3.4" height="3.4" rx="1" />
                      <path d="M15.3 13.2v4.2M13.2 15.3h4.2" /></svg
                  ></span>
                  <div>
                    <b>{{ row.name }}</b
                    ><small>{{ row.description || row.id }}</small>
                  </div>
                </div></template
              >
            </el-table-column>
            <el-table-column
              prop="version"
              :label="$t(tableCopy.extensions.columns.version)"
              width="120"
            />
            <el-table-column
              :label="$t(tableCopy.extensions.columns.source)"
              width="140"
              ><template #default="{ row }"
                ><span class="extension-source-tag">{{
                  row.source === "store" ? $t('应用商店') : $t('本地上传')
                }}</span></template
              ></el-table-column
            >
            <el-table-column
              :label="$t(tableCopy.extensions.columns.status)"
              width="130"
              ><template #default="{ row }"
                ><span
                  :class="['extension-status', { ready: row.installed }]"
                  >{{ row.installed ? $t('已就绪') : $t('文件缺失') }}</span
                ></template
              ></el-table-column
            >
            <el-table-column
              :label="$t(tableCopy.extensions.columns.default)"
              :width="uiLanguage === 'en-US' ? 130 : 104"
              ><template #default="{ row }"
                ><el-switch
                  :model-value="row.enabled !== false"
                  @change="(value) => toggleExtension(row, value)" /></template
            ></el-table-column>
            <el-table-column :label="$t('关联环境')" :width="uiLanguage === 'en-US' ? 148 : 116">
              <template #default="{ row }">
                <span v-if="row.bindingCount == null">{{ $t('全部环境') }}</span>
                <span v-else-if="row.bindingCount === 1">{{ $t('1 个环境') }}</span>
                <span v-else>{{ row.bindingCount ? $t('{0} 个环境', row.bindingCount) : $t('未分配') }}</span>
              </template>
            </el-table-column>
            <el-table-column
              :label="$t(tableCopy.extensions.columns.added)"
              width="190"
              ><template #default="{ row }">{{
                row.createdAt ? formatDateTime(row.createdAt) : "—"
              }}</template></el-table-column
            >
            <el-table-column :label="$t(tableCopy.extensions.columns.actions)"
              :width="uiLanguage === 'en-US' ? 234 : 200" fixed="right">
              <template #default="{ row }">
                <div class="group-row-actions extension-row-actions">
                  <el-button v-if="hasFeaturePermission('extension.edit')" :icon="Connection"
                    class="group-row-edit table-edit-action" plain :title="$t('分配环境')"
                    @click="bindingDialog.open('extension', row)">
                    <span>{{ $t('分配') }}</span>
                  </el-button>
                  <el-button :icon="Delete" class="kernel-delete-button" type="danger" plain @click="deleteExtension(row)">
                    <span>{{ $t('删除') }}</span>
                  </el-button>
                </div>
              </template>
            </el-table-column>
          <template #footer><EnvoraPagination
          v-model:current-page="extensionCurrentPage"
          v-model:page-size="extensionPageSize"
          :total="filteredExtensions.length"
          >{{ $t('共') }} {{ filteredExtensions.length }} {{ $t('个插件') }}</EnvoraPagination
        ></template></EnvoraDataTable>
        </div>
      </section>
      <section v-else-if="page === 'api' || page === 'api-docs'" class="content api-docs-page">        <div class="api-workspace-bar">
          <div class="api-workspace-title"><SectionSliders :size="22" /><div><b>{{ $t('自动化 API') }}</b></div></div>
          <div class="api-local-address">
            <div class="api-connection-summary">
              <span class="api-service-status" :class="{ 'api-offline': !apiSettings.running }"><i aria-hidden="true" />{{ apiSettings.running ? $t('运行中 · 仅本机') : $t('未启动') }}</span>
              <code :title="apiBaseUrl">{{ apiBaseUrl }}</code>
            </div>
            <div class="api-header-actions">
              <el-button :type="apiRunnerVisible ? 'primary' : 'default'" @click="apiRunnerVisible = !apiRunnerVisible"><ApiCode :size="16" />{{ apiRunnerVisible ? $t('收起调试') : $t('本地调试') }}</el-button>
              <el-button @click="copyApiText(apiBaseUrl)">{{ $t('复制地址') }}</el-button>
              <el-popover width="340" trigger="click" placement="bottom-end" popper-class="api-port-popover"><template #reference><el-button>{{ $t('端口设置') }}</el-button></template><div class="api-port-settings">
  <div class="api-port-heading"><span><SectionSliders :size="20" /></span><div><b>{{ $t('端口设置') }}</b></div></div>
  <div class="api-port-field"><label>{{ $t('监听端口') }} <span>1024–65535</span></label><el-input-number v-model="apiPortDraft" :min="1024" :max="65535" :controls="false" :disabled="apiSaving" /><small>{{ $t('仅允许本机连接 · 127.0.0.1') }}</small></div>
  <p class="api-port-note">{{ $t('更换端口后，调用脚本也需要更新地址。') }}</p>
  <div class="api-port-actions"><el-button :disabled="apiSaving" @click="useFreeAutomationPort">{{ $t('选择空闲端口') }}</el-button><el-button type="primary" :loading="apiSaving" @click="saveAutomationApiSettings">{{ $t('保存并启动') }}</el-button></div></div></el-popover>
            </div>
          </div>
        </div>

        <div class="api-explorer api-explorer-standalone" :class="{ 'is-runner-hidden': !apiRunnerVisible }">
          <aside class="api-explorer-nav">
            <div class="api-doc-brand">
              <span class="api-doc-brand-icon"
                ><svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M7 5.5h10M7 12h10M7 18.5h10" />
                  <circle cx="5" cy="5.5" r="1.5" />
                  <circle cx="5" cy="12" r="1.5" />
                  <circle cx="5" cy="18.5" r="1.5" /></svg
              ></span>
              <div>
                <b>{{ $t('接口文档') }}</b
                ><small>{{ apiEndpoints.length }} {{ $t('个可用接口') }}</small>
              </div>
            </div>
            <el-input
              v-model="apiEndpointQuery"
              clearable
              :placeholder="$t('输入接口名称或请求路径')"
              class="api-endpoint-search" :prefix-icon="Search"
            />
            <div class="api-explorer-nav-scroll">
              <template
                v-for="category in apiNavigationGroups"
                :key="category.key"
              >
                <div class="api-explorer-nav-title">
                  <component :is="apiDirectoryIcon(category.key)" :size="15" />{{ $t(category.title) }}
                  <span>{{ category.endpoints.length }}</span>
                </div>
                <button
                  v-for="endpoint in category.endpoints"
                  :key="endpoint.method + endpoint.path"
                  :class="{ active: selectedApiEndpoint === endpoint }"
                  @click="selectApiEndpoint(endpoint)"
                >
                  <component :is="apiDirectoryIcon(category.key, endpoint)" :size="16" /><span>{{ $t(endpoint.title) }}</span
                  ><b :class="endpoint.method.toLowerCase()">{{
                    endpoint.method
                  }}</b>
                </button>
              </template>
              <div v-if="!filteredApiEndpoints.length" class="api-nav-empty">
                {{ $t('没有匹配的接口') }}
              </div>
            </div>
          </aside>
          <div class="api-explorer-main api-doc-center">
            <div class="api-explorer-heading">
              <div>
                <div class="api-title-line">
                  <h2>{{ $t(selectedApiEndpoint.title) }}</h2>
                  <span class="api-method-label" :class="selectedApiEndpoint.method.toLowerCase()">{{ selectedApiEndpoint.method }}</span>
                </div>

              </div>
            </div>
            <div class="api-address-title"><ApiDatabase :size="16" />{{ $t('请求地址') }}</div><div class="api-route">
              <b :class="selectedApiEndpoint.method.toLowerCase()">{{
                selectedApiEndpoint.method
              }}</b
              ><code>{{ apiBaseUrl }}{{ selectedApiPath }}</code
              ><button @click="copyApiText(`${apiBaseUrl}${selectedApiPath}`)">
                <ApiCopy :size="15" />
              </button>
            </div>
            <div v-if="selectedApiEndpoint.dangerous" class="api-danger-note">
              {{ $t('该接口会真实修改数据或浏览器运行状态，发送前会再次确认。') }}
            </div>
            <h3 class="api-subtitle"><ApiInbox :size="16" />{{ $t('请求参数') }}</h3>
            <div class="api-param-card">
              <div class="api-param-title">{{ $t('Header 参数') }}</div><div class="api-param-columns"><span>{{ $t('参数名') }}</span><span>{{ $t('类型') }}</span><span>{{ $t('说明') }}</span><span>{{ $t('要求') }}</span></div>

              <div class="api-param-row">
                <code>Content-Type</code><b>string</b
                ><span>application/json</span><em>{{ $t('自动') }}</em>
              </div>
            </div>
            <div v-if="selectedApiEndpoint.id" class="api-param-card">
              <div class="api-param-title">{{ $t('Path 参数') }}</div><div class="api-param-columns"><span>{{ $t('参数名') }}</span><span>{{ $t('类型') }}</span><span>{{ $t('说明') }}</span><span>{{ $t('要求') }}</span></div>
              <div class="api-param-row api-path-doc">
                <code>id</code><b>string</b
                ><span>{{
                  selectedApiEndpoint.idLabel
                    ? $t('代理列表返回的完整代理 ID')
                    : $t('环境 ID，支持界面显示的前 8 位短 ID')
                }}</span
                ><em>{{ $t('必填') }}</em>
              </div>
            </div>
            <div v-if="selectedApiEndpoint.accountId" class="api-param-card">
              <div class="api-param-title">{{ $t('账号参数') }}</div>
              <div class="api-param-row">
                <code>accountId</code><b>string</b
                ><span>{{ $t('账号列表返回的完整账号 ID') }}</span><em>{{ $t('必填') }}</em>
              </div>
            </div>
            <div v-if="selectedApiEndpoint.query" class="api-param-card">
              <div class="api-param-title">{{ $t('Query 参数') }}</div>
              <p>
                {{ $t('q：搜索词；page：页码，从 1 开始；pageSize：每页数量，1 到 500。清空 Query 可返回完整数组。') }}
              </p>
            </div>
            <div v-if="selectedApiEndpoint.body" class="api-param-card">
              <div class="api-param-title">
                {{ $t('Body 参数') }} <span>application/json</span>
              </div>
              <pre class="api-annotated-body">{{ annotatedApiBody }}</pre>
            </div>
            <h3 class="api-subtitle"><ApiClipboard :size="16" />{{ $t('请求示例代码') }}</h3>
            <div class="api-code-samples">
              <div class="api-code-tabs">
                <button
                  v-for="language in apiCodeLanguages"
                  :key="language"
                  :class="{ active: apiCodeLanguage === language }"
                  @click="apiCodeLanguage = language"
                >
                  <component :is="{ Shell: ApiTerminal, JavaScript: ApiSquareCode, Python: ApiFileCode, HTTP: ApiGlobe }[language]" :size="16" :stroke-width="1.8" aria-hidden="true" />{{ language }}
                </button>
              </div>
              <div class="api-sample-code">
                <pre>{{ activeApiCode }}</pre>
                <button @click="copyApiText(activeApiCode, '示例代码已复制')">
                  <ApiCopy :size="14" />{{ $t('复制代码') }}
                </button>
              </div>
            </div>
            <h3 class="api-subtitle"><SectionMonitor :size="16" />{{ $t('返回说明') }}</h3>
            <div class="api-response-doc">
              <div><span></span><b>{{ $t('200 成功') }}</b><em>application/json</em></div>
              <pre>{{ apiResponseExample }}</pre>
            </div>
          </div>
          <aside v-show="apiRunnerVisible" class="api-debug-panel"><div class="api-request-card">
            <div class="api-debug-header">
              <div>
                <span>{{ $t('本地调试') }}</span><small>{{ $t('填写参数，发送真实请求') }}</small>
              </div>
              <el-button size="small" :disabled="apiDebugging" @click="clearApiRunner">{{ $t('清空') }}</el-button>
            </div>
            <div class="api-debug-route">
              <b :class="selectedApiEndpoint.method.toLowerCase()">{{
                selectedApiEndpoint.method
              }}</b
              ><code>{{ selectedApiEndpoint.path }}</code
              ><el-button
                type="primary"
                :loading="apiDebugging"
                @click="runApiDebug"
                >{{ $t('发送请求') }}</el-button
              >
            </div>
            <div class="api-debug-scroll"><div class="api-config-heading"><ApiDown :size="16" />{{ $t('请求配置') }}</div>
              <section class="api-debug-section">
                <h4>Headers <span>1</span></h4>

                <div class="api-debug-header-row">
                  <i>✓</i><b>Content-Type</b><code>application/json</code>
                </div>
              </section>
              <section v-if="selectedApiEndpoint.id" class="api-debug-section">
                <h4>
                  {{ $t('Path 参数') }}
                  <span>{{ selectedApiEndpoint.accountId ? 2 : 1 }}</span>
                </h4>
                <label class="api-debug-input-label"
                  ><span
                    >{{ $t(selectedApiEndpoint.idLabel || '环境 ID') }}
                    <em>{{ $t('必填') }}</em></span
                  ><el-input
                    v-model="apiDebugId"
                    :placeholder="
                      selectedApiEndpoint.idLabel
                        ? $t('填写完整代理 ID')
                        : $t('例如：2307d38c')
                    "
                    clearable
                /></label>
              </section>
              <section
                v-if="selectedApiEndpoint.accountId"
                class="api-debug-section"
              >
                <label class="api-debug-input-label"
                  ><span>{{ $t('账号 ID') }} <em>{{ $t('必填') }}</em></span
                  ><el-input
                    v-model="apiDebugAccountId"
                    :placeholder="$t('填写账号列表返回的 ID')"
                    clearable
                /></label>
              </section>
              <section
                v-if="selectedApiEndpoint.query"
                class="api-debug-section"
              >
                <label class="api-debug-input-label"
                  ><span>{{ $t('Query 参数') }}</span
                  ><el-input
                    v-model="apiDebugQuery"
                    placeholder="q=&page=1&pageSize=50"
                    clearable
                /></label>
              </section>
              <section
                v-if="selectedApiEndpoint.body"
                class="api-debug-section api-debug-body-section"
              >
                <h4>Body <span>JSON</span></h4>
                <el-input
                  v-model="apiDebugBody"
                  :aria-label="$t('请求 JSON')"
                  type="textarea"
                  :rows="11"
                  spellcheck="false"
                  class="api-body-editor"
                />
              </section>
              <div
                v-if="selectedApiEndpoint.dangerous"
                class="api-debug-warning"
              >
                {{ $t('发送此请求会真实修改本机环境数据或运行状态。') }}
              </div>
            </div>
            </div><div class="api-debug-result">
              <div>
                <h4><ApiClipboard :size="16" /> {{ $t('返回结果') }}</h4>
                <span v-if="apiDebugStatus">{{ apiDebugStatus }}</span
                ><button
                  v-if="apiDebugResponse"
                  @click="copyApiText(apiDebugResponse)"
                >
                  {{ $t('复制') }}
                </button>
              </div>
              <pre :class="{ empty: !apiDebugResponse }">{{
                apiDebugResponse || $t('点击上方“发送”按钮获取返回结果')
              }}</pre>
            </div>
          </aside>
        </div>
      </section>
      <section v-else-if="page === 'create' && editingEnvironmentId" class="create">
        <el-tabs v-model="activeTab" @tab-change="scrollToSection"
          ><el-tab-pane :label="$t('基础设置')" name="basic" /><el-tab-pane
            :label="$t('代理信息')"
            name="proxy" /><el-tab-pane
            :label="$t('账号平台')"
            name="account" /><el-tab-pane
            :label="$t('指纹配置')"
            name="fingerprint" /><el-tab-pane :label="$t('高级设置')" name="advanced"
        /></el-tabs>
        <div class="edit-grid">
          <el-form label-position="right" label-width="110px"
            ><div class="form-scroll-content">
              <div ref="basicSection" class="block section-card basic-settings-card">
                <div class="section-title">
                  <span class="section-icon" aria-hidden="true"><SectionMonitor :size="20" :stroke-width="1.8" /></span>
                  <div>
                    <h2>{{ $t('基础设置') }}</h2>

                  </div>
                </div>
                <el-form-item :label="$t('名称')"
                  ><el-input
                    v-model="form.name"
                    class="field-name"
                    :placeholder="$t('环境名称（选填）')" /></el-form-item
                ><el-form-item :label="$t('所属分组')"
                  ><el-select v-model="form.groupId" class="short"
                    ><el-option
                      :label="$t('未分组')"
                      value="__ungrouped__" /><el-option
                      v-for="group in groups"
                      :key="group.id"
                      :label="group.name"
                      :value="group.id" /></el-select></el-form-item
                ><el-form-item :label="$t('浏览器')">
                  <span class="browser-version-field">
                    <EnvironmentBrowserIcon width="17" height="17" aria-hidden="true" />
                    Chromium {{ kernelMajor }}
                    <LockKeyhole :size="14" aria-hidden="true" />
                  </span></el-form-item
                ><el-form-item :label="$t('操作系统')">
                  <span class="browser-version-field">
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                      <path d="M1 1h6.4v6.4H1zm7.6 0H15v6.4H8.6zM1 8.6h6.4V15H1zm7.6 0H15V15H8.6z" />
                    </svg>
                    Windows
                    <LockKeyhole :size="14" aria-hidden="true" />
                  </span>
                </el-form-item>
                <el-form-item label="User-Agent">
                  <div class="ua">
                    <span class="browser-version-field">
                      <ApiCode :size="16" aria-hidden="true" />
                      UA {{ kernelMajor }}
                      <LockKeyhole :size="14" aria-hidden="true" />
                    </span>
                    <el-input v-model="form.ua" aria-label="User-Agent" /><el-button
                      :title="$t('随机生成 User-Agent')" :aria-label="$t('随机生成 User-Agent')" @click="randomUa"
                      ><Shuffle :size="16" aria-hidden="true" /></el-button
                    >
                  </div></el-form-item
                ><el-form-item :label="$t('环境标签')"><el-select v-model="form.tags" multiple filterable allow-create default-first-option :multiple-limit="20" :placeholder="$t('输入标签后按回车添加')" class="medium"><el-option v-for="tag in form.tags" :key="tag" :label="tag" :value="tag" /></el-select></el-form-item><el-form-item :label="$t('备注')"
                  ><el-input
                    v-model="form.notes"
                    class="field-notes"
                    type="textarea"
                    :rows="2"
                    maxlength="2000"
                    show-word-limit
                /></el-form-item>
                <el-form-item label="Cookie" class="basic-cookie-field"
                  ><div class="basic-cookie-content">
                    <el-input
                      v-model="form.environmentCookies"
                      type="textarea"
                      :rows="3"
                      resize="none"
                      :placeholder="$t('支持 JSON / Netscape 格式的 Cookie')"
                    />
                    <div class="cookie-import-actions">
                      <span v-if="environmentCookieLoading"
                        >{{ $t('正在读取本地 Cookie 缓存…') }}</span
                      >
                      <span v-else
                        >{{ $t('已识别') }} {{ cookieCount(form.environmentCookies) }} {{ $t('条 · 按 Cookie 自带域名导入') }}</span
                      >
                      <div>
                        <button
                          type="button"
                          class="cookie-file-button merge-button"
                          @click="openCookiePasteMerge(form)"
                        >
                          {{ $t('粘贴合并') }}</button
                        ><el-button
                          v-if="form.environmentCookies"
                          link
                          type="danger"
                          @click="clearEnvironmentCookies(form)"
                          >{{ $t('清空') }}</el-button
                        >
                      </div>
                    </div>
                  </div></el-form-item
                >
              </div>
              <div ref="proxySection" class="block section-card proxy-settings-card">
                <div class="section-title">
                  <span class="section-icon" aria-hidden="true"><SectionNetwork :size="20" :stroke-width="1.8" /></span>
                  <div>
                    <h2>{{ $t('代理信息') }}</h2>

                  </div>
                </div>
<EnvoraProxyConfig v-model:method="x" v-model:type="form.proxyType" v-model:host="form.host" v-model:port="form.port" v-model:username="form.username" v-model:password="form.password" :checking="checking" :result="proxyResult" :error="proxyCheckError" @check="checkProxy" @paste="handleProxyPaste"><template #reference><el-form-item v-if="x === '引用代理'" :label="$t('选择代理')"
                  ><el-select
                    v-model="referencedProxyId"
                    class="proxy-reference-select"
                    popper-class="proxy-reference-popper"
                    :placeholder="$t('输入代理名称、认证账号或连接地址')"
                    filterable
                    fit-input-width
                    :filter-method="(query) => (createProxyQuery = query)"
                    @visible-change="
                      (visible) => {
                        if (!visible) createProxyQuery = '';
                      }
                    "
                    @change="applyReferencedProxy"
                  >
                    <el-option
                      v-for="proxy in createProxyOptions"
                      :key="proxy.id"
                      :value="proxy.id"
                      :label="proxyReferenceLabel(proxy)"
                    >
                      <div class="proxy-reference-option">
                        <em>{{
                          normalizedProxyType(proxy.type).toUpperCase()
                        }}</em
                        ><b>{{ proxy.name || `${proxy.host}:${proxy.port}` }}</b
                        ><span :title="proxy.username || $t('无账号')">{{
                          proxyAccountTag(proxy.username)
                        }}</span>
                      </div>
                    </el-option>
                  </el-select></el-form-item
                ></template>
                </EnvoraProxyConfig>
              </div>
              <div ref="accountSection" class="block section-card account-settings-card">
                <div class="section-title">
                  <span class="section-icon" aria-hidden="true"><SectionContact :size="20" :stroke-width="1.8" /></span>
                  <div>
                    <h2>{{ $t('账号平台') }}</h2>

                  </div>
                </div>
                <div class="account-cards">
                  <div
                    v-for="(account, index) in form.accounts"
                    :key="index"
                    class="account-entry-card"
                  >
                    <div class="account-entry-head">
                      <b>{{ $t('账号平台') }}</b
                      ><button
                        type="button"
                        @click="removeAccount(form, index)"
                      >
                        {{ $t('删除') }}
                      </button>
                    </div>
                    <el-form-item :label="$t('平台名称')"
                      ><el-input
                        v-model="account.platformName"
                        maxlength="40"
                        clearable
                        :placeholder="$t('账号名称（选填）')"
                    /></el-form-item>


                      <el-form-item :label="$t('平台地址')"
                        ><el-input
                          v-model="account.accountUrl"
                          :placeholder="$t('例如：https://www.amazon.com')"
                          @blur="
                            account.accountUrl = normalizePlatformUrl(
                              account.accountUrl,
                            )
                          "
                      /></el-form-item>
                      <el-form-item :label="$t('用户账号')"
                        ><el-input
                          v-model="account.accountUsername"
                          autocomplete="off"
                          :placeholder="$t('填写网站登录账号')"
                      /></el-form-item>
                      <el-form-item :label="$t('用户密码')"
                        ><el-input
                          v-model="account.accountPassword"
                          type="password"
                          show-password
                          autocomplete="new-password"
                          :placeholder="$t('填写网站登录密码')"
                      /></el-form-item>
                      <EnvoraAccountTotp v-model="account.accountTotpSecret" />

                  </div>
                  <button
                    type="button"
                    class="add-account-button"
                    @click="addAccount(form)"
                  >
                    <span>＋</span> {{ $t('添加账号') }}
                  </button>
                  <div class="account-start-page-card">
                    <div class="cookie-entry-head">
                      <b>{{ $t('标签页') }}</b><span>{{ $t('启动环境后打开的页面') }}</span>
                    </div>
                    <el-input
                      v-model="form.startUrl"
                      class="field-url"
                      type="textarea"
                      :rows="2"
                      :placeholder="$t('填写启动后访问的网址；留空跳过')"
                    />
                  </div>
                </div>
              </div>
              <div ref="fingerprintSection" class="block section-card fingerprint-settings-card">
                <div class="section-title">
                  <span class="section-icon" aria-hidden="true"><SectionFingerprint :size="20" :stroke-width="1.8" /></span>
                  <div>
                    <h2>{{ $t('指纹配置') }}</h2>

                  </div>
                </div>
                <el-form-item label="WebRTC"
                  ><el-select v-model="form.webRtcMode" class="medium"
                    ><el-option :label="$t('仅经代理')" value="proxy_only" /><el-option
                      :label="$t('阻止直连')"
                      value="disable" /><el-option
                      :label="$t('真实')"
                      value="default" /></el-select></el-form-item
                ><el-form-item :label="$t('时区')"
                  ><el-select v-model="form.timezoneOverride" filterable class="medium"
                    ><el-option
                      :label="$t('基于代理 IP（推荐）')"
                      value="auto" /><el-option v-for="zone in timezoneOptions" :key="zone" :label="zone" :value="zone" /></el-select></el-form-item
                ><el-form-item :label="$t('语言')"
                  ><el-select v-model="form.localeOverride" filterable class="medium"
                    ><el-option
                      :label="$t('基于代理 IP（推荐）')"
                      value="auto" /><el-option v-for="language in languageOptions" :key="language" :label="language" :value="language" /></el-select></el-form-item
                ><el-form-item :label="$t('WebGL 元数据')">
                  <div class="webgl-editor">
                    <el-segmented
                      v-model="webglMode"
                      :options="[{ label: $t('真实'), value: '真实' }, { label: $t('自定义'), value: '自定义' }]"
                    />
                    <div v-if="webglMode === '自定义'" class="webgl-panel">
                      <div class="webgl-row">
                        <span>{{ $t('厂商') }}</span
                        ><el-select v-model="form.vendor">
                          <el-option :label="$t('自动匹配')" value="random">
                            <div class="gpu-option">
                              <span class="gpu-option-icon auto"></span>
                              <span>{{ $t('自动匹配') }}</span>
                            </div>
                          </el-option>
                          <el-option label="Google Inc. (Intel)" value="intel">
                            <div class="gpu-option">
                              <span class="gpu-option-icon intel"></span>
                              <span>Google Inc. (Intel)</span>
                            </div>
                          </el-option>
                          <el-option
                            label="Google Inc. (NVIDIA)"
                            value="nvidia"
                          >
                            <div class="gpu-option">
                              <span class="gpu-option-icon nvidia"></span>
                              <span>Google Inc. (NVIDIA)</span>
                            </div>
                          </el-option>
                          <el-option label="Google Inc. (AMD)" value="amd">
                            <div class="gpu-option">
                              <span class="gpu-option-icon amd"></span>
                              <span>Google Inc. (AMD)</span>
                            </div>
                          </el-option>
                        </el-select>
                      </div>
                      <div class="webgl-row">
                        <span>{{ $t('渲染器') }}</span
                        ><el-select v-model="form.model" filterable>
                          <el-option
                            v-for="gpu in graphicsModels"
                            :key="gpu.value"
                            :label="$t(gpu.label)"
                            :value="gpu.value"
                          />
                        </el-select>
                      </div>
                    </div>
                  </div> </el-form-item
                ><el-form-item label="CPU"
                  ><el-select v-model="form.cpuThreads" class="medium"
                    ><el-option :label="$t('跟随硬件池')" :value="0" /><el-option
                      v-for="v in [4, 6, 8, 12, 16, 20, 24, 32]"
                      :key="v"
                      :label="$t('{0} 线程', v)"
                      :value="v" /></el-select></el-form-item
                ><el-form-item label="RAM"
                  ><el-select v-model="form.memoryGB" class="medium"
                    ><el-option :label="$t('跟随硬件池')" :value="0" /><el-option
                      v-for="v in [2, 4, 8, 16, 32]"
                      :key="v"
                      :label="`${v} GB`"
                      :value="v" /></el-select
                ></el-form-item>
              </div>
              <div ref="advancedSection" class="block section-card advanced-settings-card">
                <div class="section-title">
                  <span class="section-icon" aria-hidden="true"><SectionSliders :size="20" :stroke-width="1.8" /></span>
                  <div>
                    <h2>{{ $t('高级设置') }}</h2>

                  </div>
                </div>
                <el-form-item :label="$t('Canvas 保护')">
                  <el-segmented
                    v-model="form.canvasMode"
                    :options="protectionOptions"
                    class="protection-segmented"
                  />
                </el-form-item>
                <el-form-item :label="$t('音频隔离')">
                  <el-segmented
                    v-model="form.audioIsolation"
                    :options="protectionOptions"
                    class="protection-segmented"
                  />
                </el-form-item>
                <el-form-item :label="$t('端口扫描保护')">
                  <el-segmented
                    v-model="form.portScanProtection"
                    :options="protectionOptions"
                    class="protection-segmented"
                  />
                </el-form-item>
              </div>
            </div>
            <div class="actions">
              <el-button @click="cancelCreateOrEdit">{{ $t('取消') }}</el-button
              ><el-button type="primary" :loading="loading" @click="saveEnvironmentEdits">{{
                editingEnvironmentId ? $t('保存修改') : $t('创建')
              }}</el-button>
            </div></el-form
          >
          <div class="summary">
            <h2>
              {{ $t('环境概要') }}
              <a
                role="button"
                tabindex="0"
                @click="randomizeFingerprint()"
                @keyup.enter="randomizeFingerprint()"
                >{{ $t('随机指纹') }}</a
              >
            </h2>
            <dl>
              <dt class="summary-group-title">{{ $t('环境信息') }}</dt>
              <dt>{{ $t('浏览器') }}</dt>
              <dd>Envora [{{ kernelMajor }}]</dd>
              <dt>{{ $t('环境标识') }}</dt><dd>{{ editingEnvironmentId || $t('保存后生成') }}</dd>
              <dt>{{ $t('操作系统') }}</dt>
              <dd>Windows 64-bit</dd>
              <dt class="summary-group-title">{{ $t('网络与区域') }}</dt>
              <dt>{{ $t('代理协议') }}</dt>
              <dd>
                {{
                  form.proxyType === "none"
                    ? $t('不使用代理（直连）')
                    : form.proxyType.toUpperCase()
                }}
              </dd>
              <dt>{{ $t('代理出口') }}</dt>
              <dd>{{ proxyResult?.ip || $t('创建时自动检测') }}</dd>
              <dt>WebRTC</dt>
              <dd>
                {{
                  form.webRtcMode === "proxy_only"
                    ? $t('仅经代理')
                    : form.webRtcMode === "disable"
                      ? $t('阻止直连')
                      : $t('真实模式')
                }}
              </dd>
              <dt>{{ $t('时区') }}</dt>
              <dd>
                {{
                  form.timezoneOverride === "auto"
                    ? $t('基于代理 IP')
                    : form.timezoneOverride
                }}
              </dd>
              <dt>{{ $t('语言') }}</dt>
              <dd>
                {{
                  form.localeOverride === "auto"
                    ? $t('基于代理 IP')
                    : form.localeOverride
                }}
              </dd>
              <dt>{{ $t('地理位置') }}</dt><dd>{{ form.proxyType === 'none' ? $t('基于本地出口 IP') : $t('基于代理出口 IP') }}</dd>
              <dt class="summary-group-title">{{ $t('设备与指纹') }}</dt>
              <dt>{{ $t('字体列表') }}</dt><dd>{{ summarySavedConfig?.fonts ? $t('使用已保存配置') : $t('浏览器默认') }}</dd>
              <dt>{{ $t('字体指纹') }}</dt><dd>{{ $t('未提供独立配置') }}</dd>
              <dt>{{ $t('WebGL 厂商') }}</dt>
              <dd>{{ $t(summaryVendor) }}</dd>
              <dt>{{ $t('WebGL 显卡') }}</dt>
              <dd>{{ $t(summaryGpu) }}</dd>
              <dt>WebGPU</dt><dd>{{ summarySavedConfig?.webgpu?.vendor || $t('创建时匹配显卡') }}</dd>
              <dt>SpeechVoices</dt><dd>{{ summarySavedConfig ? (summarySavedConfig.voices?.length ? $t('已配置 {0} 项', summarySavedConfig.voices.length) : $t('浏览器默认')) : $t('创建时按语言生成') }}</dd>
              <dt>{{ $t('媒体设备') }}</dt><dd>{{ summarySavedConfig?.mediaDevices ? $t('使用已保存配置') : $t('浏览器默认') }}</dd>
              <dt>Do Not Track</dt><dd>{{ $t('未提供独立配置') }}</dd>
              <dt>{{ $t('电池信息') }}</dt><dd>{{ summarySavedConfig ? (summarySavedConfig.battery ? $t('使用已保存电池配置') : $t('浏览器默认')) : $t('创建时生成固定配置') }}</dd>
              <dt>{{ $t('触控点数') }}</dt><dd>{{ summarySavedConfig?.maxTouchPoints ?? 0 }}</dd>
              <dt>{{ $t('图形后端') }}</dt>
              <dd>D3D11</dd>
              <dt>CPU</dt>
              <dd>{{ summaryCpu }}</dd>
              <dt>RAM</dt>
              <dd>{{ form.memoryGB ? `${form.memoryGB} GB` : $t('自动匹配') }}</dd>
              <dt>{{ $t('分辨率') }}</dt>
              <dd>{{ summaryResolution }}</dd>
              <dt class="summary-group-title">{{ $t('隐私保护') }}</dt>
              <dt>Canvas</dt>
              <dd>
                {{
                  $t(form.canvasMode === "auto"
                    ? "渲染噪声"
                    : modeLabel(form.canvasMode))
                }}
              </dd>
              <dt>{{ $t('音频隔离') }}</dt>
              <dd>
                {{
                  $t(form.audioIsolation === "auto"
                    ? "已开启"
                    : modeLabel(form.audioIsolation))
                }}
              </dd>
              <dt>{{ $t('端口扫描保护') }}</dt>
              <dd>
                {{
                  $t(form.portScanProtection === "auto"
                    ? "已开启"
                    : modeLabel(form.portScanProtection))
                }}
              </dd>


            </dl>
          </div>
        </div>
      </section>
    </main>
    <EnvoraSettingsDialog v-model="settingsOpen" />
    <EnvoraCommandPalette
      v-model="commandOpen"
      :items="navigationGroups.flatMap((group) => group.items).concat(pageDefinitions.settings)"
      @navigate="navigateTo"
    />

    <EnvoraBatchLaunch v-if="batchLaunch" :batch="batchLaunch" />
    <Transition name="environment-launch-panel">
      <section
        v-if="activeEnvironmentLaunches.length"
        class="environment-launch-progress"
        :class="{ 'is-complete': environmentLaunchPercent === 100 }"
        aria-live="polite"
      >
        <div class="environment-launch-progress-main">
          <span class="environment-launch-progress-icon" aria-hidden="true">
            <svg v-if="environmentLaunchPercent === 100" viewBox="0 0 24 24" fill="none">
              <path d="m5 13 4 4L19 7" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
            <i v-else></i>
          </span>
          <div class="environment-launch-progress-copy">
            <div>
              <span class="launch-status">{{ environmentLaunchPercent === 100 ? $t('启动成功') : $t('正在启动') }}</span>
              <b :title="environmentLaunchCurrent?.name">{{
                activeEnvironmentLaunches.length > 1
                  ? $t('{0} 个环境', activeEnvironmentLaunches.length)
                  : environmentLaunchCurrent?.name || $t('环境')
              }}</b>
            </div>
            <small>{{ $t(environmentLaunchPercent === 100 ? '浏览器窗口已打开 · 运行中' : environmentLaunchCurrent?.message) }}</small>
          </div>
          <span class="launch-percent" aria-hidden="true">{{ environmentLaunchPercent }}%</span>
        </div>
        <el-progress
          :percentage="environmentLaunchPercent"
          :show-text="false"
          :stroke-width="6"
          :aria-label="$t('环境启动进度')"
        />
      </section>
    </Transition>

    <EnvoraSyncSetupDialog
      v-model="syncSetupVisible"
      v-model:primary="syncMasterId"
      :profiles="syncSelection"
      :starting="syncStarting"
      @start="startWindowSync"
    />

    <EnvoraDialog
      v-model="batchEnvironmentDialogVisible"
      width="820px"
      class="batch-environment-dialog"
      destroy-on-close
      :close-on-click-modal="false"
      :close-on-press-escape="!batchEnvironmentCreating"
      :show-close="!batchEnvironmentCreating"
    >
      <template #header>
        <div class="batch-environment-title">
          <span class="batch-environment-title-icon">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <rect x="5" y="4" width="12" height="14" rx="2" />
              <path d="M9 2.8h8.7a2 2 0 0 1 2 2v10.4" />
              <path d="M11 8v6M8 11h6" />
            </svg>
          </span>
          <div>
            <b>{{ $t('批量创建环境') }}</b>

          </div>
        </div>
      </template>
      <div class="batch-environment-help">
        <div>
          <b>{{ $t('使用 Excel 模板批量填写') }}</b>
          <span
            >{{ $t('复制模板第 2 行填写，每行一个环境。') }}</span
          >
        </div>
        <button
          type="button"
          class="batch-environment-template-button"
          :disabled="batchEnvironmentCreating"
          @click="exportBatchEnvironmentTemplate"
        >
          <el-icon><Download /></el-icon>
          {{ $t('下载 Excel 模板') }}
        </button>
      </div>
      <div
        class="batch-environment-dropzone"
        :class="{
          'is-dragging': batchEnvironmentDragActive,
          'has-file': batchEnvironmentFileName,
          'is-disabled': batchEnvironmentCreating || batchEnvironmentImporting,
        }"
        role="button"
        :tabindex="
          batchEnvironmentCreating || batchEnvironmentImporting ? -1 : 0
        "
        @click="selectBatchEnvironmentFile"
        @keydown.enter.prevent="selectBatchEnvironmentFile"
        @keydown.space.prevent="selectBatchEnvironmentFile"
        @dragenter.prevent="batchEnvironmentDragActive = true"
        @dragover.prevent="batchEnvironmentDragActive = true"
        @dragleave.prevent="batchEnvironmentDragActive = false"
        @drop.prevent.stop="handleBatchEnvironmentDrop"
      >
        <span class="batch-environment-dropzone-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24">
            <path d="M12 16V5m0 0L8.5 8.5M12 5l3.5 3.5" />
            <path
              d="M5 14.5v3A1.5 1.5 0 0 0 6.5 19h11a1.5 1.5 0 0 0 1.5-1.5v-3"
            />
          </svg>
        </span>
        <template v-if="batchEnvironmentImporting">
          <b>{{ $t('正在识别 Excel…') }}</b>
          <span>{{ $t('请稍候，不要关闭弹窗') }}</span>
        </template>
        <template v-else-if="batchEnvironmentFileName">
          <b>{{ batchEnvironmentFileName }}</b>
          <span
            >{{ $t('已识别') }}
            {{ batchEnvironmentRows.length }} {{ $t('个环境，点击或拖入可重新选择') }}</span
          >
        </template>
        <template v-else>
          <b>{{ $t('将 .xlsx 文件拖到这里，或点击选择文件') }}</b>
          <span>{{ $t('只读取本地 Excel，不会修改原文件；单次最多 100 个环境') }}</span>
        </template>
      </div>
      <div class="batch-environment-input-summary">
        <span
          >{{ $t('已识别') }} <b>{{ batchEnvironmentRows.length }}</b> {{ $t('个环境') }}</span
        >
        <span v-if="batchEnvironmentHasInvalidRows" class="has-error"
          >{{ $t('存在格式错误，请检查标红行') }}</span
        >
        <span
          v-else-if="
            batchEnvironmentSuccessCount || batchEnvironmentFailedCount
          "
        >
          {{ $t('成功') }} {{ batchEnvironmentSuccessCount }} {{ $t('个 · 失败') }}
          {{ batchEnvironmentFailedCount }} {{ $t('个') }}
        </span>
        <span v-else>{{ $t('单次最多 100 个') }}</span>
      </div>
      <section
        v-if="batchEnvironmentRows.length"
        class="batch-environment-preview"
      >
        <header>
          <b>{{ $t('配置预览') }}</b>
          <span>{{ $t('创建状态会逐行更新') }}</span>
        </header>
        <div class="batch-environment-preview-list">
          <article
            v-for="row in batchEnvironmentRows"
            :key="row.lineNumber"
            :class="[`is-${row.status}`]"
          >
            <span class="batch-environment-line-number">{{
              row.lineNumber
            }}</span>
            <div class="batch-environment-row-main">
              <b>{{
                row.config?.name ||
                row.raw.split(/\t|\|/)[0].trim() ||
                $t('未命名环境')
              }}</b>
              <small v-if="row.validationError || row.status === 'error'">{{
                row.resultMessage
              }}</small>
              <small v-else>{{
                row.config?.startUrl || row.config?.notes || $t('使用默认环境设置')
              }}</small>
            </div>
            <span class="batch-environment-row-meta">{{ row.groupLabel }}</span>
            <span class="batch-environment-row-meta proxy">{{
              row.proxyLabel
            }}</span>
            <em class="batch-environment-status">
              {{
                row.status === "success"
                  ? $t('创建成功')
                  : row.status === "error"
                    ? $t('创建失败')
                    : row.status === "invalid"
                      ? $t('格式错误')
                      : row.status === "creating"
                        ? $t('创建中')
                        : $t('等待创建')
              }}
            </em>
          </article>
        </div>
      </section>
      <template #footer>
        <el-button
          :disabled="batchEnvironmentCreating"
          @click="batchEnvironmentDialogVisible = false"
          >{{
            batchEnvironmentSuccessCount && !batchEnvironmentRemainingCount
              ? $t('完成')
              : $t('取消')
          }}</el-button
        >
        <el-button
          v-if="batchEnvironmentRemainingCount || !batchEnvironmentRows.length"
          type="primary"
          :loading="batchEnvironmentCreating"
          :disabled="
            !batchEnvironmentRows.length || batchEnvironmentHasInvalidRows
          "
          @click="createBatchEnvironments"
          >{{
            batchEnvironmentFailedCount
              ? $t('重试失败项 ({0})', batchEnvironmentFailedCount)
              : $t('批量创建 ({0})', batchEnvironmentRows.length)
          }}</el-button
        >
      </template>
    </EnvoraDialog>
    <EnvoraEditorDialog
      v-model="groupRemarkDialogVisible"
      class="note-edit-dialog group-remark-dialog"
      width="520px"
      :title="$t('修改分组备注')"
      :icon="NotebookPen"
      :detail="groupRemarkEdit.name"
      :save-text="$t('保存备注')"
      :saving="groupRemarkSaving"
      @save="saveGroupRemark"
    >
      <el-input
        v-model="groupRemarkEdit.remark"
        class="note-editor-input"
        type="textarea"
        :rows="5"
        :aria-label="$t('分组备注')"
        show-word-limit
        maxlength="200"
        resize="none"
        :placeholder="$t('补充分组用途或协作说明')"
      />
      <template #hint>{{ $t('备注保存在本机工作区') }}</template>
    </EnvoraEditorDialog>
    <EnvoraDialog
      v-model="groupMergeDialogVisible"
      class="group-dialog group-merge-dialog"
      width="440px"
      :close-on-click-modal="false"
    >
      <template #header>
        <div class="group-dialog-title">
          <span class="group-dialog-icon"><el-icon><NavSwitch /></el-icon></span>
          <div><b>{{ $t('合并分组') }}</b><small>{{ $t('迁移“') }}{{ groupMergeSource.name }}{{ $t('”的环境与人员权限') }}</small></div>
        </div>
      </template>
      <label class="group-dialog-field">
        <span>{{ $t('合并到') }}</span>
        <el-select v-model="groupMergeTargetId" :placeholder="$t('选择目标分组')" style="width:100%">
          <el-option v-for="group in groups.filter(item => item.id !== groupMergeSource.id)" :key="group.id" :label="group.name" :value="group.id" />
        </el-select>
      </label>
      <p class="group-merge-tip">{{ $t('合并后删除原分组，环境和人员权限转入目标分组。') }}</p>
      <template #footer>
        <el-button @click="groupMergeDialogVisible = false">{{ $t('取消') }}</el-button>
        <el-button type="primary" :loading="groupMergeSaving" :disabled="!groupMergeTargetId" @click="mergeGroup">{{ $t('确认合并') }}</el-button>
      </template>
    </EnvoraDialog>
    <EnvoraEditorDialog
      v-model="groupDialogVisible"
      class="group-editor-dialog"
      :title="editingGroup.id ? $t('重命名分组') : $t('新建分组')"
      :icon="editingGroup.id ? FolderPen : FolderPlus"
      @save="saveGroup"
    >
      <label class="group-dialog-field"
        ><span>{{ $t('分组名称') }}</span
        ><el-input
          v-model="editingGroup.name"
          :placeholder="$t('给这些环境起一个分组名称')"
          maxlength="30"
          show-word-limit
          autofocus
          @keyup.enter="saveGroup"
      /></label>
      <label class="group-dialog-field"
        ><span>{{ $t('备注') }}</span
        ><el-input
          v-model="editingGroup.remark"
          type="textarea"
          :rows="3"
          :placeholder="$t('添加用途说明（选填）')"
          maxlength="200"
          show-word-limit
      /></label>
    </EnvoraEditorDialog>
    <EnvoraBindingDialog ref="bindingDialog" :group-name="groupName" :reload-proxies="load"
      @extensions-changed="extensions = $event" />
    <EnvoraDialog
      v-model="proxyLibraryDialogVisible"
      width="620px"
      class="library-proxy-dialog"
      destroy-on-close
      :close-on-click-modal="false"
      :close-on-press-escape="false"
    >
      <template #header>
        <div class="library-proxy-title">
          <span class="library-proxy-title-icon">P</span>
          <div>
            <b>{{ proxyLibraryForm.id ? $t('编辑代理') : $t('添加代理') }}</b
            >
          </div>
        </div>
      </template>
      <el-form class="library-proxy-form" label-width="94px">
        <el-form-item :label="$t('代理名称')"
          ><el-input
            v-model="proxyLibraryForm.name"
            :placeholder="$t('自定义代理名称；留空使用连接地址')"
        /></el-form-item>
        <el-form-item :label="$t('代理类型')"
          ><el-select v-model="proxyLibraryForm.type"
            ><el-option label="HTTP" value="http" /><el-option
              label="HTTPS"
              value="https" /><el-option
              label="Socks5"
              value="socks5" /></el-select
        ></el-form-item>
        <el-form-item :label="$t('主机 : 端口')"
          ><div class="dialog-host-row">
            <el-input
              v-model="proxyLibraryForm.host"
              :placeholder="$t('粘贴地址及认证信息')"
              @paste="handleLibraryProxyPaste"
            /><b>:</b
            ><el-input-number
              v-model="proxyLibraryForm.port"
              :controls="false"
            /></div
        ></el-form-item>
        <el-form-item :label="$t('代理账号')"
          ><el-input
            v-model="proxyLibraryForm.username"
            :placeholder="$t('填写代理认证账号（可选）')"
        /></el-form-item>
        <el-form-item :label="$t('代理密码')"
          ><el-input
            v-model="proxyLibraryForm.password"
            type="password"
            :placeholder="$t('填写代理认证密码（可选）')"
            show-password
        /></el-form-item>
        <el-form-item class="library-proxy-check-item">
          <div class="library-proxy-check-row">
            <el-button
              v-if="hasFeaturePermission('proxy.check')"
              :loading="proxyLibraryChecking"
              @click="checkLibraryProxy"
              >{{ $t('检查代理') }}</el-button
            ><span>{{ $t('验证代理连通性与出口 IP') }}</span>
          </div>
        </el-form-item>
        <div v-if="proxyLibraryForm.exitIp" class="library-proxy-result">
          <span>✓</span><b>{{ proxyLibraryForm.exitIp }}</b
          ><img
            v-if="countryFlagUrl(proxyLibraryForm.country)"
            :src="countryFlagUrl(proxyLibraryForm.country)"
            :alt="proxyLibraryForm.country"
          /><i></i><em>{{ $t('代理连接正常') }}</em>
        </div>
      </el-form>
      <template #footer
        ><el-button @click="proxyLibraryDialogVisible = false">{{ $t('取消') }}</el-button
        ><el-button type="primary" @click="saveLibraryProxy"
          >{{ $t('保存代理') }}</el-button
        ></template
      >
    </EnvoraDialog>
    <EnvoraDialog
      v-model="bulkProxyDialogVisible"
      width="640px"
      class="bulk-proxy-dialog"
      destroy-on-close
      :close-on-click-modal="false"
      :close-on-press-escape="false"
    >
      <template #header>
        <div class="bulk-proxy-title">
          <span class="bulk-proxy-title-icon"><el-icon><Connection /></el-icon></span>
          <div>
            <b>{{ $t('添加代理') }}</b>
          </div>
        </div>
      </template>
      <div class="bulk-proxy-type-row">
        <span>{{ $t('代理类型') }}</span>
        <el-select v-model="bulkProxyType" class="bulk-proxy-type-select">
          <template #prefix><span class="bulk-proxy-type-icon"><i></i><i></i><i></i><i></i></span></template>
          <el-option label="HTTP" value="http" />
          <el-option label="HTTPS" value="https" />
          <el-option label="Socks5" value="socks5" />
        </el-select>
        <small><i>i</i>{{ $t('统一使用所选类型') }}</small>
      </div>
      <div class="bulk-proxy-help">
        <i>i</i><span><b>{{ $t('每行输入一个代理') }}</b>
        <small>{{ $t('格式：主机 : 端口 : 账号 : 密码（也可用空格分隔）') }}</small></span>
      </div>
      <el-input
        v-model="bulkProxyText"
        class="bulk-proxy-input"
        type="textarea"
        :rows="12"
        resize="none"
        :placeholder="$t('示例：\ngw.dataimpulse.com:823:username:password\n127.0.0.1 8080 username password\n192.168.1.1:1080:user:pass')"
      />
      <div class="bulk-proxy-count">
        <span><el-icon><Notebook /></el-icon>{{ $t('示例格式') }}</span>
        <p>{{ $t('已输入') }} <b>{{ bulkProxyText.split(/\r?\n/).filter((line) => line.trim()).length }}</b> {{ $t('行') }}</p>
      </div>
      <template #footer
        ><el-button @click="bulkProxyDialogVisible = false">{{ $t('取消') }}</el-button
        ><el-button
          type="primary"
          :disabled="!bulkProxyText.trim()"
          @click="saveBulkProxies"
          >{{ $t('批量添加') }}</el-button
        ></template
      >
    </EnvoraDialog>
    <EnvoraEditorDialog
      v-model="accountDialogVisible"
      class="account-edit-dialog"
      width="600px"
      :title="$t('修改账号平台')"
      :icon="SectionContact"
      :detail="$t('环境标识  ') + accountEdit.id.slice(0, 8)"
      :save-text="$t('保存修改')"
      :saving="accountSaving"
      @save="saveAccountEditor"
    >
      <el-form v-loading="accountCookieLoading" class="account-edit-form" label-position="top">
        <div ref="accountCards" class="account-cards">
          <section
            v-for="(account, index) in accountEdit.accounts"
            :key="index"
            class="account-entry-card"
          >
            <div class="account-entry-head">
              <b>{{ $t('账号') }} {{ index + 1 }}</b>
              <button type="button" :aria-label="$t('删除账号 ') + (index + 1)" @click="removeAccount(accountEdit, index)">
                <Trash2 :size="15" aria-hidden="true" />{{ $t('删除') }}
              </button>
            </div>
            <el-form-item :label="$t('平台名称')">
              <el-input v-model="account.platformName" maxlength="40" clearable :placeholder="$t('平台名称（选填）')" />
            </el-form-item>
            <el-form-item :label="$t('平台地址')">
              <el-input
                v-model="account.accountUrl"
                placeholder="https://example.com"
                @blur="account.accountUrl = normalizePlatformUrl(account.accountUrl)"
              />
            </el-form-item>
            <el-form-item :label="$t('用户账号')">
              <el-input v-model="account.accountUsername" autocomplete="off" :placeholder="$t('填写网站登录账号')" />
            </el-form-item>
            <el-form-item :label="$t('用户密码')">
              <el-input
                v-model="account.accountPassword"
                type="password"
                show-password
                autocomplete="new-password"
                :placeholder="$t('填写网站登录密码')"
              />
            </el-form-item>
            <EnvoraAccountTotp v-model="account.accountTotpSecret" />
          </section>
          <button type="button" class="add-account-button" @click="addEditorAccount">
            <UserRoundPlus :size="18" aria-hidden="true" />{{ $t('添加账号') }}
          </button>
        </div>
        <div class="account-start-pages">
          <div class="start-pages-heading">
            <PanelTop :size="17" aria-hidden="true" />
            <b>{{ $t('启动标签页') }}</b>
            <span>{{ $t('启动环境时自动打开') }}</span>
          </div>
          <el-input
            v-model="accountEdit.startUrl"
            :aria-label="$t('启动标签页')"
            type="textarea"
            :rows="3"
            resize="none"
            :placeholder="$t('输入网址，留空则跳过')"
          />
        </div>
      </el-form>
    </EnvoraEditorDialog>
    <EnvoraEditorDialog
      v-model="noteDialogVisible"
      class="note-edit-dialog"
      :title="$t('修改备注')"
      :icon="NotebookPen"
      :detail="$t('环境标识  ') + noteEdit.id.slice(0, 8)"
      :save-text="$t('保存备注')"
      :saving="noteSaving"
      @save="saveNoteEditor"
    >
      <el-input
        class="note-editor-input"
        v-model="noteEdit.notes"
        type="textarea"
        :rows="5"
        :aria-label="$t('修改备注')"
        show-word-limit
        maxlength="2000"
        resize="none"
        :placeholder="$t('记下环境用途或待办事项')"
      />
    </EnvoraEditorDialog>
    <EnvoraEditorDialog
      v-model="nameDialogVisible"
      class="name-edit-dialog"
      :title="$t('修改环境名称')"
      :icon="PenLine"
      :detail="$t('环境标识  ') + nameEdit.id.slice(0, 8)"
      :save-text="$t('保存名称')"
      :saving="nameSaving"
      @save="saveNameEditor"
      @opened="$refs.nameEditorInput?.focus?.()"
    >
      <el-input
        ref="nameEditorInput"
        v-model="nameEdit.name"
        :aria-label="$t('修改环境名称')"
        show-word-limit
        maxlength="80"
        clearable
        :placeholder="$t('输入环境名称（选填）')"
        class="name-editor-input"
        @keyup.enter="saveNameEditor"
      />
      <template #hint><kbd>Enter</kbd> {{ $t('保存') }}</template>
    </EnvoraEditorDialog>
    <EnvoraEditorDialog
      v-model="cookieMergeDialogVisible"
      class="cookie-merge-dialog"
      width="560px"
      :title="$t('粘贴合并 Cookie')"
      :icon="ClipboardPaste"
      :detail="$t('匹配的 Cookie 将被覆盖')"
      :save-text="$t('确认合并')"
      :save-disabled="!cookieMergeText.trim()"
      @save="confirmCookiePasteMerge"
    >
      <el-input
        v-model="cookieMergeText"
        type="textarea"
        :rows="8"
        resize="none"
        :aria-label="$t('要合并的 Cookie')"
        :placeholder="$t('粘贴 JSON 或 Netscape 格式的 Cookie')"
        class="cookie-merge-input"
      />
      <template #hint>{{ $t('已识别') }} {{ cookieCount(cookieMergeText) }} {{ $t('条') }}</template>
    </EnvoraEditorDialog>
    <EnvoraEditorDialog
      v-model="tagDialogVisible"
      class="tag-edit-dialog"
      width="520px"
      :title="$t('管理标签')"
      :icon="Tags"
      :detail="$t('环境标识  ') + tagEdit.id.slice(0, 8)"
      :save-text="$t('保存标签')"
      :saving="tagSaving"
      @save="saveTagEditor"
    >
      <el-select
        v-model="tagEdit.tags"
        :aria-label="$t('环境标签')"
        multiple
        :multiple-limit="20"
        filterable
        allow-create
        default-first-option
        :placeholder="$t('写下标签，按 Enter 添加')"
        class="tag-editor-select"
      />
      <template #hint><kbd>Enter</kbd> {{ $t('添加标签 ·') }} {{ tagEdit.tags.length }} / 20</template>
    </EnvoraEditorDialog>
    <EnvoraDialog
      v-model="extensionAddDialogVisible"
      width="560px"
      class="extension-add-dialog"
      :show-close="!extensionAdding"
      destroy-on-close
      :close-on-click-modal="false"
      :close-on-press-escape="false"
    >
      <template #header>
        <div class="extension-add-title">
          <span
            ><svg viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M8.4 4.5h2.1a2.3 2.3 0 1 1 4.6 0h2.5a2 2 0 0 1 2 2v3.1a2.3 2.3 0 1 1 0 4.6v3.3a2 2 0 0 1-2 2H6.4a2 2 0 0 1-2-2v-3.3a2.3 2.3 0 1 0 0-4.6V6.5a2 2 0 0 1 2-2z"
              /></svg
          ></span>
          <div>
            <b>{{ $t('添加插件') }}</b
            >
          </div>
        </div>
      </template>
      <div class="extension-add-body">
        <div class="extension-method-tabs" role="group" :aria-label="$t('插件添加方式')">
          <button type="button" :class="{ active: extensionAddMethod === 'store' }" :aria-pressed="extensionAddMethod === 'store'" :disabled="extensionAdding" @click="extensionAddMethod = 'store'"><span><Connection /></span><div><b>{{ $t('谷歌商城') }}</b><small>{{ $t('通过链接或插件 ID 获取') }}</small></div></button>
          <button type="button" :class="{ active: extensionAddMethod === 'local' }" :aria-pressed="extensionAddMethod === 'local'" :disabled="extensionAdding" @click="extensionAddMethod = 'local'"><span><FolderOpened /></span><div><b>{{ $t('本地插件') }}</b><small>{{ $t('选择已解压的插件文件夹') }}</small></div></button>
        </div>
        <div v-if="extensionAddMethod === 'store'" class="extension-add-panel extension-store-panel">
          <label for="extension-store-source">{{ $t('谷歌商城链接或插件 ID') }}</label>
          <el-input id="extension-store-source" v-model="extensionStoreSource" :disabled="extensionAdding" :placeholder="$t('粘贴插件详情页链接或 32 位插件 ID')" clearable @keyup.enter="submitExtensionAdd" />

        </div>
        <div
          v-else
          :class="[
            'extension-add-panel',
            'extension-upload-panel',
            { dragging: extensionDragActive, selected: extensionLocalPath },
          ]"
          role="button"
          tabindex="0"
          @click="chooseExtensionFolder"
          @keydown.enter.prevent="chooseExtensionFolder"
          @keydown.space.prevent="chooseExtensionFolder"
          @dragenter.prevent.stop="extensionDragActive = true"
          @dragover.prevent.stop="extensionDragActive = true"
          @dragleave.prevent.stop="leaveExtensionFolderDrop"
          @drop.prevent.stop="dropExtensionFolder"
        >
          <span class="extension-upload-icon"
            ><svg viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M3.5 7.5h6l1.7 2h9.3v8.2a2.3 2.3 0 0 1-2.3 2.3H5.8a2.3 2.3 0 0 1-2.3-2.3V7.5Z"
              />
              <path
                d="M3.5 7.5V6.3A2.3 2.3 0 0 1 5.8 4h3.7l1.7 2h7a2.3 2.3 0 0 1 2.3 2.3v1.2"
              /></svg
          ></span>
          <b>{{
            extensionLocalPath ? $t('已选择插件文件夹') : $t('选择本地插件文件夹')
          }}</b>
          <p>
            {{
              extensionDragActive
                ? $t('松开以选择文件夹')
                : $t('点击或拖入插件文件夹')
            }}
          </p>
          <span
            v-if="extensionLocalPath"
            class="extension-selected-path"
            :title="extensionLocalPath"
          >
            <span>{{ extensionPathParts.parent }}</span>
            <span>{{ extensionPathParts.folder }}</span>
          </span>
          <span v-else class="extension-folder-control"
            ><svg viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M3.5 7.5h6l1.7 2h9.3v8.2a2.3 2.3 0 0 1-2.3 2.3H5.8a2.3 2.3 0 0 1-2.3-2.3V7.5Z"
              /></svg
            >{{ $t('选择文件夹') }}</span
          >
        </div>
      </div>
      <template #footer>
        <el-button :disabled="extensionAdding" @click="extensionAddDialogVisible = false">{{ $t('取消') }}</el-button>
        <el-button
          type="primary"
          :loading="extensionAdding"
          @click="submitExtensionAdd"
        >
          {{ extensionAddMethod === 'store' ? (extensionAdding ? $t('正在获取') : $t('获取插件')) : $t('确认') }}
        </el-button>
      </template>
    </EnvoraDialog>
    <EnvoraEditorDialog
      v-model="proxyDialogVisible"
      class="proxy-dialog"
      width="520px"
      :title="$t('代理网络配置')"
      :icon="SectionNetwork"
      :detail="$t('环境标识  ') + editingProxy.id.slice(0, 8)"
      :save-text="$t('保存修改')"
      :saving="proxySaving"
      @save="saveEditingProxy"
    >
      <el-form class="proxy-edit-form" label-position="top">
        <EnvoraProxyConfig
          v-model:method="editingProxyMethod"
          v-model:type="editingProxy.type"
          v-model:host="editingProxy.host"
          v-model:port="editingProxy.port"
          v-model:username="editingProxy.username"
          v-model:password="editingProxy.password"
          v-model:auth-expanded="editingProxyAuthExpanded"
          collapsible-auth
          :checking="proxyChecking"
          :result="editingProxyHasCheckResult ? editingProxy : null"
          :error="editingProxyCheckError"
          @check="checkEditingProxy"
          @paste="handleEditingProxyPaste"
        >
          <template #reference>
            <el-form-item v-if="editingProxyMethod === '引用代理'" :label="$t('选择代理')">
              <el-select
                v-model="editingReferencedProxyId"
                class="proxy-reference-select"
                popper-class="proxy-reference-popper"
                :placeholder="$t('输入代理名称、认证账号或连接地址')"
                filterable
                fit-input-width
                :filter-method="(query) => (editingProxyQuery = query)"
                @visible-change="
                  (visible) => {
                    if (!visible) editingProxyQuery = '';
                  }
                "
                @change="applyEditingReferencedProxy"
              >
                <el-option
                  v-for="proxy in editingProxyOptions"
                  :key="proxy.id"
                  :value="proxy.id"
                  :label="proxyReferenceLabel(proxy)"
                >
                  <div class="proxy-reference-option">
                    <em>{{ normalizedProxyType(proxy.type).toUpperCase() }}</em
                    ><b>{{ proxy.name || `${proxy.host}:${proxy.port}` }}</b
                    ><span :title="proxy.username || $t('无账号')">{{
                      proxyAccountTag(proxy.username)
                    }}</span>
                  </div>
                </el-option>
              </el-select>
            </el-form-item>
          </template>
        </EnvoraProxyConfig>
      </el-form>
      <template #hint>{{ $t('重启环境后生效') }}</template>
    </EnvoraEditorDialog>
  </div>
</template>

<style scoped>
main { --page-header-height: 56px; }
.envora-batch-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 auto 0 0;
  padding: 0;
  border: 0;
}
.envora-batch-row:disabled { opacity: .6; }
.move-group-chevron { margin-left: 6px; }
</style>
