import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const extDir = path.resolve(__dirname, '../../extension');

function listFilesRecursive(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

test('manifest.json adheres strictly to Principle of Least Privilege (MV3, minimal permissions, zero host_permissions)', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(
    [...manifest.permissions].sort(),
    ['browsingData', 'history', 'storage', 'tabs']
  );

  // Must NOT request host_permissions, content_scripts, cookies, scripting, or remote resources
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(manifest.optional_host_permissions, undefined);
  assert.equal(manifest.content_scripts, undefined);
  assert.equal(manifest.externally_connectable, undefined);
  assert.equal(manifest.web_accessible_resources, undefined);
});

function stripJsComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

test('extension source contains ZERO forbidden deletion APIs or login-destroying DataTypeSet flags', () => {
  const jsFiles = listFilesRecursive(extDir).filter((f) => f.endsWith('.js'));
  assert.ok(jsFiles.length >= 6, 'Expected all extension JS modules to be scanned');

  const forbiddenPatterns = [
    { re: /\bhistory\.deleteAll\b/, reason: 'chrome.history.deleteAll is strictly prohibited' },
    { re: /\bhistory\.deleteRange\b/, reason: 'chrome.history.deleteRange is strictly prohibited' },
    { re: /\bbrowsingData\.removeHistory\b/, reason: 'chrome.browsingData.removeHistory is strictly prohibited' },
    { re: /\bbrowsingData\.removeCache\b/, reason: 'chrome.browsingData.removeCache (global) is strictly prohibited' },
    { re: /\bbrowsingData\.removeCookies\b/, reason: 'Removing cookies is strictly prohibited' },
    { re: /\bbrowsingData\.removeLocalStorage\b/, reason: 'Removing localStorage is strictly prohibited' },
    { re: /\bbrowsingData\.removeIndexedDB\b/, reason: 'Removing indexedDB is strictly prohibited' },
    { re: /\bbrowsingData\.removePasswords\b/, reason: 'Removing passwords is strictly prohibited' },
    { re: /\bbrowsingData\.removeFormData\b/, reason: 'Removing autofill formData is strictly prohibited' },
    { re: /\bbrowsingData\.removeCacheStorage\b/, reason: 'Removing cacheStorage is strictly prohibited' },
    { re: /\bbrowsingData\.removeServiceWorkers\b/, reason: 'Removing serviceWorkers is strictly prohibited' },
    { re: /\bchrome\.cookies\b/, reason: 'Reading or modifying cookies is strictly prohibited' },
    { re: /\bchrome\.scripting\b/, reason: 'Injecting scripts into web pages is strictly prohibited' },
    { re: /\bcookies\s*:\s*true\b/, reason: 'DataTypeSet cookies:true is strictly prohibited' },
    { re: /\blocalStorage\s*:\s*true\b/, reason: 'DataTypeSet localStorage:true is strictly prohibited' },
    { re: /\bindexedDB\s*:\s*true\b/, reason: 'DataTypeSet indexedDB:true is strictly prohibited' },
    { re: /\bcacheStorage\s*:\s*true\b/, reason: 'DataTypeSet cacheStorage:true is strictly prohibited' },
    { re: /\bserviceWorkers\s*:\s*true\b/, reason: 'DataTypeSet serviceWorkers:true is strictly prohibited' },
    { re: /\bwebSQL\s*:\s*true\b/, reason: 'DataTypeSet webSQL:true is strictly prohibited' },
    { re: /\bpasswords\s*:\s*true\b/, reason: 'DataTypeSet passwords:true is strictly prohibited' },
    { re: /\bformData\s*:\s*true\b/, reason: 'DataTypeSet formData:true is strictly prohibited' },
    { re: /\bfileSystems\s*:\s*true\b/, reason: 'DataTypeSet fileSystems:true is strictly prohibited' }
  ];

  for (const file of jsFiles) {
    const content = stripJsComments(fs.readFileSync(file, 'utf8'));
    const rel = path.relative(extDir, file);
    for (const { re, reason } of forbiddenPatterns) {
      assert.equal(re.test(content), false, `${rel} violated rule: ${reason}`);
    }
  }
});

test('extension source contains ZERO external network calls, telemetry, eval, or CSP violations', () => {
  const allFiles = listFilesRecursive(extDir);

  const prohibitedCodePatterns = [
    { re: /\bfetch\s*\(/, reason: 'External network fetch() is prohibited' },
    { re: /\bXMLHttpRequest\b/, reason: 'XMLHttpRequest is prohibited' },
    { re: /\bnew\s+WebSocket\b/, reason: 'WebSocket connections are prohibited' },
    { re: /\bsendBeacon\b/, reason: 'navigator.sendBeacon telemetry is prohibited' },
    { re: /\beval\s*\(/, reason: 'eval() is prohibited' },
    { re: /\bnew\s+Function\s*\(/, reason: 'new Function() is prohibited' }
  ];

  for (const file of allFiles) {
    if (file.endsWith('.png')) continue;
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(extDir, file);

    if (file.endsWith('.js')) {
      for (const { re, reason } of prohibitedCodePatterns) {
        assert.equal(re.test(content), false, `${rel} violated rule: ${reason}`);
      }
    }

    if (file.endsWith('.html')) {
      // No external scripts/stylesheets/fonts and no inline event handlers
      assert.equal(/https?:\/\//i.test(content), false, `${rel} must not load external HTTP(S) resources`);
      assert.equal(/\son[a-z]+\s*=/i.test(content), false, `${rel} must not use inline event handlers`);
      const scriptTags = content.match(/<script\b[^>]*>/gi) || [];
      for (const tag of scriptTags) {
        assert.equal(/\bsrc\s*=/i.test(tag), true, `${rel} must not contain inline <script> blocks`);
      }
    }

    if (file.endsWith('.css')) {
      assert.equal(/https?:\/\//i.test(content), false, `${rel} must not reference external CDN fonts/assets`);
    }
  }
});
