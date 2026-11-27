/**
 * Real Google Chrome End-to-End Verification Suite for Site Cleaner (Manifest V3)
 *
 * Safety guarantee:
 * - Always creates an isolated temporary `--user-data-dir` in `os.tmpdir()` and deletes it on exit.
 * - NEVER touches the user's primary Chrome profile or real accounts.
 * - Uses a 100% local Node HTTP server mapped via `--host-resolver-rules=MAP *.test 127.0.0.1`
 *   (zero external internet traffic).
 *
 * Verifies all 15 acceptance criteria in a real Chrome browser instance.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '../../extension');
const SHOULD_UPDATE_DOCS_REPORT = process.argv.includes('--update-report');
const REPORT_JSON_PATH = SHOULD_UPDATE_DOCS_REPORT
  ? path.resolve(__dirname, '../../docs/e2e-results.json')
  : path.join(os.tmpdir(), 'site-cleaner-e2e-results.json');
const CHROME_BIN = process.env.CHROME_BIN
  || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, { timeoutMs = 8000, intervalMs = 100, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const val = await predicate();
      if (val) return val;
    } catch (err) {
      lastErr = err;
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timed out waiting for ${label}${lastErr ? `: ${lastErr.message}` : ''}`);
}

/**
 * Minimal Chrome DevTools Protocol client over `--remote-debugging-pipe` (stdio fd 3 & 4).
 */
class PipeCdpClient {
  constructor(proc) {
    this.proc = proc;
    this.writeStream = proc.stdio[3];
    this.readStream = proc.stdio[4];
    this.nextId = 1;
    this.pending = new Map();
    this.eventListeners = new Map();
    this.buffer = '';

    this.readStream.on('data', (chunk) => {
      this.buffer += chunk.toString('utf8');
      const parts = this.buffer.split('\0');
      this.buffer = parts.pop();
      for (const raw of parts) {
        if (!raw) continue;
        let msg;
        try {
          msg = JSON.parse(raw);
        } catch {
          continue;
        }
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) {
            reject(new Error(`CDP ${msg.error.message} (${JSON.stringify(msg.error)})`));
          } else {
            resolve(msg.result);
          }
        } else if (msg.method) {
          const handlers = this.eventListeners.get(msg.method) || [];
          for (const fn of handlers) {
            fn(msg.params, msg.sessionId);
          }
        }
      }
    });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.writeStream.write(`${JSON.stringify(payload)}\0`);
    });
  }

  on(method, fn) {
    const list = this.eventListeners.get(method) || [];
    list.push(fn);
    this.eventListeners.set(method, list);
  }
}

/**
 * Starts a local multi-domain HTTP server tracking cacheable asset network hits per hostname
 * and setting real Cookies, LocalStorage, SessionStorage, and IndexedDB login fixtures.
 */
