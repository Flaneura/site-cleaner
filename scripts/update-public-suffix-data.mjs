// Usage: node scripts/update-public-suffix-data.mjs /path/to/public_suffix_list.dat
// Download separately from https://publicsuffix.org/list/public_suffix_list.dat.
import { readFileSync, writeFileSync } from 'node:fs';
import { domainToASCII } from 'node:url';

const raw = readFileSync(process.argv[2], 'utf8');
const commit = raw.match(/^\/\/ COMMIT: ([a-f0-9]{40})$/m)?.[1];
if (!commit || !raw.includes('===END PRIVATE DOMAINS===')) {
  throw new Error('Expected a complete Public Suffix List with source metadata');
}
const rules = raw.split(/\r?\n/).map((line) => line.trim())
  .filter((line) => line && !line.startsWith('//'))
  .map((line) => {
    const prefix = line.startsWith('!') ? '!' : line.startsWith('*.') ? '*.' : '';
    const ascii = domainToASCII(line.slice(prefix.length));
    if (!ascii) throw new Error('Invalid public suffix list entry');
    return prefix + ascii;
  });
const header = `// Derived from https://publicsuffix.org/list/public_suffix_list.dat, commit ${commit}.
// Includes ICANN and PRIVATE entries. Regenerate with scripts/update-public-suffix-data.mjs.
// This Source Code Form is subject to the terms of the Mozilla Public License,
// v. 2.0. If a copy of the MPL was not distributed with this file, obtain one
// at https://mozilla.org/MPL/2.0/.
`;
writeFileSync(new URL('../extension/core/public-suffix-data.js', import.meta.url),
  header + 'export default ' + JSON.stringify(rules.join('\n')) + ';\n');
