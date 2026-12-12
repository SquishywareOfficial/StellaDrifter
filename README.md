# Stella Drifter

Slow pan-and-zoom tours of high-resolution space images.

Fullscreen adapts to your display’s resolution and aspect ratio, including widescreen, ultrawide, and portrait displays. The viewer crops the image to fill the screen while preserving its proportions.

Download [Stella Drifter for Windows x64](https://github.com/SquishywareOfficial/StellaDrifter/releases/latest/download/Stella-Drifter-Windows-x64.exe). The portable EXE runs without an installer and includes the TIFF importer. [All releases and checksums](https://github.com/SquishywareOfficial/StellaDrifter/releases)

Double-click **Stella Drifter.exe** in File Explorer. Pick an image in the library window, then choose **Open viewer**. The viewer opens fullscreen. Press **Esc** or choose **Exit viewer** to return to the library. Choose the fullscreen button or press **F11** to toggle between fullscreen and a regular window. Closing the library closes the application.

Move the mouse to bring the fullscreen controls and cursor back. The cursor hides after about 3.5 seconds of inactivity. **Space** pauses or resumes playback. Playback also pauses when the viewer is hidden or minimized.

- **Tour** plays the built-in 150-second Orion loop.
- **Roam** chooses new views and keeps the mosaic’s black border outside the frame. The speed choices are 30 seconds (Normal), 2 minutes (Slow), and 4 minutes (Very slow) per move. The frame-rate menu controls how often the image redraws.

## Import a TIFF

Choose **Import TIFF…**, select a downloaded TIFF, edit the image name if needed, and choose **Process TIFF**. The new image is selected in the library when tile processing finishes. You can cancel an in-progress import from its progress panel. The importer accepts single-image, 8-bit RGB TIFFs and BigTIFFs. [NASA’s Roman first-image gallery](https://science.nasa.gov/mission/roman-space-telescope/first-images/)

A prepared image opens in Roam unless a **tour.json** is present alongside its **manifest.json**. Copy the source folder’s **tour.json** as a template. Each pose contains a normalized horizontal center, vertical center, and crop width. The origin is the top left. The last pose connects back to the first. A library copy of Orion’s tour takes priority over the built-in tour.

## Share the viewer

**Stella Drifter.exe** runs as a portable Windows x64 app with the viewer and TIFF importer bundled. Each computer can import its own source images. To share prepared images, copy the library folder separately and use **Change…** in the library window to select the folder containing the per-image directories.

A fresh copy starts with a library under `%LOCALAPPDATA%\Stella Drifter\library`. An upgrade can load the library location and playback preferences from the previous desktop profile. **Library folder** shows the active location.

## Build from source

Use Node.js 22.12 or later on Windows x64.

```powershell
npm ci
npm test
npm run build
```

The build downloads and verifies the pinned libvips archive and writes the portable app to `dist\Stella Drifter.exe`. To run the desktop app from source, run `npm run setup:vips` once and then `npm run desktop`.

GitHub Actions builds and tests changes to `main` and pull requests. To publish a release, update the package version and lockfile, then push a matching tag such as `v1.1.1`. The workflow publishes the portable EXE, third-party source archive, and SHA-256 checksums together.

## Use the CLI

From PowerShell in the source folder, run this command for each TIFF.

    node app.mjs import "C:\path\your-image.tif" --id your-image --title "Your Image"

Use a unique lowercase ID for each image. The CLI defaults to the source folder’s `library` directory and uses libvips from `npm run setup:vips` or from your PATH. Use `--library` and `--vips` to override those paths. You can also save the paths as `library` and `vips` in a local `viewer.config.json`. For a browser session, run `node app.mjs serve`.

## Free up space

After an import finishes and the image plays, you can archive or delete the original TIFF. Keep its per-image tile folder while you want to play that image. Keep a source copy if you want to rebuild its tiles.

To remove a prepared image from the viewer, close the app and remove that image’s entire library folder. Back up any custom **tour.json** you want to reuse. If you build from source, you can remove old `dist` builds. The build can recreate `.cache` when needed.

Image credit to NASA, STScI, and Caltech/IPAC. [Roman’s Orion Nebula mosaic](https://science.nasa.gov/asset/roman/orion-nebula/)

## License

The original Stella Drifter files are licensed under [WTFPL v2](COPYING.WTFPL) with a separate [no-warranty disclaimer](LICENSE). See [third-party notices](THIRD-PARTY-NOTICES.md) for bundled components and imported images.
