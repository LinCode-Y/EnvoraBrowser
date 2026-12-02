const PROXY_TYPES = new Set(["http", "https", "socks5"]);

const FIELD_ALIASES = {
  名称: "name",
  环境名称: "name",
  分组: "group",
  所属分组: "group",
  代理: "proxy",
  启动页: "startUrl",
  启动网址: "startUrl",
  备注: "notes",
  内核: "kernel",
  标签: "tags",
};

function decodeUrlPart(value) {
  try {
    return decodeURIComponent(value || "");
  } catch {
    return value || "";
  }
}

function normalizeProxyType(value) {
  const type = String(value || "http")
    .trim()
    .toLowerCase();
  if (type === "socks5h") return "socks5";
  if (!PROXY_TYPES.has(type)) throw new Error(`不支持的代理类型“${value}”`);
  return type;
}

function validateProxy(proxy) {
  const host = String(proxy.host || "").trim();
  const port = Number(proxy.port);
  if (!host) throw new Error("代理缺少主机地址");
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("代理端口必须是 1 到 65535 的整数");
  }
  return {
    type: normalizeProxyType(proxy.type || proxy.scheme || "http"),
    host,
    port,
    username: String(proxy.username || ""),
    password: String(proxy.password || ""),
    libraryId: String(proxy.libraryId || proxy.id || "").trim(),
  };
}

export function parseBatchProxy(value) {
  if (value == null || value === "") return null;
  if (typeof value === "object" && !Array.isArray(value)) {
    if (value.enabled === false || value.type === "none") return null;
    if ((value.libraryId || value.id) && !value.host) {
      return {
        type: normalizeProxyType(value.type || value.scheme || "http"),
        host: "",
        port: 0,
        username: "",
        password: "",
        libraryId: String(value.libraryId || value.id).trim(),
      };
    }
    return validateProxy(value);
  }

  const text = String(value).trim();
  if (!text || /^(?:none|direct|直连|不使用代理)$/i.test(text)) return null;

  if (/^[a-z][a-z\d+.-]*:\/\//i.test(text)) {
    let parsed;
    try {
      parsed = new URL(text);
    } catch {
      throw new Error("代理网址格式不正确");
    }
    return validateProxy({
      type: parsed.protocol.replace(":", ""),
      host: parsed.hostname,
      port: parsed.port,
      username: decodeUrlPart(parsed.username),
      password: decodeUrlPart(parsed.password),
    });
  }

  const parts = text.includes(":") ? text.split(":") : text.split(/\s+/);
  if (parts.length < 2) {
    return {
      type: "http",
      host: "",
      port: 0,
      username: "",
      password: "",
      libraryId: text,
    };
  }
  return validateProxy({
    host: parts[0],
    port: parts[1],
    username: parts[2] || "",
    password: parts.slice(3).join(text.includes(":") ? ":" : " "),
  });
}

function normalizeJsonConfig(input) {
  const config = {};
  Object.entries(input).forEach(([key, value]) => {
    config[FIELD_ALIASES[key] || key] = value;
  });
  return config;
}

export function parseBatchEnvironmentLine(rawLine) {
  const line = String(rawLine || "").trim();
  if (!line) throw new Error("该行为空");

  let config;
  if (line.startsWith("{")) {
    try {
      config = JSON.parse(line);
    } catch {
      throw new Error("JSON 格式不正确");
    }
    if (!config || typeof config !== "object" || Array.isArray(config)) {
      throw new Error("JSON 必须是一个环境配置对象");
    }
    config = normalizeJsonConfig(config);
  } else {
    const separator = line.includes("\t")
      ? "\t"
      : line.includes("|")
        ? "|"
        : null;
    const parts = separator
      ? line.split(separator).map((part) => part.trim())
      : [line];
    config = {
      name: parts[0] || "",
      group: parts[1] || "",
      proxy: parts[2] || "",
      startUrl: parts[3] || "",
      notes: parts.slice(4).join(" | ").trim(),
    };
  }

  const normalized = { ...config };
  if (Object.prototype.hasOwnProperty.call(config, "proxy")) {
    normalized.proxy = parseBatchProxy(config.proxy);
  } else if (config.host || config.port) {
    normalized.proxy = parseBatchProxy({
      type: config.proxyType,
      host: config.host,
      port: config.port,
      username: config.username,
      password: config.password,
      libraryId: config.proxyLibraryId,
    });
  }
  normalized.name = String(config.name || "").trim();
  normalized.group = String(
    config.group ?? config.groupName ?? config.groupId ?? "",
  ).trim();
  normalized.startUrl = String(config.startUrl || "").trim();
  normalized.notes = String(config.notes || "").trim();
  return normalized;
}

export function parseBatchEnvironmentLines(text, { maxItems = 100 } = {}) {
  return String(text || "")
    .split(/\r?\n/)
    .map((raw, index) => ({ raw, lineNumber: index + 1 }))
    .filter((item) => item.raw.trim())
    .map((item, index) => {
      if (index >= maxItems) {
        return {
          ...item,
          config: null,
          error: `单次最多创建 ${maxItems} 个环境`,
        };
      }
      try {
        return {
          ...item,
          config: parseBatchEnvironmentLine(item.raw),
          error: "",
        };
      } catch (error) {
        return { ...item, config: null, error: error.message || String(error) };
      }
    });
}
