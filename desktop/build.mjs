import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { cachedVipsDirectory } from '../libvips.mjs';
import { pruneWindowsBuilds } from '../scripts/prune-windows-builds.mjs';

const projectDir = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const { Arch, Platform, build } = require('electron-builder');
const { version: electronVersion } = require('electron/package.json');
const { version } = require('../package.json');
const outputDirectory = 'dist';
const portableArtifact = `Stella-Drifter-Portable-v${version}-Windows-x64.exe`;
const setupArtifact = `Stella-Drifter-Setup-v${version}-Windows-x64.exe`;
const nsis = '1.2.1';
const appIcon = join(projectDir, 'assets', 'icons', 'StellaDrifter.ico');
const saverDirectory = join(projectDir, '.cache', 'screen-saver');

await mkdir(saverDirectory, { recursive: true });
const versionSource = join(saverDirectory, 'Version.cs');
await writeFile(versionSource, `[assembly: System.Reflection.AssemblyVersion("${version}.0")]\n` +
  `[assembly: System.Reflection.AssemblyInformationalVersion("${version}")]\n`);
const compiler = join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
await promisify(execFile)(compiler, [
  '/nologo', '/target:winexe', '/platform:x64', '/optimize+',
  '/reference:System.Drawing.dll', '/reference:System.Web.Extensions.dll', '/reference:System.Windows.Forms.dll',
  '/out:' + join(saverDirectory, 'Stella Drifter.scr'), versionSource,
  join(projectDir, 'windows', 'ScreenSaver.cs'), join(projectDir, 'windows', 'ScreenSaverPreview.cs'),
]);

if (process.platform === 'win32' && !process.env.ELECTRON_BUILDER_NSIS_DIR) {
  // Use the native NSIS compiler to preserve the quoting of command-line settings.
  const { getMakeNsisPath } = require('app-builder-lib/out/toolsets/windows');
  const { path } = await getMakeNsisPath(nsis);
  process.env.ELECTRON_BUILDER_NSIS_DIR = join(dirname(path), 'windows');
}
const setupIcons = join(process.env.ELECTRON_BUILDER_NSIS_DIR, 'Contrib', 'Graphics', 'Icons');

await build({
  projectDir,
  publish: 'never',
  targets: Platform.WINDOWS.createTarget(['portable', 'nsis'], Arch.x64),
  config: {
    appId: 'org.stelladrifter.desktop',
    productName: 'Stella Drifter',
    electronVersion,
    electronDist: dirname(require('electron')),
    directories: { output: outputDirectory },
    toolsets: { nsis },
    files: [
      'package.json', 'app.mjs', 'importer.mjs', 'libvips.mjs', 'server.mjs', 'tour-files.mjs', 'tours/*.json',
      'StellaDrifterDownloads.json',
      'desktop/**/*', '!desktop/build.mjs', '!desktop/setup-vips.mjs', 'public/**/*',
    ],
    extraFiles: [
      { from: '.', to: '.', filter: ['LICENSE', 'COPYING.WTFPL', 'THIRD-PARTY-NOTICES.md'] },
      { from: 'node_modules/openseadragon/LICENSE.txt', to: 'LICENSE.OpenSeadragon.txt' },
      { from: saverDirectory, to: '.', filter: ['Stella Drifter.scr'] },
    ],
    extraResources: [
      { from: appIcon, to: 'StellaDrifter.ico' },
      {
        from: cachedVipsDirectory(projectDir), to: 'vips',
        filter: ['bin/**/*', 'etc/**/*', 'share/**/*', 'LICENSE', 'README.md', 'versions.json'],
      },
    ],
    npmRebuild: false,
    win: { icon: appIcon, signExecutable: false },
    portable: {
      artifactName: portableArtifact, requestExecutionLevel: 'user', useZip: true,
    },
    nsis: {
      artifactName: setupArtifact,
      installerIcon: join(setupIcons, 'modern-install.ico'), uninstallerIcon: join(setupIcons, 'modern-uninstall.ico'),
      oneClick: false, perMachine: false,
      deleteAppDataOnUninstall: false,
      packElevateHelper: false, differentialPackage: false,
      include: 'windows/installer.nsh',
    },
  },
});
await pruneWindowsBuilds(join(projectDir, outputDirectory), [portableArtifact, setupArtifact]);
