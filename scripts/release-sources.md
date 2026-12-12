# Stella Drifter release sources

The files in `notices/` are copied from the packaged application.
`release-sources.json` identifies the archives, checksums, and versions used
for this bundle. The upstream archives in `sources/` retain their own terms.

## libvips

`build-win64-mxe-8.19.0.tar.gz` contains the Windows build recipes and
patches for the shared x64 web variant. The companion MXE archive supplies the
cross-build recipes used by that project. The component archives contain
sources and notices for the libraries listed in the Windows bundle's
`versions.json`. The librsvg crate archives are pinned by the checksums
in its Cargo.lock. The LLVM runtime notices come from LLVM 23.1.5.

## FFmpeg

The FFmpeg archive contains the Chromium FFmpeg revision identified in
`release-sources.json` with the Electron 45.7.0 FFmpeg patches applied in
upstream order. The Electron source archive includes its DEPS file, build
configuration, and patch files. The Chromium DEPS snapshot records the
FFmpeg revision used by Chromium 156.0.8078.129.

## Portable launcher

The NSIS and StdUtils archives provide upstream source for the portable
launcher. The NSIS toolset recipe records version 3.12 and the 8,192-character
string build configuration. The electron-builder archive includes the
portable launcher script and build configuration.
