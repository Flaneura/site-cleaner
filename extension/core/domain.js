import { isPublicSuffix } from './public-suffix.js';

/**
 * Strict domain normalization, hostname matching, and origin validation.
 * Security constraint: NEVER use substring/includes matching. Fail-closed on malformed inputs.
 */

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

const DISALLOWED_SCHEMES_RE = /^(chrome|chrome-extension|edge|about|file|javascript|data|blob|view-source|moz-extension|safari-extension|ftp|ws|wss|mailto|tel):/i;

/**
 * Checks whether a string is a valid dotted-quad IPv4 address.
 * @param {string} host
 * @returns {boolean}
 */
export function isIPv4Address(host) {
  if (typeof host !== 'string') return false;
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return false;
    const num = Number(part);
    if (num < 0 || num > 255) return false;
  }
  return true;
}

/**
 * Checks whether a string is a canonical bracketed IPv6 literal (e.g. "[::1]", "[2001:db8::1]").
 * Uses WHATWG URL parser to enforce strict RFC 5952 canonicalization.
 * @param {string} host
 * @returns {boolean}
 */
export function isIPv6Address(host) {
  if (typeof host !== 'string' || !host.startsWith('[') || !host.endsWith(']')) {
    return false;
  }
  try {
    const parsed = new URL(`http://${host}`);
    return parsed.hostname.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Validates a normalized ASCII hostname (Punycode already applied by URL parser).
 * Supports standard DNS domains (e.g. example.com, sub.example.test), localhost, IPv4, and canonical IPv6 literals.
 * Rejects wildcards, ports, paths, spaces, or single-label arbitrary words.
 * @param {string} hostname
 * @returns {boolean}
 */
export function isValidRuleHostname(hostname) {
  if (typeof hostname !== 'string' || hostname.length === 0 || hostname.length > 253) {
    return false;
  }
  if (hostname === 'localhost') {
    return true;
  }
  if (isIPv4Address(hostname) || isIPv6Address(hostname)) {
    return true;
  }
  // Reject malformed IPv6 or illegal characters
  if (hostname.includes(':') || hostname.includes('[') || hostname.includes(']') || hostname.includes('*')) {
    return false;
  }
  if (hostname.startsWith('.') || hostname.endsWith('.') || hostname.includes('..')) {
    return false;
  }

  const labels = hostname.split('.');
  if (labels.length < 2) {
    return false;
  }

  for (const label of labels) {
    if (label.length < 1 || label.length > 63) {
      return false;
    }
    if (!/^[a-z0-9-]+$/.test(label)) {
      return false;
    }
    if (label.startsWith('-') || label.endsWith('-')) {
      return false;
    }
  }

  const tld = labels[labels.length - 1];
  // TLD must not be all-numeric (prevents malformed IPv4 like 999.999.999.999 or 127.0.1)
  if (/^\d+$/.test(tld)) {
    return false;
  }

  return true;
}

/**
 * Inspects user input and extracts canonical hostname, optional explicit origin, and explicit port metadata.
 * @param {string} rawInput
 * @returns {{ valid: true, domain: string, extractedOrigin?: string, explicitPort?: string, hasExplicitScheme: boolean } | { valid: false, errorCode: string }}
 */
export function inspectDomainInput(rawInput) {
  if (typeof rawInput !== 'string') {
    return { valid: false, errorCode: 'EMPTY_INPUT' };
  }

  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { valid: false, errorCode: 'EMPTY_INPUT' };
  }

  if (trimmed.includes('*')) {
    return { valid: false, errorCode: 'WILDCARD_NOT_ALLOWED' };
  }

  if (/\s/.test(trimmed)) {
    return { valid: false, errorCode: 'INVALID_DOMAIN' };
  }

  if (DISALLOWED_SCHEMES_RE.test(trimmed)) {
    return { valid: false, errorCode: 'UNSUPPORTED_PROTOCOL' };
  }

  const hasExplicitScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  // Support bare IPv6 literals without brackets (e.g. "::1" or "2001:db8::1")
  const looksLikeBareIPv6 = !hasExplicitScheme
    && !trimmed.startsWith('[')
    && (trimmed.match(/:/g)?.length ?? 0) >= 2
    && /^[0-9a-f:.]+$/i.test(trimmed);

  const candidateUrl = hasExplicitScheme
    ? trimmed
    : (looksLikeBareIPv6 ? `https://[${trimmed}]` : `https://${trimmed}`);

  let parsed;
  try {
    parsed = new URL(candidateUrl);
  } catch {
    return { valid: false, errorCode: 'INVALID_DOMAIN' };
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return { valid: false, errorCode: 'UNSUPPORTED_PROTOCOL' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, errorCode: 'INVALID_DOMAIN' };
  }

  // Strip a single trailing root dot if present (e.g. "example.com.")
  let hostname = parsed.hostname.toLowerCase();
  if (hostname.endsWith('.') && !hostname.endsWith('..')) {
    hostname = hostname.slice(0, -1);
  }

  // Reject inputs like "https://example.com..foo" or bare paths without host
  if (!isValidRuleHostname(hostname)) {
    return { valid: false, errorCode: 'INVALID_DOMAIN' };
  }

  // Check whether rawInput explicitly included a port (even when default 80/443 was normalized away by URL)
  const portMatch = trimmed.match(/^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:\[[^\]]+\]|[^/:?#]+):(\d{1,5})(?:[/?#]|$)/i);

  return {
    valid: true,
    domain: hostname,
    extractedOrigin: hasExplicitScheme ? parsed.origin : undefined,
    explicitPort: parsed.port || (portMatch ? portMatch[1] : undefined),
    hasExplicitScheme
  };
}

/**
 * Converts user input (domain or full HTTP/HTTPS URL) into a canonical ASCII lowercase hostname.
 * @param {string} rawInput
 * @returns {{ valid: true, domain: string, extractedOrigin?: string } | { valid: false, errorCode: string }}
 */
export function normalizeDomainInput(rawInput) {
  const inspected = inspectDomainInput(rawInput);
  if (!inspected.valid) {
    return inspected;
  }
  return {
    valid: true,
    domain: inspected.domain,
    extractedOrigin: inspected.extractedOrigin
  };
}

/**
 * Safely parses an HTTP/HTTPS URL and extracts canonical hostname and origin.
 * Returns null for chrome://, about:, file://,extension pages, or malformed URLs.
 * @param {string} urlStr
 * @returns {{ url: string, protocol: string, hostname: string, origin: string } | null}
 */
export function parseHttpUrl(urlStr) {
  if (typeof urlStr !== 'string' || !urlStr) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch {
    return null;
  }
  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return null;
  }
  let hostname = parsed.hostname.toLowerCase();
  if (hostname.endsWith('.') && !hostname.endsWith('..')) {
    hostname = hostname.slice(0, -1);
  }
  if (!hostname || !parsed.origin || parsed.origin === 'null') {
    return null;
  }
  return {
    url: parsed.href,
    protocol: parsed.protocol,
    hostname,
    origin: parsed.origin
  };
}

export function isRuleScopeAllowed(domain, includeSubdomains) {
  return !includeSubdomains || !isPublicSuffix(domain);
}

/**
 * Strictly checks whether a target hostname matches a site rule.
 * Never uses substring includes(). Handles exact match and subdomain match safely.
 * @param {string} targetHostname
 * @param {{ domain: string, includeSubdomains?: boolean }} rule
 * @returns {boolean}
 */
export function isHostnameMatchingRule(targetHostname, rule) {
  if (typeof targetHostname !== 'string' || !targetHostname || !rule || typeof rule.domain !== 'string') {
    return false;
  }

  let host = targetHostname.toLowerCase();
  if (host.endsWith('.') && !host.endsWith('..')) {
    host = host.slice(0, -1);
  }

  const ruleDomain = rule.domain.toLowerCase();
  if (!isValidRuleHostname(ruleDomain) || !isRuleScopeAllowed(ruleDomain, rule.includeSubdomains)) {
    return false;
  }

  // Reject malformed target hostnames containing URL delimiters or wildcards
  if (host.includes('/') || host.includes('?') || host.includes('#') || host.includes('*') || /\s/.test(host)) {
    return false;
  }
  if (!isIPv6Address(host) && (host.includes(':') || host.includes('[') || host.includes(']'))) {
    return false;
  }

  if (host === ruleDomain) {
    return true;
  }

  if (Boolean(rule.includeSubdomains)) {
    // IPv4 and IPv6 addresses cannot have subdomains (e.g. 1.127.0.0.1 is NOT a subdomain of 127.0.0.1)
    if (isIPv4Address(ruleDomain) || isIPv4Address(host) || isIPv6Address(ruleDomain) || isIPv6Address(host)) {
      return false;
    }
    return host.endsWith(`.${ruleDomain}`);
  }

  return false;
}

/**
 * Strictly checks whether a full URL matches a site rule.
 * @param {string} urlStr
 * @param {{ domain: string, includeSubdomains?: boolean }} rule
 * @returns {boolean}
 */
export function isUrlMatchingRule(urlStr, rule) {
  const parsed = parseHttpUrl(urlStr);
  if (!parsed) {
    return false;
  }
  return isHostnameMatchingRule(parsed.hostname, rule);
}

/**
 * Finds all rules matching a given hostname.
 * @param {string} hostname
 * @param {Array<object>} rules
 * @param {{ onlyEnabled?: boolean }} [options]
 * @returns {Array<object>}
 */
export function findMatchingRulesForHostname(hostname, rules, { onlyEnabled = true } = {}) {
  if (!hostname || !Array.isArray(rules)) {
    return [];
  }
  return rules.filter((rule) => {
    if (!rule || (onlyEnabled && !rule.enabled)) {
      return false;
    }
    return isHostnameMatchingRule(hostname, rule);
  });
}

/**
 * Validates that an origin string is strictly formatted as `http(s)://host[:port]`
 * and belongs to the provided rule. Used as a fail-closed guard before browsingData.remove().
 * @param {string} originStr
 * @param {{ domain: string, includeSubdomains?: boolean }} rule
 * @returns {boolean}
 */
export function validateOriginForRule(originStr, rule) {
  if (typeof originStr !== 'string' || !originStr || !rule) {
    return false;
  }
  let parsed;
  try {
    parsed = new URL(originStr);
  } catch {
    return false;
  }
  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }
  // Exact canonical origin check: rejects trailing slashes, paths, queries, or hashes
  if (parsed.origin !== originStr) {
    return false;
  }
  let hostname = parsed.hostname.toLowerCase();
  if (hostname.endsWith('.') && !hostname.endsWith('..')) {
    hostname = hostname.slice(0, -1);
  }
  return isHostnameMatchingRule(hostname, rule);
}
