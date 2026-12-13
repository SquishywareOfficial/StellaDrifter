# Third-party notices

The Stella Drifter [project license](LICENSE) covers the original project
files. Third-party components retain their own copyright and license terms.
The source repository downloads dependencies during setup and builds.

## Windows builds

Paths are relative to the unpacked application.

| Component | Notices in the build | Upstream |
| --- | --- | --- |
| Electron 45.7.0 and its bundled dependencies | `LICENSE.electron.txt` contains Electron's MIT license. `LICENSES.chromium.html` includes the terms for Chromium and other components, including FFmpeg. | [Electron source](https://github.com/electron/electron/tree/v45.7.0), [pinned dependency revisions](https://github.com/electron/electron/blob/v45.7.0/DEPS) |
| OpenSeadragon 6.1.1 | `LICENSE.OpenSeadragon.txt` contains the BSD 3-Clause license and copyright notices. | [OpenSeadragon source](https://github.com/openseadragon/openseadragon/tree/v6.1.1) |
| libvips 8.19.0 and dependencies from the Windows x64 web build | `resources/vips/LICENSE`, `resources/vips/README.md`, and `resources/vips/versions.json` are from the upstream Windows archive. libvips is licensed LGPL-2.1-or-later. The Windows build includes libraries under several terms, including LGPLv3, as listed in its build documentation. | [libvips source](https://github.com/libvips/libvips/tree/v8.19.0), [Windows build recipes and dependency licenses](https://github.com/libvips/build-win64-mxe/tree/v8.19.0), [Windows release](https://github.com/libvips/build-win64-mxe/releases/tag/v8.19.0) |

The installer and portable executable use NSIS from the electron-builder
toolchain. NSIS and its plug-ins retain their upstream terms.
[electron-builder source](https://github.com/electron-userland/electron-builder/tree/electron-builder%4026.18.0)
and [NSIS licensing](https://nsis.sourceforge.io/License).

Each official release provides `Stella-Drifter-Third-Party-Source.tar.gz` next
to the installer and portable executable. It includes matching library sources, build recipes
and patches, and a copy of the packaged notices.
[GitHub releases](https://github.com/SquishywareOfficial/StellaDrifter/releases).

To use compatible replacement libraries, extract the portable EXE with
7-Zip. FFmpeg's `ffmpeg.dll` sits beside the unpacked `Stella Drifter.exe`.
The libvips DLLs are in `resources/vips/bin`. The installer puts those files in
the same locations relative to the installed app. Open Stella Drifter after
replacing the library.

## Imported images

The Roman download picker includes small previews credited in
`StellaDrifterDownloads.json`. The previews, imported images, and tiles
made from them remain subject to their sources' terms and credits.
[NASA images and media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/).
