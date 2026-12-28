/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isObjectLike } from "@noobot/shared/value";
import { isIP } from "node:net";

const SENSITIVE_FIELD_PATTERNS = [
  "password",
  "token",
  "secret",
  "authorization",
  "cookie",
  "credential",
  "api_key",
  "ssh_key",
  "connection_string",
  "dsn",
  "jdbc",
];
const REDACTED_SENSITIVE_FIELD_VALUE = "[Redacted]";

function normalizeSensitiveFieldText(input = "") {
  const source = String(input || "")
    .trim()
    .toLowerCase();
  let output = "";
  let separatorPending = false;
  for (const character of source) {
    const code = character.codePointAt(0);
    const allowed =
      (code >= 48 && code <= 57) ||
      (code >= 97 && code <= 122) ||
      (code >= 0x4e00 && code <= 0x9fa5);
    if (allowed) {
      if (separatorPending && output) output += "_";
      output += character;
      separatorPending = false;
    } else {
      separatorPending = true;
    }
  }
  return output;
}
function canonicalSensitiveFieldText(input = "") {
  return normalizeSensitiveFieldText(input).replaceAll("_", "").replaceAll("-", "");
}
const canonicalPatterns = SENSITIVE_FIELD_PATTERNS.map(canonicalSensitiveFieldText);
function matchesSensitiveFieldPattern(input = "") {
  const canonical = canonicalSensitiveFieldText(input);
  return canonicalPatterns.some((pattern) => canonical.includes(pattern));
}
function sanitizeSensitiveFields(value, depth = 0, options = {}) {
  const maxDepth = Number.isInteger(options.maxDepth) ? options.maxDepth : 32;
  const replacement = options.replacement || REDACTED_SENSITIVE_FIELD_VALUE;
  const sensitiveFields = new Map();
  function sanitize(current, currentDepth) {
    if (currentDepth > maxDepth)
      return options.maxDepthValue === undefined ? current : options.maxDepthValue;
    if (Array.isArray(current)) return current.map((item) => sanitize(item, currentDepth + 1));
    if (typeof current === "string" && options.sanitizeText) return options.sanitizeText(current);
    if (!isObjectLike(current)) return current;
    const out = {};
    for (const [key, child] of Object.entries(current)) {
      if (!sensitiveFields.has(key)) sensitiveFields.set(key, matchesSensitiveFieldPattern(key));
      out[key] = sensitiveFields.get(key) ? replacement : sanitize(child, currentDepth + 1);
    }
    return out;
  }
  return sanitize(value, depth);
}
function maskRangePreservingFormat(value = "") {
  return String(value).replace(/[\p{L}\p{N}]/gu, "x");
}
function isValidCnId(value) {
  if (!/^\d{17}[\dXx]$/.test(value)) return false;
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const checks = "10X98765432";
  const sum = weights.reduce((total, weight, index) => total + Number(value[index]) * weight, 0);
  return checks[sum % 11] === value[17].toUpperCase();
}
function isValidBankCard(value) {
  const normalized = String(value).replace(/[ -]/g, "");
  if (!/^\d{12,19}$/.test(normalized)) return false;
  let sum = 0;
  let doubled = false;
  for (let i = normalized.length - 1; i >= 0; i -= 1) {
    let digit = Number(normalized[i]);
    if (doubled && (digit *= 2) > 9) digit -= 9;
    sum += digit;
    doubled = !doubled;
  }
  return sum % 10 === 0;
}
function isValidInternationalPhone(value) {
  const digits = String(value).replace(/\D/g, "");
  return String(value).trim().startsWith("+") && digits.length >= 8 && digits.length <= 15;
}
function isValidUsSsn(value) {
  const digits = String(value).replace(/-/g, "");
  if (!/^\d{9}$/.test(digits)) return false;
  const area = Number(digits.slice(0, 3));
  return (
    area !== 0 &&
    area !== 666 &&
    area < 900 &&
    digits.slice(3, 5) !== "00" &&
    digits.slice(5) !== "0000"
  );
}
function isValidIban(value) {
  const compact = String(value).replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(compact)) return false;
  const rearranged = compact.slice(4) + compact.slice(0, 4);
  let remainder = 0;
  for (const character of rearranged) {
    const numeric = /[A-Z]/.test(character) ? String(character.charCodeAt(0) - 55) : character;
    for (const digit of numeric) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}