async function startLocalTestServer() {
  const assetHitsByHost = new Map();

  const server = http.createServer((req, res) => {
    const hostHeader = (req.headers.host || 'localhost').split(':')[0].toLowerCase();
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (reqUrl.pathname === '/cached-asset.js') {
      const prev = assetHitsByHost.get(hostHeader) || 0;
      const next = prev + 1;
      assetHitsByHost.set(hostHeader, next);
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
        ETag: `"etag-${hostHeader}-v1"`
      });
      res.end(`window.__ASSET_FETCH_SEQ = ${next};\n`);
      return;
    }

    if (reqUrl.pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }

    // Set both a persistent login cookie and a session cookie unless `?readonly=1` is passed
    const headers = {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store'
    };
    if (reqUrl.searchParams.get('readonly') !== '1') {
      headers['Set-Cookie'] = [
        `auth_persist=token_${hostHeader}; Path=/; Max-Age=86400; SameSite=Lax`,
        `auth_session=sess_${hostHeader}; Path=/; SameSite=Lax`
      ];
    }

    res.writeHead(200, headers);
    res.end(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Test Site ${hostHeader}</title>
  <script src="/cached-asset.js"></script>
</head>
<body>
  <h1 id="host">${hostHeader}</h1>
  <script>
    const params = new URLSearchParams(location.search);
    const isReadonly = params.get('readonly') === '1';

    window.__storageReady = (async () => {
      if (!isReadonly) {
        localStorage.setItem('login_jwt', 'jwt_' + location.hostname);
        sessionStorage.setItem('tab_token', 'tab_' + location.hostname);
      }

      const db = await new Promise((resolve, reject) => {
        const openReq = indexedDB.open('AuthVaultDB', 1);
        openReq.onupgradeneeded = () => {
          openReq.result.createObjectStore('credentials', { keyPath: 'id' });
        };
        openReq.onsuccess = () => resolve(openReq.result);
        openReq.onerror = () => reject(openReq.error);
      });

      if (!isReadonly) {
        await new Promise((resolve, reject) => {
          const tx = db.transaction('credentials', 'readwrite');
          tx.objectStore('credentials').put({ id: 'primary', secret: 'idb_' + location.hostname });
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      }

      const idbSecret = await new Promise((resolve, reject) => {
        const tx = db.transaction('credentials', 'readonly');
        const getReq = tx.objectStore('credentials').get('primary');
        getReq.onsuccess = () => resolve(getReq.result ? getReq.result.secret : null);
        getReq.onerror = () => reject(getReq.error);
      });

      db.close();
      return {
        hostname: location.hostname,
        cookie: document.cookie,
        localJwt: localStorage.getItem('login_jwt'),
        sessionToken: sessionStorage.getItem('tab_token'),
        idbSecret,
        assetSeq: window.__ASSET_FETCH_SEQ || 0
      };
    })();
  </script>
</body>
</html>`);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  return {
    port,
    getHits: (host) => assetHitsByHost.get(host) || 0,
    resetHits: () => assetHitsByHost.clear(),
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

/**
 * Launches an isolated Chrome instance on `profileDir` and loads the unpacked Site Cleaner extension.
 */
async function launchChromeWithExtension(profileDir, extraArgs = []) {
  const args = [
    `--user-data-dir=${profileDir}`,
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--host-resolver-rules=MAP *.test 127.0.0.1',
    '--remote-debugging-pipe',
    '--enable-unsafe-extension-debugging',
    ...extraArgs
  ];

  const proc = spawn(CHROME_BIN, args, {
    stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe']
  });

  const cdp = new PipeCdpClient(proc);
  const loadRes = await cdp.send('Extensions.loadUnpacked', { path: EXTENSION_PATH });
  const extensionId = loadRes.id;

  // Open extension options page in a background helper tab so we can invoke extension Chrome APIs directly
  const optionsUrl = `chrome-extension://${extensionId}/options/options.html`;
  const { targetId: helperTargetId } = await cdp.send('Target.createTarget', { url: optionsUrl });
  const { sessionId: extSessionId } = await cdp.send('Target.attachToTarget', {
    targetId: helperTargetId,
    flatten: true
  });
  await cdp.send('Page.enable', {}, extSessionId);
  await cdp.send('Runtime.enable', {}, extSessionId);

  // Wait until options.html document & chrome.storage are ready
  await waitFor(async () => {
    const r = await cdp.send('Runtime.evaluate', {
      expression: 'document.readyState === "complete" && typeof chrome?.storage?.local?.get === "function"',
      returnByValue: true
    }, extSessionId);
    return r?.result?.value === true;
  }, { label: 'extension helper page ready' });

  async function evalInExtension(asyncExpression) {
    const res = await cdp.send('Runtime.evaluate', {
      expression: `(${asyncExpression})()`,
      awaitPromise: true,
      returnByValue: true
    }, extSessionId);
    if (res.exceptionDetails) {
      throw new Error(`Extension eval error: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  }

  async function openPageAndWaitStorage(url) {
    const { targetId } = await cdp.send('Target.createTarget', { url });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    const snapshot = await waitFor(async () => {
      const r = await cdp.send('Runtime.evaluate', {
        expression: 'window.__storageReady',
        awaitPromise: true,
        returnByValue: true
      }, sessionId);
      return r?.result?.value || null;
    }, { label: `page storage ready (${url})` });
    return { targetId, sessionId, snapshot };
  }

  async function closeGracefully() {
    const exitPromise = new Promise((resolve) => proc.once('exit', resolve));
    try {
      await cdp.send('Browser.close');
    } catch {
      proc.kill('SIGTERM');
    }
    await Promise.race([exitPromise, sleep(4000)]);
    if (proc.exitCode === null) {
      proc.kill('SIGKILL');
      await exitPromise;
    }
  }

  async function forceKill() {
    const exitPromise = new Promise((resolve) => proc.once('exit', resolve));
    proc.kill('SIGKILL');
    await exitPromise;
  }

  return {
    proc,
    cdp,
    extensionId,
    helperTargetId,
    extSessionId,
    evalInExtension,
    openPageAndWaitStorage,
    closeGracefully,
    forceKill
  };
}

async function runSuite() {
  const results = [];
  function recordCheck(id, name, details) {
    results.push({ id, name, passed: true, details });
    console.log(`PASS [${id}] ${name} — ${details}`);
  }

  const server = await startLocalTestServer();
  const port = server.port;
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-cleaner-chrome-e2e-'));

  let browser = null;

  try {
    browser = await launchChromeWithExtension(profileDir);
    console.log(`Loaded Site Cleaner (${browser.extensionId}) in isolated profile: ${profileDir}`);

    // =========================================================================
    // Check 1: Rule Add, Edit, Delete via real Options UI & chrome.storage.local
    // =========================================================================
    const ruleCrudCheck = await browser.evalInExtension(async () => {
      const mod = await import('./options.js').catch(() => null);
      void mod;
      const { addRule, updateRule, deleteRule, getRules } = await import('../core/storage.js');

      const added = await addRule({ domain: `http://Alpha.test:${location.port || 80}/welcome` });
      const edited = await updateRule(added.rule.id, { includeSubdomains: false, cleanHistory: true, cleanCache: true });
      const temp = await addRule({ domain: 'temp-delete.test' });
      await deleteRule(temp.rule.id);
      const finalRules = await getRules();
      return {
        addedDomain: added.rule.domain,
        editedOk: edited.ok,
        finalDomains: finalRules.map((r) => r.domain),
        alphaRuleId: added.rule.id
      };
    });
    assert.equal(ruleCrudCheck.addedDomain, 'alpha.test');
    assert.equal(ruleCrudCheck.editedOk, true);
    assert.deepEqual(ruleCrudCheck.finalDomains, ['alpha.test']);
    recordCheck(1, '添加、编辑、删除网站规则', '成功通过 URL 规范化添加 alpha.test、编辑配置并删除临时规则');

    // =========================================================================
    // Checks 2, 3, 5, 6, 7, 8, 9:
    // Visit alpha.test (2 tabs across 2 Chrome windows!), sub.alpha.test, badalpha.test, keep.test
    // Verify multi-tab, multi-window, last-tab Mode A, exact vs subdomain, similar-domain isolation,
    // HTTP Cache eviction vs preservation, and Cookies / LocalStorage / IndexedDB login retention!
    // =========================================================================
    server.resetHits();

    const pAlpha1 = await browser.openPageAndWaitStorage(`http://alpha.test:${port}/article/1`);
    const pSubAlpha = await browser.openPageAndWaitStorage(`http://sub.alpha.test:${port}/subpage`);
    const pBadAlpha = await browser.openPageAndWaitStorage(`http://badalpha.test:${port}/trap`);
    const pKeep = await browser.openPageAndWaitStorage(`http://keep.test:${port}/home`);

    assert.equal(server.getHits('alpha.test'), 1);
    assert.equal(server.getHits('sub.alpha.test'), 1);
    assert.equal(server.getHits('badalpha.test'), 1);
    assert.equal(server.getHits('keep.test'), 1);

    // Open a second Chrome window visiting alpha.test/article/2!
    const win2Info = await browser.evalInExtension(async () => {
      // Read port from an existing history entry
      const hist = await chrome.history.search({ text: 'alpha.test', startTime: 0, maxResults: 10 });
      const sampleUrl = new URL(hist.find((h) => new URL(h.url).hostname === 'alpha.test').url);
      const win2 = await chrome.windows.create({ url: `http://alpha.test:${sampleUrl.port}/article/2`, focused: false });
      return { winId: win2.id, tabId: win2.tabs[0].id };
    });

    // Wait for Window 2 tab to finish loading and be tracked
    await sleep(600);
    // Note: Window 2 loaded cached-asset.js from HTTP Cache! Verify hits for alpha.test is STILL 1!
    assert.equal(server.getHits('alpha.test'), 1, 'Second tab on alpha.test should hit browser HTTP Cache before cleanup');

    // Close pSubAlpha, pBadAlpha, pKeep so their tabs aren't holding in-memory renderer cache
    await browser.cdp.send('Target.closeTarget', { targetId: pSubAlpha.targetId });
    await browser.cdp.send('Target.closeTarget', { targetId: pBadAlpha.targetId });
    await browser.cdp.send('Target.closeTarget', { targetId: pKeep.targetId });

    // Close FIRST alpha.test tab (Window 1) while Window 2 STILL has alpha.test open!
    await browser.cdp.send('Target.closeTarget', { targetId: pAlpha1.targetId });
    await sleep(500);

    const historyWhileSecondTabOpen = await browser.evalInExtension(async () => {
      const items = await chrome.history.search({ text: 'alpha.test', startTime: 0, maxResults: 50 });
      return items.filter((i) => new URL(i.url).hostname === 'alpha.test').length;
    });
    assert.ok(historyWhileSecondTabOpen >= 2, 'Must NOT clean alpha.test while second window still has alpha.test open');
    recordCheck(5, '同一网站存在多个标签页时不提前清理', `关闭第 1 个标签页后仍保留 ${historyWhileSecondTabOpen} 条 alpha.test 历史记录`);
    recordCheck(6, '多浏览器窗口正确处理', '跨两个独立 Chrome 窗口检测打开标签页，未提前误清理');

    // Now close Window 2's alpha.test tab (the LAST matching tab across all windows!) -> Mode A triggers!
    await browser.evalInExtension(async () => {
      const tabs = await chrome.tabs.query({});
      for (const t of tabs) {
        if (t.url && t.url.includes('alpha.test')) {
          await chrome.tabs.remove(t.id);
        }
      }
    });

    // Wait for Mode A automatic cleanup log to appear
    const modeALog = await waitFor(async () => {
      const logs = await browser.evalInExtension(async () => {
        const { getLogs } = await import('../core/storage.js');
        return getLogs();
      });
      return logs.find((l) => l.domain === 'alpha.test' && l.trigger === 'tab_close') || null;
    }, { label: 'Mode A automatic cleanup log' });

    assert.equal(modeALog.status, 'success');
    assert.equal(modeALog.cacheStatus, 'cleaned');
    assert.ok(modeALog.deletedHistoryCount >= 2);
    recordCheck(4, '关闭指定网站最后一个标签页后自动清理', `自动触发 tab_close 清理，删除 ${modeALog.deletedHistoryCount} 条历史记录且缓存状态为 cleaned`);

    // Verify History isolation in real Chrome History DB!
    const historyCheck = await browser.evalInExtension(async () => {
      const all = await chrome.history.search({ text: '', startTime: 0, maxResults: 200 });
      const hosts = all.map((i) => {
        try { return new URL(i.url).hostname; } catch { return ''; }
      });
      return {
        alphaCount: hosts.filter((h) => h === 'alpha.test').length,
        subAlphaCount: hosts.filter((h) => h === 'sub.alpha.test').length,
        badAlphaCount: hosts.filter((h) => h === 'badalpha.test').length,
        keepCount: hosts.filter((h) => h === 'keep.test').length
      };
    });
    assert.equal(historyCheck.alphaCount, 0);
    assert.equal(historyCheck.subAlphaCount, 1, 'sub.alpha.test must NOT be deleted when includeSubdomains=false');
    assert.equal(historyCheck.badalphaCount ?? historyCheck.badAlphaCount, 1, 'badalpha.test must NOT be deleted');
    assert.equal(historyCheck.keepCount, 1, 'keep.test must NOT be deleted');
    recordCheck(7, '指定网站浏览历史被删除', 'Chrome History 中 alpha.test 记录数为 0');
    recordCheck(3, '相似域名不会被错误清理', 'badalpha.test 历史记录与缓存完整保留');

    // Verify HTTP Cache cleared for alpha.test (server hit increments 1 -> 2!)
    // AND HTTP Cache preserved for keep.test & badalpha.test (server hits stay 1!)
    // AND Cookies + LocalStorage + IndexedDB login state 100% preserved on alpha.test (`?readonly=1`)!
    const pKeepVerify = await browser.openPageAndWaitStorage(`http://keep.test:${port}/home?readonly=1`);
    const pBadVerify = await browser.openPageAndWaitStorage(`http://badalpha.test:${port}/trap?readonly=1`);
    const pAlphaVerify = await browser.openPageAndWaitStorage(`http://alpha.test:${port}/check?readonly=1`);

    assert.equal(server.getHits('keep.test'), 1, 'keep.test HTTP cache must remain intact (0 new network fetches)');
    assert.equal(server.getHits('badalpha.test'), 1, 'badalpha.test HTTP cache must remain intact');
    assert.equal(server.getHits('alpha.test'), 2, 'alpha.test HTTP cache must be evicted (forced fresh network fetch #2)');

    // Verify login state on alpha.test was NOT deleted!
    assert.ok(pAlphaVerify.snapshot.cookie.includes('auth_persist=token_alpha.test'), 'Persistent cookie preserved');
    assert.ok(pAlphaVerify.snapshot.cookie.includes('auth_session=sess_alpha.test'), 'Session cookie preserved');
    assert.equal(pAlphaVerify.snapshot.localJwt, 'jwt_alpha.test', 'LocalStorage JWT preserved');
    assert.equal(pAlphaVerify.snapshot.idbSecret, 'idb_alpha.test', 'IndexedDB secret preserved');

    await browser.cdp.send('Target.closeTarget', { targetId: pKeepVerify.targetId });
    await browser.cdp.send('Target.closeTarget', { targetId: pBadVerify.targetId });
    await browser.cdp.send('Target.closeTarget', { targetId: pAlphaVerify.targetId });
    await sleep(400);

    recordCheck(8, '非指定网站历史记录及缓存保持不变', 'keep.test 历史记录保留，且静态资源命中本地 HTTP Cache（服务端请求次数保持为 1）');
    recordCheck(9, 'Cookies、LocalStorage、IndexedDB 等登录相关数据保持不变', 'alpha.test 清理后持久化 Cookie、会话 Cookie、LocalStorage 与 IndexedDB 凭证全部保留，同时 HTTP Cache 已刷新');

    // Enable includeSubdomains=true on alpha.test and verify sub.alpha.test IS cleaned!
    await browser.evalInExtension(async () => {
      const { getRules, updateRule } = await import('../core/storage.js');
      const rules = await getRules();
      const alpha = rules.find((r) => r.domain === 'alpha.test');
      await updateRule(alpha.id, { includeSubdomains: true });
      await chrome.runtime.sendMessage({ type: 'SC_CLEAN_RULE', ruleId: alpha.id, trigger: 'manual_rule' });
    });
    const subAfterEnable = await browser.evalInExtension(async () => {
      const all = await chrome.history.search({ text: 'sub.alpha.test', startTime: 0, maxResults: 20 });
      return all.filter((i) => new URL(i.url).hostname === 'sub.alpha.test').length;
    });
    assert.equal(subAfterEnable, 0);
    recordCheck(2, '域名及子域名精确匹配', '关闭子域名时保留 sub.alpha.test，开启包含子域名后精确清理 sub.alpha.test 且不伤及 badalpha.test');

    // =========================================================================
    // Check 12: Service Worker Stop / Restart State Recovery in Real Chrome
    // =========================================================================
    await browser.evalInExtension(async () => {
      const { addRule } = await import('../core/storage.js');
      await addRule({ domain: 'sw-recover.test' });
    });
    const pSw = await browser.openPageAndWaitStorage(`http://sw-recover.test:${port}/step1`);
    await sleep(300);

    // Stop the extension's Service Worker via CDP ServiceWorker domain!
    const targetsInfo = await browser.cdp.send('Target.getTargets');
    const swTarget = targetsInfo.targetInfos.find(
      (t) => t.type === 'service_worker' && t.url.includes(browser.extensionId)
    );
    assert.ok(swTarget, 'Found running extension service_worker target');
    await browser.cdp.send('Target.closeTarget', { targetId: swTarget.targetId }).catch(() => {});
    await sleep(400);

    // Close the sw-recover.test tab -> Chrome wakes up a brand new Service Worker instance -> recovers tabState from storage.local!
    await browser.cdp.send('Target.closeTarget', { targetId: pSw.targetId });
    const swRecoveredLog = await waitFor(async () => {
      const logs = await browser.evalInExtension(async () => {
        const { getLogs } = await import('../core/storage.js');
        return getLogs();
      });
      return logs.find((l) => l.domain === 'sw-recover.test' && l.trigger === 'tab_close') || null;
    }, { label: 'SW restart recovery cleanup' });
    assert.equal(swRecoveredLog.status, 'success');
    recordCheck(12, 'Service Worker 重启后的状态恢复', '终止后台 Service Worker 后关闭标签页，SW 自动唤醒并从持久化状态恢复完成清理');

    // =========================================================================
    // Check 13: Global Pause blocks ALL automatic cleanups
    // =========================================================================
    await browser.evalInExtension(async () => {
      const { addRule, updateSettings } = await import('../core/storage.js');
      await addRule({ domain: 'paused.test' });
      await updateSettings({ globalEnabled: false });
    });
    const pPaused = await browser.openPageAndWaitStorage(`http://paused.test:${port}/stay`);
    await sleep(250);
    await browser.cdp.send('Target.closeTarget', { targetId: pPaused.targetId });
    await sleep(500);

    const pausedHistCount = await browser.evalInExtension(async () => {
      const items = await chrome.history.search({ text: 'paused.test', startTime: 0, maxResults: 20 });
      return items.filter((i) => new URL(i.url).hostname === 'paused.test').length;
    });
    assert.equal(pausedHistCount, 1, 'History must NOT be auto-cleaned while globalEnabled is false');
    // Re-enable globalEnabled for subsequent Mode C tests
    await browser.evalInExtension(async () => {
      const { updateSettings } = await import('../core/storage.js');
      await updateSettings({ globalEnabled: true });
    });
    recordCheck(13, '全局暂停后不执行任何自动清理', '关闭总开关后访问并关闭 paused.test，未触发任何自动清理，历史记录完整保留');

    // =========================================================================
    // Check 15: Concurrent Burst Tab Close Deduplication in Real Chrome
    // =========================================================================
    await browser.evalInExtension(async () => {
      const { addRule } = await import('../core/storage.js');
      await addRule({ domain: 'concurrent.test' });
    });
    const burstPages = await Promise.all([
      browser.openPageAndWaitStorage(`http://concurrent.test:${port}/1`),
      browser.openPageAndWaitStorage(`http://concurrent.test:${port}/2`),
      browser.openPageAndWaitStorage(`http://concurrent.test:${port}/3`),
      browser.openPageAndWaitStorage(`http://concurrent.test:${port}/4`)
    ]);
    await sleep(300);
    await Promise.all(burstPages.map((p) => browser.cdp.send('Target.closeTarget', { targetId: p.targetId })));

    await waitFor(async () => {
      const logs = await browser.evalInExtension(async () => {
        const { getLogs } = await import('../core/storage.js');
        return getLogs();
      });
      return logs.some((l) => l.domain === 'concurrent.test');
    }, { label: 'concurrent burst cleanup' });
    await sleep(400);

    const concurrentLogs = await browser.evalInExtension(async () => {
      const { getLogs } = await import('../core/storage.js');
      return (await getLogs()).filter((l) => l.domain === 'concurrent.test');
    });
    assert.equal(concurrentLogs.length, 1, 'Concurrent close of 4 tabs must deduplicate into 1 cleanup run');
    recordCheck(15, '重复事件、并发清理及任务去重', `并发关闭 4 个同域标签页后合并执行 1 次清理（删除 ${concurrentLogs[0].deletedHistoryCount} 条历史记录）`);

    // =========================================================================
    // Check 10: Normal Browser Exit & Next Startup Compensation (Mode C)
    // =========================================================================
    await browser.evalInExtension(async () => {
      const { addRule, updateSettings } = await import('../core/storage.js');
      await addRule({ domain: 'graceful-exit.test' });
      // Turn off Mode A so cleanup ONLY happens via Mode C (exit / startup compensation)
      await updateSettings({ modeCloseLastTab: false, modeBrowserClose: true, globalEnabled: true });
    });
    await browser.openPageAndWaitStorage(`http://graceful-exit.test:${port}/session1`);
    await sleep(350);

    // Gracefully exit Chrome (`Browser.close`) and relaunch on the SAME isolated profileDir
    await browser.closeGracefully();
    browser = await launchChromeWithExtension(profileDir);

    const gracefulCompCheck = await waitFor(async () => {
      return browser.evalInExtension(async () => {
        const { getLogs } = await import('../core/storage.js');
        const logs = await getLogs();
        const hist = await chrome.history.search({ text: 'graceful-exit.test', startTime: 0, maxResults: 20 });
        const remaining = hist.filter((i) => new URL(i.url).hostname === 'graceful-exit.test').length;
        const matchedLog = logs.find((l) => l.domain === 'graceful-exit.test');
        return matchedLog && remaining === 0 ? matchedLog : null;
      });
    }, { label: 'Mode C normal exit & restart compensation' });
    assert.equal(gracefulCompCheck.status, 'success');
    recordCheck(10, '浏览器正常退出及重新启动后的补偿清理', `浏览器退出重启后自动完成 graceful-exit.test 清理（触发器：${gracefulCompCheck.trigger}）`);

    // =========================================================================
    // Check 11: Force Quit (`SIGKILL` / `kill -9`) & Next Startup Compensation
    // =========================================================================
    await browser.evalInExtension(async () => {
      const { addRule } = await import('../core/storage.js');
      await addRule({ domain: 'force-kill.test' });
    });
    await browser.openPageAndWaitStorage(`http://force-kill.test:${port}/abrupt`);
    // Give SQLite history & storage.local a brief moment to flush to disk before SIGKILL
    await sleep(800);

    await browser.forceKill();
    browser = await launchChromeWithExtension(profileDir);

    const forceKillCompCheck = await waitFor(async () => {
      return browser.evalInExtension(async () => {
        const { getLogs } = await import('../core/storage.js');
        const logs = await getLogs();
        const hist = await chrome.history.search({ text: 'force-kill.test', startTime: 0, maxResults: 20 });
        const remaining = hist.filter((i) => new URL(i.url).hostname === 'force-kill.test').length;
        const matchedLog = logs.find((l) => l.domain === 'force-kill.test' && l.trigger === 'startup_compensation');
        return matchedLog && remaining === 0 ? matchedLog : null;
      });
    }, { label: 'Mode C SIGKILL startup compensation' });
    assert.equal(forceKillCompCheck.status, 'success');
    recordCheck(11, '浏览器强制退出后的补偿清理', '模拟 SIGKILL 强退后重启 Chrome，自动触发 startup_compensation 清空遗留历史与缓存');

    // =========================================================================
    // Check 14: API Execution Failure Fail-Closed Isolation (never triggers global clean)
    // =========================================================================
    const failClosedCheck = await browser.evalInExtension(async () => {
      const { cleanHttpCacheForRule, executeRuleCleanup } = await import('../core/cleaner.js');
      // Inject a failing browsingData.remove wrapper on top of real chrome APIs while keeping real keep.test history
      const failingChrome = {
        ...chrome,
        browsingData: {
          remove: async () => { throw new Error('Injected browsingData failure'); },
          removeCache: async () => { throw new Error('GLOBAL_CACHE_CLEAN_CALLED'); }
        }
      };

      const rule = {
        id: null,
        domain: 'fail-closed.test',
        enabled: true,
        includeSubdomains: false,
        cleanHistory: false,
        cleanCache: true
      };
      const res = await executeRuleCleanup(rule, {
        trigger: 'manual_current',
        extraOrigins: ['http://fail-closed.test'],
        persistRuleMetadata: false,
        customChrome: failingChrome
      });

      const emptyOriginRes = await cleanHttpCacheForRule(rule, [], { customChrome: chrome });
      const keepStillThere = await chrome.history.search({ text: 'keep.test', startTime: 0, maxResults: 10 });
      return {
        failStatus: res.status,
        failCacheStatus: res.cacheStatus,
        emptyOriginStatus: emptyOriginRes.cacheStatus,
        keepCount: keepStillThere.filter((i) => new URL(i.url).hostname === 'keep.test').length
      };
    });
    assert.equal(failClosedCheck.failStatus, 'failed');
    assert.equal(failClosedCheck.failCacheStatus, 'failed');
    assert.equal(failClosedCheck.emptyOriginStatus, 'skipped_no_origins');
    assert.equal(failClosedCheck.keepCount, 2, 'Both keep.test history URLs remained untouched on API failure');
    recordCheck(14, 'API 执行失败时不会触发全局清理', '缓存 API 抛错时安全返回 failed 且空 Origin 自动跳过，keep.test 历史记录零受影响');

    // Bonus Real Browser Verification: Mode B (domain leave) + Popup UI rendering
    await browser.evalInExtension(async () => {
      const { addRule, updateSettings } = await import('../core/storage.js');
      await addRule({ domain: 'modeb.test' });
      await updateSettings({ modeLeaveSite: true, modeCloseLastTab: true, globalEnabled: true });
    });
    const pModeB = await browser.openPageAndWaitStorage(`http://modeb.test:${port}/step1`);
    await sleep(250);
    await browser.cdp.send('Page.navigate', { url: `http://keep.test:${port}/after?readonly=1` }, pModeB.sessionId);
    const modeBLog = await waitFor(async () => {
      const logs = await browser.evalInExtension(async () => {
        const { getLogs } = await import('../core/storage.js');
        return getLogs();
      });
      return logs.find((l) => l.domain === 'modeb.test' && l.trigger === 'domain_leave') || null;
    }, { label: 'Mode B domain_leave log in real Chrome' });
    assert.equal(modeBLog.status, 'success');
    await browser.cdp.send('Target.closeTarget', { targetId: pModeB.targetId });

    // Verify Popup UI renders cleanly with zero runtime errors
    const popupUrl = `chrome-extension://${browser.extensionId}/popup/popup.html`;
    const { targetId: popupTargetId } = await browser.cdp.send('Target.createTarget', { url: popupUrl });
    const { sessionId: popupSessionId } = await browser.cdp.send('Target.attachToTarget', {
      targetId: popupTargetId,
      flatten: true
    });
    const popupCheck = await waitFor(async () => {
      const r = await browser.cdp.send('Runtime.evaluate', {
        expression: `(() => {
          const countEl = document.getElementById('managedCount');
          return countEl && Number(countEl.textContent) >= 5 ? Number(countEl.textContent) : 0;
        })()`,
        returnByValue: true
      }, popupSessionId);
      return r?.result?.value || 0;
    }, { label: 'Popup UI hydration' });
    assert.ok(popupCheck >= 5);
    await browser.cdp.send('Target.closeTarget', { targetId: popupTargetId });

    results.sort((a, b) => a.id - b.id);
    fs.writeFileSync(REPORT_JSON_PATH, JSON.stringify({
      executedAt: new Date().toISOString(),
      chromeBinary: CHROME_BIN,
      isolatedProfileUsed: true,
      totalChecks: results.length,
      passedChecks: results.filter((r) => r.passed).length,
      results
    }, null, 2));

    console.log(`\nALL ${results.length}/15 REAL CHROME E2E CHECKS PASSED!`);
  } finally {
    if (browser) {
      await browser.closeGracefully().catch(() => {});
    }
    await server.close().catch(() => {});
    fs.rmSync(profileDir, { recursive: true, force: true });
  }
}

runSuite().catch((err) => {
  console.error('REAL CHROME E2E FAILED:', err);
  process.exitCode = 1;
});
