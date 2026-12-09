# Site Cleaner

[简体中文](./README.md) · **English**

Site Cleaner is a lightweight, local-only Chrome extension (Manifest V3) that clears browsing history and HTTP cache for websites you choose. It does not remove cookies, saved passwords, or site storage, so it does not intentionally sign you out.

Current version: **v0.1.2**

## What it does

- **Per-site rules.** Add a domain, paste a URL, or add the active site from the toolbar popup. Each rule can be enabled independently and can clear history, HTTP cache, or both.
- **Exact matching by default.** Including subdomains is optional. A rule for `example.com` can cover `sub.example.com` but not `badexample.com`. Subdomain cleanup cannot be enabled for public suffixes, including shared hosting suffixes.
- **Three automatic modes.** Clean after the last matching tab closes across all windows (on by default), after navigating away while no matching tab remains (off by default), or when the last Chrome window closes, with startup recovery for interrupted work (on by default). Global pause stops automatic cleanup.
- **Manual cleanup.** Clean the current site, one saved rule, or all enabled rules. For a site without an enabled rule, the popup asks what to clear. There is no browser-wide cleanup option.
- **Local settings and logs.** Import or export rules and preferences as JSON. Choose Chinese or English, use light or dark mode, and optionally keep up to 100 cleanup log entries. Logs do not contain full URLs, query strings, or page titles.

## Install from source

1. Clone or download this repository.
2. Open `chrome://extensions/` and turn on **Developer mode**.
3. Click **Load unpacked** and select the repository's `extension/` directory. If you built the ZIP instead, extract it and select the folder containing `manifest.json`.
4. Open Site Cleaner from the toolbar. Select **Add current site** to create your first rule, or open **Settings** to adjust the cleanup modes.

For a locally loaded copy, update the source directory and click **Reload** on the extension card. A push to GitHub does not update the extension in Chrome.

## Privacy and limits

- The extension makes no external requests, has no telemetry or backend, and requests no broad host permissions. Rules, visited origins needed for cleanup, and optional logs are stored locally. See the [privacy policy (Chinese)](./PRIVACY.md).
- Cache cleanup targets known HTTP(S) origins only. If none are known, it skips that step instead of clearing the entire browser cache. It does not clear Service Worker CacheStorage or other site storage. Third-party resource behavior can also depend on Chrome's cache partitioning.
- Chrome does not guarantee that an extension can finish work during shutdown. The extension can resume eligible work at startup; changing a rule's scope invalidates its old recovery tasks.
- If you sync Chrome history, Chrome can sync history deletions to other devices. Website-side session expiry or a site's own authentication checks can still require you to sign in again.
- Internal browser pages and non-HTTP(S) URLs, such as `chrome://` and `file://`, are not supported.

## Development

The extension has no third-party runtime dependencies. The source is in `extension/`, the test suite in `tests/`, and packaging tools in `scripts/`.

```sh
npm test          # Unit tests and static security checks
npm run test:e2e  # Real Chrome tests using a separate, temporary profile
npm run pack      # Build dist/SiteCleaner-v0.1.2.zip
```

- [Security audit](./docs/SECURITY_AUDIT.md)
- [Test report](./docs/TEST_REPORT.md)
- [Known limitations](./docs/KNOWN_LIMITATIONS.md)
- [Changelog](./CHANGELOG.md) and [roadmap](./ROADMAP.md)

## License

Project code is licensed under the [MIT License](./LICENSE). The bundled [Public Suffix List data](./extension/core/public-suffix-data.js), including the ICANN and PRIVATE sections, is licensed under [MPL-2.0](https://mozilla.org/MPL/2.0/) and is not downloaded at runtime.