function isPrivateOrLocalIpv4(value = "") {
  if (isIP(value) !== 4) return false;
  const [first, second] = value.split(".").map(Number);
  return (
    first === 10 ||
    first === 127 ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  );
}
function expandIpv6(value = "") {
  if (isIP(value) !== 6) return [];
  const halves = value.toLowerCase().split("::");
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  const sections =
    halves.length === 1 ? head : [...head, ...Array.from({ length: missing }, () => "0"), ...tail];
  return sections.length === 8
    ? sections.map((section) => Number.parseInt(section || "0", 16))
    : [];
}
function isPrivateOrLocalIpv6(value = "") {
  const sections = expandIpv6(value);
  if (sections.length !== 8) return false;
  const isLoopback = sections.slice(0, 7).every((section) => section === 0) && sections[7] === 1;
  const firstSection = sections[0];
  const isUniqueLocal = (firstSection & 0xfe00) === 0xfc00;
  const isLinkLocal = (firstSection & 0xffc0) === 0xfe80;
  return isLoopback || isUniqueLocal || isLinkLocal;
}
function collectPiiRanges(text) {
  const ranges = [];
  const addMatches = (regex, validator = () => true) => {
    for (const match of text.matchAll(regex)) {
      if (match.groups?.identifier === undefined && validator(match[0])) {
        ranges.push([match.index, match.index + match[0].length]);
      }
    }
  };
  addMatches(/(?<![\w.+-])[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}(?![\w.-])/giu);
  addMatches(
    /(?<identifier>(?<![a-f\d])[a-f\d]{8}(?<uuidSeparator>-?)[a-f\d]{4}\k<uuidSeparator>4[a-f\d]{3}\k<uuidSeparator>[89ab][a-f\d]{3}\k<uuidSeparator>[a-f\d]{12}(?![a-f\d]))|(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)/gi,
  );
  addMatches(/(?<![\w+])\+\d(?:[ ()-]*\d){7,14}(?!\d)/g, isValidInternationalPhone);
  addMatches(/(?<!\d)\d{17}[\dXx](?![\dXx])/g, isValidCnId);
  addMatches(/(?<![\d-])\d{3}-\d{2}-\d{4}(?![\d-])/g, isValidUsSsn);
  addMatches(/(?<![A-Z0-9_-])(?:\d[ -]?){12,19}(?![A-Z0-9_-])/gi, isValidBankCard);
  addMatches(/(?<![A-Z0-9])[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){11,30}(?![A-Z0-9])/gi, isValidIban);
  addMatches(
    /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/g,
    (value) => isIP(value) === 4 && !isPrivateOrLocalIpv4(value),
  );
  addMatches(
    /(?<![\w:])(?=[A-F0-9:]*:)[A-F0-9:]{2,39}(?![\w:])/gi,
    (value) => isIP(value) === 6 && !isPrivateOrLocalIpv6(value),
  );
  addMatches(/(?<![A-F0-9])(?:[A-F0-9]{2}[:-]){5}[A-F0-9]{2}(?![A-F0-9])/gi);

  ranges.push(...collectPassportRanges(text));
  return ranges;
}

