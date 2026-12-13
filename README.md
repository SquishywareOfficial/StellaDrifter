# Stella Drifter

Slow pan-and-zoom tours of high-resolution space images.

Fullscreen adapts to your display’s resolution and aspect ratio, including widescreen, ultrawide, and portrait displays. The viewer crops the image to fill the screen while preserving its proportions.

## Download for Windows x64

Both builds include the TIFF importer. [Latest release](https://github.com/SquishywareOfficial/StellaDrifter/releases/latest) · [All releases and checksums](https://github.com/SquishywareOfficial/StellaDrifter/releases)

- **Portable** runs directly from the downloaded EXE.
- **Setup** installs Stella Drifter in the Start menu and adds Windows screen saver support. The final setup page offers **Create a desktop shortcut**, unchecked by default.

## Play an image

Open Stella Drifter and download or import an image if the library is empty. Pick an image in **Stella Drifter Options**, then choose **Launch Stella Drifter**. The viewer opens fullscreen. Press **Esc** or choose **Exit viewer** to return to the library. Choose the fullscreen button or press **F11** to toggle between fullscreen and a regular window. Closing the library closes the application.

Choose **About** in Options to see the app version and links to Squishyware’s website and the Stella Drifter GitHub repository. **Check for Updates** checks GitHub for a newer release. If one is available, **Open Release** opens the release page in your browser.

Move the mouse to bring the fullscreen controls and cursor back. The cursor hides after about 3.5 seconds of inactivity. **Space** pauses or resumes playback. Playback also pauses when the viewer is hidden or minimized.

- **Tour** plays the built-in 150-second Orion loop.
- **Roam** starts in a random covered area each time you open an image in Roam or first switch that image to Roam. It picks nearby pan and zoom targets at random and checks the route for blank areas. The speed choices are 30 seconds (Normal), 2 minutes (Slow), and 4 minutes (Very slow) per move. The frame-rate menu controls how often the image redraws.

## Add images

Choose **Download Image** to browse six Roman telescope images. The highest-resolution original NASA offers is preselected, with the resolution and download size shown before you start. The Milky Way Core defaults to NASA’s 50% print TIFF, its largest published download. **Download and Import** prepares the image for playback at the selected resolution and removes the temporary source once processing finishes. Allow space for both the download and its processed tiles while the job runs. [NASA’s Roman first-image gallery](https://science.nasa.gov/mission/roman-space-telescope/first-images/) · [Milky Way Core downloads](https://science.nasa.gov/asset/roman/galactic-center/)

The picker checks the [public download catalog](https://raw.githubusercontent.com/SquishywareOfficial/StellaDrifter/main/StellaDrifterDownloads.json) when it opens and uses the bundled catalog if the update is unavailable.

Choose **Import Tiff** to use your own single-image, 8-bit RGB TIFF or BigTIFF. Edit the image name if needed and choose **Process TIFF**. The finished image is selected automatically, and you’ll see a message when you can remove the original TIFF to free up space. You can cancel a download or import from its progress panel.

A prepared image opens in Roam unless a **tour.json** is present alongside its **manifest.json**. Copy the source folder’s **tour.json** as a template. Each pose contains a normalized horizontal center, vertical center, and crop width. The origin is the top left. The last pose connects back to the first. A library copy of Orion’s tour takes priority over the built-in tour.

## Reuse a prepared library

The portable and installed builds share your library and playback preferences on the same Windows account. To share prepared images with another computer, copy the library folder separately and use **Change…** in the library window to select the folder containing the per-image directories.

A fresh copy starts with a library under `%LOCALAPPDATA%\Stella Drifter\library`. An upgrade can load the library location and playback preferences from the previous desktop profile. **Library folder** shows the active location.

## Windows screen saver

The screen saver uses images you've already processed in the installed app.

1. Download or import an image if your library is empty. Choose **Screen Saver** in **Stella Drifter Options** to open Windows Screen Saver Settings with **Stella Drifter** selected.
2. In the Windows panel, choose **Settings** to open the image and motion picker. Pick a processed image and a motion mode, then choose **Save**. The default is Very slow Roam at 25 fps.
3. Choose **Preview** to test fullscreen playback. Move the mouse or press a key to dismiss it. Set the idle wait and **On resume, display logon screen** in the Windows dialog, then choose **Apply**. [Windows Screen Saver Settings](https://support.microsoft.com/en-us/windows/experience/configure-a-screen-saver-in-windows)

## Build from source

Use Node.js 22.12 or later on Windows x64.

```powershell
npm ci
npm test
npm run build
```

The build downloads and verifies the pinned libvips archive and writes `dist\Stella-Drifter-Portable-v<version>-Windows-x64.exe` and `dist\Stella-Drifter-Setup-v<version>-Windows-x64.exe`. It compiles the screen saver companion with the Windows .NET Framework compiler. To run the desktop app from source, run `npm run setup:vips` once and then `npm run desktop`.

GitHub Actions builds and tests changes to `main` and pull requests. To publish a release, update the package version and lockfile, then push a matching version tag. The workflow publishes the portable EXE, installer, third-party source archive, and SHA-256 checksums together.

## Use the CLI

From PowerShell in the source folder, run this command for each TIFF.

    node app.mjs import "C:\path\your-image.tif" --id your-image --title "Your Image"

Use a unique lowercase ID for each image. The CLI defaults to the source folder’s `library` directory and uses libvips from `npm run setup:vips` or from your PATH. Use `--library` and `--vips` to override those paths. You can also save the paths as `library` and `vips` in a local `viewer.config.json`. For a browser session, run `node app.mjs serve`.

## Free up space

The Options window shows file sizes for **App data used** and **Processed images**. The processed total follows the selected library. When that library is inside app data, its files contribute to both figures.

Choose **Manage Library** to see the size of each processed image. Use **Delete** for one image or **Delete All** for all processed images in the selected library. Review the confirmation dialog before permanently removing images and any custom tours stored with them. **Retry cleanup** appears if temporary files still need to be removed.

Image credit to NASA, STScI, and Caltech/IPAC. [Roman’s Orion Nebula mosaic](https://science.nasa.gov/asset/roman/orion-nebula/)

## License

The original Stella Drifter files are licensed under [WTFPL v2](COPYING.WTFPL) with a separate [no-warranty disclaimer](LICENSE). See [third-party notices](THIRD-PARTY-NOTICES.md) for bundled components and imported images.
