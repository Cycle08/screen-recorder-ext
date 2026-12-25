import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const srcDir = path.join(root, 'src');
const distDir = path.join(root, 'dist');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const baseName = `录屏截图大师-v${pkg.version}-mv3-clean`;
const unpackedDir = path.join(distDir, baseName);
const zipPath = path.join(distDir, `${baseName}.zip`);
const crxPath = path.join(distDir, `${baseName}.crx`);
const pemPath = path.join(distDir, 'signing-key.pem');

fs.mkdirSync(distDir, { recursive: true });
fs.rmSync(unpackedDir, { recursive: true, force: true });
fs.cpSync(srcDir, unpackedDir, { recursive: true });

// Create ZIP using Python zipfile (UTF-8 safe across platforms)
execFileSync('python', [
  '-c',
  `import zipfile, pathlib, sys; root=pathlib.Path(sys.argv[1]); z=zipfile.ZipFile(sys.argv[2],'w',zipfile.ZIP_DEFLATED); [z.write(p, p.relative_to(root).as_posix()) for p in root.rglob('*') if p.is_file()]; z.close()`,
  unpackedDir,
  zipPath,
], { stdio: 'inherit' });

// Create signed CRX3
execFileSync(process.execPath, [
  path.join(root, 'tools', 'build-crx3.mjs'),
  zipPath,
  crxPath,
  pemPath,
], { stdio: 'inherit' });

console.log(`Build complete:\n  Unpacked: ${unpackedDir}\n  ZIP:      ${zipPath}\n  CRX3:     ${crxPath}`);
