import * as flags from "country-flag-icons/string/3x2";

const urls = new Map();

export function countryCode(value) {
  const code = String(value || "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : "";
}

export function countryFlagUrl(value) {
  const code = countryCode(value);
  if (!flags[code]) return "";
  if (!urls.has(code)) {
    urls.set(code, "data:image/svg+xml," + encodeURIComponent(flags[code]));
  }
  return urls.get(code);
}