function collectPassportRanges(text) {
  const source = String(text || "");
  const searchable = source.toLowerCase();
  const labels = [
    "passport number",
    "passport_number",
    "passport-number",
    "passport no",
    "passport_no",
    "passport-no",
    "护照号码",
    "passport",
    "旅券番号",
    "护照号",
    "护照",
  ];
  const ranges = [];
  for (let index = 0; index < source.length; index += 1) {
    const label = labels.find((candidate) => searchable.startsWith(candidate, index));
    if (!label) continue;
    let cursor = index + label.length;
    while (/\s/.test(source[cursor] || "")) cursor += 1;
    if (":=#".includes(source[cursor] || "")) cursor += 1;
    while (/\s/.test(source[cursor] || "")) cursor += 1;
    const start = cursor;
    while (cursor < source.length && cursor - start < 20 && /[A-Z0-9 -]/i.test(source[cursor])) {
      cursor += 1;
    }
    while (cursor > start && (source[cursor - 1] === " " || source[cursor - 1] === "-")) {
      cursor -= 1;
    }
    if (
      cursor - start >= 7 &&
      /[A-Z0-9]/i.test(source[start]) &&
      /[A-Z0-9]/i.test(source[cursor - 1])
    ) {
      ranges.push([start, cursor]);
    }
  }
  return ranges;
}
function shannonEntropy(value = "") {
  if (!value) return 0;
  const counts = new Map();
  for (const character of value) counts.set(character, (counts.get(character) || 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const probability = count / value.length;
    entropy -= probability * Math.log2(probability);
  }
  return entropy;
}
const SECRET_RULES = [
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bglpat-[A-Za-z0-9_-]{20,}\b/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bAIza[A-Za-z0-9_-]{35}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g,
  /\bnpm_[A-Za-z0-9]{36}\b/g,
  /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g,
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
];
const BEARER_SECRET = /\bBearer\s+([A-Za-z0-9._~+/=-]+)/gi;
const SECRET_ASSIGNMENT =
  /\b(?:api[_-]?key|secret|token|password|passwd|pwd|client[_-]?secret|access[_-]?token|refresh[_-]?token|private[_-]?key|auth)\b\s*[:=]\s*(?:(['"])([^'"]{8,})\1|([^\s'",;，；。]{8,}))/gi;
function collectSecretRanges(text) {
  const value = String(text || "");
  const ranges = [];
  for (const pattern of SECRET_RULES) {
    for (const match of value.matchAll(pattern))
      ranges.push([match.index, match.index + match[0].length]);
  }
  ranges.push(...collectPrivateKeyRanges(value));
  for (const match of value.matchAll(BEARER_SECRET)) {
    const start = match.index + match[0].lastIndexOf(match[1]);
    ranges.push([start, start + match[1].length]);
  }
  for (const match of value.matchAll(SECRET_ASSIGNMENT)) {
    const secret = match[2] || match[3];
    if (secret.length < 20 && shannonEntropy(secret) < 3) continue;
    const start = match.index + match[0].lastIndexOf(secret);
    ranges.push([start, start + secret.length]);
  }
  return ranges;
}

function collectPrivateKeyRanges(value) {
  const beginPrefix = "-----BEGIN ";
  const headerSuffix = "PRIVATE KEY-----";
  const ranges = [];
  let cursor = 0;
  while ((cursor = value.indexOf(beginPrefix, cursor)) >= 0) {
    const headerEnd = value.indexOf(headerSuffix, cursor + beginPrefix.length);
    if (headerEnd < 0) break;
    const type = value.slice(cursor + beginPrefix.length, headerEnd);
    if ([...type].some((character) => !/[A-Z0-9 ]/.test(character))) {
      cursor += beginPrefix.length;
      continue;
    }
    const endMarker = `-----END ${type}${headerSuffix}`;
    const end = value.indexOf(endMarker, headerEnd + headerSuffix.length);
    if (end < 0) {
      cursor = headerEnd + headerSuffix.length;
      continue;
    }
    ranges.push([cursor, end + endMarker.length]);
    cursor = end + endMarker.length;
  }
  return ranges;
}
function applyMaskedRanges(text, ranges) {
  const merged = ranges
    .map(([start, end]) => [Math.max(0, start), Math.min(text.length, end)])
    .filter(([start, end]) => end > start)
    .sort((a, b) => a[0] - b[0])
    .reduce((all, range) => {
      const last = all.at(-1);
      if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
      else all.push([...range]);
      return all;
    }, []);
  let output = text;
  for (let index = merged.length - 1; index >= 0; index -= 1) {
    const [start, end] = merged[index];
    output =
      output.slice(0, start) +
      maskRangePreservingFormat(output.slice(start, end)) +
      output.slice(end);
  }
  return output;
}
function sanitizePersonalInformation(text = "") {
  const value = String(text || "");
  return applyMaskedRanges(value, collectPiiRanges(value));
}
function sanitizeSecrets(text = "") {
  const value = String(text || "");
  return applyMaskedRanges(value, collectSecretRanges(value));
}
function sanitizeText(text = "", options = {}) {
  const value =
    options.personalInformation === false ? String(text || "") : sanitizePersonalInformation(text);
  return options.secrets === false ? value : sanitizeSecrets(value);
}
function sanitizeStructuredStrings(value, options = {}) {
  if (typeof value === "string") {
    return /^sha256:[a-f0-9]{64}$/.test(value) ? value : sanitizeText(value, options);
  }
  if (Array.isArray(value)) return value.map((item) => sanitizeStructuredStrings(item, options));
  if (!isObjectLike(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [key, sanitizeStructuredStrings(child, options)]),
  );
}
function sanitizeToolResultText(toolResultText, options = {}) {
  if (typeof toolResultText !== "string") throw new TypeError("tool_result_not_text");
  const parsed = JSON.parse(toolResultText);
  if (!isObjectLike(parsed) || Array.isArray(parsed)) {
    throw new TypeError("tool_result_not_object");
  }
  const fieldSanitized = sanitizeSensitiveFields(parsed);
  return JSON.stringify(sanitizeStructuredStrings(fieldSanitized, options));
}
function sanitizeHeaders(headers = {}, options = {}) {
  return sanitizeSensitiveFields(headers, 0, { replacement: options.replacement || "[REDACTED]" });
}
function sanitizeUrl(rawUrl = "", options = {}) {
  const replacement = options.replacement || "[REDACTED]";
  const value = String(rawUrl || "");
  if (!value || !value.includes("?")) return sanitizePersonalInformation(value);
  try {
    const parsed = new URL(value, "http://noobot.local");
    for (const key of parsed.searchParams.keys()) {
      if (matchesSensitiveFieldPattern(key)) parsed.searchParams.set(key, replacement);
    }
    const output = /^(?:https?|wss?):\/\//i.test(value)
      ? parsed.toString()
      : `${parsed.pathname}${parsed.search}${parsed.hash}`;
    return sanitizePersonalInformation(output);
  } catch {
    return sanitizePersonalInformation(value);
  }
}

export {
  SENSITIVE_FIELD_PATTERNS,
  REDACTED_SENSITIVE_FIELD_VALUE,
  normalizeSensitiveFieldText,
  canonicalSensitiveFieldText,
  matchesSensitiveFieldPattern,
  sanitizeSensitiveFields,
  sanitizeSecrets,
  sanitizeToolResultText,
  sanitizePersonalInformation,
  sanitizeHeaders,
  sanitizeUrl,
};
