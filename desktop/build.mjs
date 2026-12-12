import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cachedVipsDirectory } from '../libvips.mjs';

const projectDir = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const { Arch, Platform, build } = require('electron-builder');
const { version: electronVersion } = require('electron/package.json');
const nsis = '1.2.1';

if (process.platform === 'win32' && !process.env.ELECTRON_BUILDER_NSIS_DIR) {
  // Use the native NSIS compiler to preserve the quoting of command-line settings.
  const { getMakeNsisPath } = require('app-builder-lib/out/toolsets/windows');
  const { path } = await getMakeNsisPath(nsis);
  process.env.ELECTRON_BUILDER_NSIS_DIR = join(dirname(path), 'windows');
}

await build({
  projectDir,
  publish: 'never',
  targets: Platform.WINDOWS.createTarget(['portable'], Arch.x64),
  config: {
    appId: 'org.stelladrifter.desktop',
    productName: 'Stella Drifter',
    electronVersion,
    electronDist: dirname(require('electron')),
    directories: { output: 'dist' },
    toolsets: { nsis },
    files: [
      'package.json', 'app.mjs', 'importer.mjs', 'libvips.mjs', 'server.mjs', 'tour.json', 'StellaDrifterDownloads.json',
      'desktop/**/*', '!desktop/build.mjs', '!desktop/setup-vips.mjs', 'public/**/*',
    ],
    extraFiles: [
      { from: '.', to: '.', filter: ['LICENSE', 'COPYING.WTFPL', 'THIRD-PARTY-NOTICES.md'] },
      { from: 'node_modules/openseadragon/LICENSE.txt', to: 'LICENSE.OpenSeadragon.txt' },
    ],
    extraResources: [{
      from: cachedVipsDirectory(projectDir), to: 'vips',
      filter: ['bin/**/*', 'etc/**/*', 'share/**/*', 'LICENSE', 'README.md', 'versions.json'],
    }],
    npmRebuild: false,
    win: { signExecutable: false },
    portable: { artifactName: 'Stella Drifter.exe', requestExecutionLevel: 'user', useZip: true },
  },
});
