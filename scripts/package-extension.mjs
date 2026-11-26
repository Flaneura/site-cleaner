import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const extDir = path.join(projectRoot, 'extension');

const manifest = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'));
const version = manifest.version;
const zipFileName = `SiteCleaner-v${version}.zip`;
const outZipPath = path.join(projectRoot, zipFileName);

// Validate all manifest referenced files exist before packaging
const requiredExtFiles = [
  'manifest.json',
  manifest.background.service_worker,
  manifest.action.default_popup,
  manifest.options_ui.page,
  ...Object.values(manifest.icons)
];

for (const rel of requiredExtFiles) {
  const full = path.join(extDir, rel);
  if (!fs.existsSync(full)) {
    throw new Error(`Missing required extension file referenced in manifest.json: ${rel}`);
  }
}

const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitecleaner-pack-'));

try {
  // Copy extension files to root of staging directory so unzipping produces an immediately loadable extension folder
  fs.cpSync(extDir, stageDir, {
    recursive: true,
    filter: (src) => !path.basename(src).startsWith('.')
  });

  // Include core user-facing docs alongside manifest.json
  for (const docFile of ['README.md', 'PRIVACY.md', 'CHANGELOG.md']) {
    const srcDoc = path.join(projectRoot, docFile);
    if (fs.existsSync(srcDoc)) {
      fs.copyFileSync(srcDoc, path.join(stageDir, docFile));
    }
  }

  if (fs.existsSync(outZipPath)) {
    fs.unlinkSync(outZipPath);
  }

  execFileSync('zip', ['-r', '-q', '-X', outZipPath, '.'], { cwd: stageDir });

  const stat = fs.statSync(outZipPath);
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(outZipPath)).digest('hex');
  console.log(`Packaged ${zipFileName} (${stat.size} bytes, SHA-256: ${sha256})`);
} finally {
  fs.rmSync(stageDir, { recursive: true, force: true });
}
