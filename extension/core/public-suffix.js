import serializedRules from './public-suffix-data.js';

const suffixRules = new Set(serializedRules.split('\n'));

// Only decide whether the entire hostname is itself a public suffix; the
// standard PSL implicit wildcard cannot match an entire multi-label hostname.
export function isPublicSuffix(hostname) {
  if (suffixRules.has(`!${hostname}`)) return false;
  const firstDot = hostname.indexOf('.');
  return suffixRules.has(hostname)
    || (firstDot !== -1 && suffixRules.has(`*.${hostname.slice(firstDot + 1)}`));
}
