const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const project = path.resolve(__dirname, '..');
const { name, productName, version, main, devDependencies } = require('../package.json');

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Build the Windows portable archive with x64 Node.js on Windows.');
}

const electron = path.join(project, 'node_modules', 'electron', 'dist');
const quietHelpExecutable = path.join(project, 'quiet_help', 'dist', 'QuietHelp.exe');
if (fs.readFileSync(path.join(electron, 'version'), 'utf8').trim() !== devDependencies.electron) {
  throw new Error('The installed Electron runtime must match package.json. Run npm ci.');
}
if (!fs.existsSync(quietHelpExecutable)) {
  throw new Error('Quiet Help is not built. Run npm run build:quiet-help.');
}
const applicationFiles = [
  'assets/anobrouser.ico', 'assets/anobrouser.png',
  'controls.js', 'dock.js', 'index.html', 'main.js', 'manual-controls.js', 'manual-options.js',
  'manual-policy.js', 'page-activity.js', 'panel.html', 'panel.js', 'preferences.js', 'preload.js',
  'settings.html', 'settings.js', 'site-session.js', 'strings.js', 'style.css', 'ui.js', 'virtual-display.js',
];
const runtimeFiles = [
  'chrome_100_percent.pak', 'chrome_200_percent.pak', 'd3dcompiler_47.dll', 'dxcompiler.dll', 'electron_wer.dll',
  'ffmpeg.dll', 'icudtl.dat', 'LICENSE', 'LICENSES.chromium.html', 'resources.pak', 'snapshot_blob.bin',
  'v8_context_snapshot.bin', 'version', 'vk_swiftshader.dll', 'vk_swiftshader_icd.json', 'vulkan-1.dll',
];
const archive = `${productName}-${version}-windows-x64-portable.zip`;
const temporaryDirectory = fs.realpathSync(os.tmpdir());
const staging = fs.mkdtempSync(path.join(temporaryDirectory, 'anobrouser-package-'));
try {
  const portable = path.join(staging, productName);
  const app = path.join(portable, 'resources', 'app');
  const quietHelp = path.join(portable, 'resources', 'quiet_help');
  fs.mkdirSync(path.join(app, 'assets'), { recursive: true });
  fs.mkdirSync(quietHelp, { recursive: true });
  fs.mkdirSync(path.join(portable, 'locales'));
  for (const file of runtimeFiles) fs.copyFileSync(path.join(electron, file), path.join(portable, file));
  for (const file of fs.readdirSync(path.join(electron, 'locales'))) {
    if (/^[a-z][a-z0-9-]*\.pak$/i.test(file)) {
      fs.copyFileSync(path.join(electron, 'locales', file), path.join(portable, 'locales', file));
    }
  }
  fs.copyFileSync(path.join(electron, 'electron.exe'), path.join(portable, `${productName}.exe`));
  for (const file of applicationFiles) fs.copyFileSync(path.join(project, file), path.join(app, file));
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name, productName, version, main }, null, 2) + '\n');
  fs.copyFileSync(quietHelpExecutable, path.join(quietHelp, 'QuietHelp.exe'));
  fs.copyFileSync(path.join(project, 'quiet_help', 'README.md'), path.join(quietHelp, 'README.md'));
  fs.copyFileSync(path.join(project, 'portable-README.txt'), path.join(portable, 'README.txt'));
  fs.copyFileSync(path.join(project, 'quiet_help_test_suite.html'), path.join(portable, 'quiet_help_test_suite.html'));

  const output = path.join(project, 'dist');
  fs.mkdirSync(output, { recursive: true });
  execFileSync('tar.exe', ['-a', '-cf', path.join(output, archive), '-C', staging, productName], { stdio: 'inherit' });
  console.log(path.join(output, archive));
} finally {
  if (path.dirname(fs.realpathSync(staging)) === temporaryDirectory) {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}
