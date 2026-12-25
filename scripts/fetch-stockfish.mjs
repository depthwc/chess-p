// Downloads the official Stockfish 19 Windows build, checks its SHA-256 against the
// digest GitHub publishes for the release asset, and puts the engine where Tauri's
// bundler expects a sidecar: src-tauri/binaries/stockfish-<target-triple>.exe.
// Runs automatically before `tauri dev` / `tauri build` (see package.json) and
// does nothing when the engine is already in place.
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RELEASE = 'sf_19';
const ASSET = 'stockfish-windows-x86-64-universal.zip';
const SHA256 = '3c8bf1f9ea66a09350a40df4f632288285ac206d99f33ab5842c408fc30b48a7';
const EXE_IN_ZIP = 'stockfish/stockfish-windows-x86-64-universal.exe';
const LICENSE_IN_ZIP = 'stockfish/Copying.txt';
const TARGET = 'x86_64-pc-windows-msvc';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'src-tauri', 'binaries');
const outExe = join(outDir, `stockfish-${TARGET}.exe`);
const outLicense = join(outDir, 'STOCKFISH-COPYING.txt');

if (existsSync(outExe) && existsSync(outLicense) && !process.argv.includes('--force')) {
  console.log(`[fetch-stockfish] Engine already present: ${outExe}`);
  process.exit(0);
}

const url = `https://github.com/official-stockfish/Stockfish/releases/download/${RELEASE}/${ASSET}`;
console.log(`[fetch-stockfish] Downloading ${url}`);
const res = await fetch(url);
if (!res.ok) {
  console.error(`[fetch-stockfish] Download failed: HTTP ${res.status}`);
  process.exit(1);
}
const zip = Buffer.from(await res.arrayBuffer());
const digest = createHash('sha256').update(zip).digest('hex');
if (digest !== SHA256) {
  console.error(`[fetch-stockfish] SHA-256 mismatch.\n  expected ${SHA256}\n  got      ${digest}`);
  process.exit(1);
}

// Extract into a fresh, empty directory; nothing from the archive is executed here.
const work = join(tmpdir(), `chess-p-stockfish-${randomUUID()}`);
mkdirSync(work, { recursive: true });
try {
  const zipPath = join(work, ASSET);
  writeFileSync(zipPath, zip);
  // Windows 10+ ships bsdtar, which reads zip archives.
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  execFileSync(tar, ['-xf', zipPath, '-C', work, EXE_IN_ZIP, LICENSE_IN_ZIP], { stdio: 'inherit' });
  mkdirSync(outDir, { recursive: true });
  copyFileSync(join(work, EXE_IN_ZIP), outExe);
  copyFileSync(join(work, LICENSE_IN_ZIP), outLicense);
  console.log(`[fetch-stockfish] Stockfish 19 ready (${(readFileSync(outExe).length / 1e6).toFixed(1)} MB): ${outExe}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
