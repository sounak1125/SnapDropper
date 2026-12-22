# <img src="extension/icon48.png" width="32" alt=""> SnapDropper

A local Chrome extension for Windows. Save public videos or clips from YouTube, X, Instagram, Amazon shopping and other supported HTTPS sites to a folder of your choice.

**[Download for Windows x64](https://github.com/sounak1125/SnapDropper/releases/latest)** · [Illustrated setup guide](release/How%20to%20Install.pdf) · [Release history](https://github.com/sounak1125/SnapDropper/releases)

Choose MP4 up to 4K where available, convert audio to MP3, preview a clip and trim it precisely. Pin the side panel to keep editing while browsing. Each video keeps its own settings during the Chrome session.

<img src="docs/controls.png" width="246" alt="SnapDropper with Trim enabled"> &nbsp; <img src="docs/update.png" width="284" alt="Example update notification with sample release notes">

## Install on Windows 10 or 11

1. Download the **Windows-x64.zip** asset from the [latest release](https://github.com/sounak1125/SnapDropper/releases/latest). GitHub also lists a signature and source archives. The Windows ZIP contains the installer.
2. Extract all files and run **Install.cmd**. The first setup needs internet access and about 1 GB of disk space. Windows may flag the installer because it has no Authenticode certificate.
3. In Chrome, open `chrome://extensions`, enable **Developer mode**, select **Load unpacked** and enter `%LOCALAPPDATA%\SnapDropper\extension`. Pin SnapDropper from Chrome’s extensions menu.

**Upgrading from 1.0.x?** Finish downloads, close Chrome, run the new installer once and reload the existing SnapDropper card. Keep the existing extension entry.

## Updates

Starting with 1.1.0 the helper checks the public GitHub Releases API when Chrome starts and every hour. The version button at the bottom of the popup also lets you check immediately. Update checks send no video URLs, folder paths or account details. GitHub receives ordinary HTTPS requests.

When an update is available, click the label below **Made by Sounak** to review the notes. Choose **Update now** and keep Chrome running. Starting in 1.1.1, a bar shows the percentage of the ZIP downloaded. Reopen the popup to check progress. At 100%, wait for signature verification and installation, then click **Reload extension**. Version 1.1.0 uses its original status message during the upgrade to 1.1.1.

The Windows installation verifies GitHub's SHA-256 digest and the developer's RSA-PSS signature before replacing the helper and extension. Downloads and folder preferences stay in place. Reloading clears session edits. For an interrupted installation or a dependency upgrade, run the latest **Install.cmd**.

Source checkouts receive notifications only. Update the checkout and rerun **Setup.cmd** to avoid overwriting local development work. See [Publishing releases](docs/PUBLISHING.md) for the maintainer workflow.

## Developer setup from source

When upgrading from an older version, run **Setup.cmd** once to update the helper, then click **Reload** for SnapDropper at `chrome://extensions`. If the current helper is already installed, start at step 2.

1. Extract the project to a permanent folder and double-click **Setup.cmd**. Wait for **Helper installed**. Setup needs Windows x64, the [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0) and [Node.js 22 or newer](https://nodejs.org/). It fetches and verifies yt-dlp, FFmpeg and FFprobe, builds the helper and registers it for the current user. No administrator access is needed.
2. In Chrome, go to `chrome://extensions` and switch on **Developer mode**.
3. Click **Load unpacked**, select the **extension** subfolder containing `manifest.json`, then click **Select Folder**. Keep that folder in place.
4. Open Chrome's puzzle-piece menu and pin **SnapDropper**.

## Keep editing while browsing

Click the **pin inside SnapDropper** to move the editor into Chrome's side panel. You can now click on the page without closing the editor. Use the pin again or the panel's × to close it. Pinning the toolbar icon in Chrome's extensions menu just makes the shortcut visible.

Both the popup and panel remember the format, quality, Trim switch and times for up to 32 recent videos. Switch tabs or open a different video for a separate selection. Return to the original video to resume editing. **Reset** clears only the current selection. Reloading the extension or restarting Chrome clears this session. A site that changes its media URL can make the same clip look like a new video.

The open panel follows YouTube, X and Instagram automatically when you grant site access. On other supported sites, click the extension's toolbar icon on that tab to grant temporary access. Check the title before downloading, especially on feeds with several players.

## Change the default download folder

Click **Change** beside the folder name or use the folder icon in the header. Pick **Choose folder**, select a writable folder in Windows and click **Use this folder**. Chrome may close the popup while the picker is open. Reopen it to continue editing. Use **Use Downloads** to restore the system default. Cancelling keeps the previous choice.

The helper saves this preference per Windows user in `%LOCALAPPDATA%\SnapDropper\download-folder.txt`. It persists through restarts and upgrades. Each MP4, MP3 or clip uses the default when its transfer starts. Changing it leaves previous files and active transfers in place. Reconnect an unavailable drive or choose a different folder before retrying.

## Download

1. Open a video you have permission to download. Start playing it and click SnapDropper in the toolbar.
2. Choose **MP4 Video** and a quality, or **MP3 Audio** for automatic best-quality conversion. Click **Download**.
3. You can close the popup or change tabs. Keep Chrome running. Return to the downloading video to see progress or cancel. You can edit another video while you wait. **Open Folder** opens the location where that file was saved.

SnapDropper plays a short two-note chime once a video, audio file, or clip is saved, even with the popup closed. Failed and cancelled transfers stay silent. Chrome's offscreen permission lets the extension play this sound locally without a visible window. The chime uses your existing device volume.

The pinned icon and popup show one overall download percentage across video and audio. Hover over the icon to see the stage. Progress uses combined byte sizes when available, with estimates or equal weighting when sizes are missing. **…** means the size is unknown or the file is processing. **✓** means saved and **!** means an error occurred. Open the popup to see details.

One transfer runs at a time. At 100% both tracks have downloaded. The helper then finishes the file. Existing names get a number, e.g. `Movie (1).mp4`. Only available, compatible resolutions appear, with the highest first. Vertical clips use the short side for their quality label. H.264 is preferred at equal frame rates. Some high-resolution files need a player with AV1 or VP9 support. MP3 uses FFmpeg's highest quality VBR setting on the best available source audio. Conversion cannot restore detail lost in the original.

## Finding the right video

- **YouTube** supports watch pages and Shorts.
- **Amazon shopping** supports public product demos and customer reviews when the page exposes their video links. Click the toolbar icon on the listing. Use the dropdown above the thumbnail to select another video. Play the same clip on the page to preview a trim. The extension reads the product and review widgets with temporary tab access and remembers the chosen media path for the tab during your Chrome session. Prime Video and protected media are excluded.
- **X and Instagram** support public posts and Reels. In a feed, SnapDropper looks for the visible playing video and its post link. Check the title and thumbnail. If the wrong video appears, open the individual post and refresh SnapDropper. Silent videos have MP3 disabled.
- **Other websites** can work through a direct media link, supported embedded player or the installed yt-dlp extractors. If SnapDropper cannot see a player, choose **Check this page** to try the page URL. Embedded players may require opening the original video page to preview or download.

One item is selected at a time. Availability depends on the site's format and access rules. Some players expose a single resolution, omit duration, or use a stream the helper cannot seek. Trim needs a known duration and a seekable stream.

## Save a clip

Turn on **Trim** under Quality. Drag the two handles or type **Start** and **End**. For example, entering `01:20` and `04:45` saves a 3-minute, 25-second clip. Times accept seconds, minutes and seconds, or hours, minutes and seconds, with up to three decimal places. The minimum clip length is one second. Use arrow keys on a handle for one-second steps or Shift and arrows for tenths.

Click **Preview** to play the selection in the current tab. You can pause, resume, and replay it. The white marker tracks playback and the player stops at End. Editing the selection, starting a download, or closing the popup restores your previous position and play/pause state on the same video.

Preview uses the page player's current quality, audio track, speed, and mute settings for both MP4 and MP3. It checks the timing before conversion and saves no file. If playback is blocked, play the video once on the page or wait for an ad to finish.

Switching between MP4 and MP3 keeps the range. Choose **Download Clip** to save a timestamped file. The icon and popup show how much of the selected duration has been processed. Click **Cancel** to stop. Turn off Trim to return to a full download.

The helper seeks into the source and may read nearby frames or segments. It does not fall back to a full download for unsupported streams. MP4 clips are re-encoded to cut between keyframes while keeping the selected resolution and frame rate. Long or 4K clips may take more time. MP3 clips use the best available audio with high-quality VBR encoding.

## Troubleshooting

- **No video** — open the individual post or video in your active tab. A playlist or profile link alone is insufficient.
- **Helper missing** — finish any downloads, close the popup, rerun **Setup.cmd**, then reload the extension in Chrome. The expected ID is `hcabdiipdgbmoghdcagmgdkbfpjmndkp`.
- **Video unavailable** — refresh the page and retry. Private, age-restricted, paid, DRM-protected and live content are outside this version. No cookies or account credentials are used. YouTube changes can require a newer yt-dlp release.
- **YouTube is blocking automated requests** — YouTube asked for a bot check. SnapDropper retries twice, then shows this message. It can affect some public videos and not others. Wait a while and retry.
- **Processing failed** — check free disk space. Separate streams and the merged file need temporary space. Normal cancellation removes temporary files. Closing Chrome completely or a system crash may interrupt a download and leave an incomplete `.snapdropper-…` folder in the selected location.

Download only where the site's terms and the rights holder allow it. Support for every video or format cannot be guaranteed.

## Local installation and removal

The extension requests side panel access and site access for YouTube, X (including Twitter) and Instagram. The popup checks the active page when opened or refreshed. An open panel also follows tab changes, navigation and visible playing videos in feeds. SnapDropper sends the selected video ID, post URL, media URL or page URL to the local Windows helper. It may fetch a thumbnail from the source site. The helper contacts the site and its media hosts without importing your browser cookies. Only Preview controls playback. There is no hosted conversion service, listening server or analytics. Chrome session storage holds recent video metadata, edit settings and the last completion. Format checks can finish after the popup closes. Up to two idle helpers stay available for two minutes, then exit. Older selections are rechecked when downloading.

Setup stores tools under `%LOCALAPPDATA%\SnapDropper` (about 234 MiB) and registers `HKCU\Software\Google\Chrome\NativeMessagingHosts\local.snapdropper.host`. Dependencies are pinned in Setup.ps1 and verified against SHA-256 digests. Sources are [yt-dlp](https://github.com/yt-dlp/yt-dlp/releases/tag/2026.12.12) and [Gyan's FFmpeg builds](https://github.com/GyanD/codexffmpeg/releases/tag/9.1).

To remove SnapDropper, finish or cancel a transfer, remove the extension from `chrome://extensions` and run **Uninstall.cmd**. Saved downloads, Node.js, and .NET remain in place.

## Tests for developers

Run `node tests/amazon.cjs` with the Playwright settings below for a synthetic Amazon listing. Set `LIVE_AMAZON=1` for format discovery on the public Cookwell product page through the installed helper. To exercise real media output, set `AMAZON_TEST_URL` to an authorized public Amazon product media playlist and run `dotnet run --project tests`. The test checks an MP4 with audio and a short MP3 trim in temporary storage.

Run the additional source checks with `node --test tests/sources.test.mjs`. Set FEED_TEST=1 for the preview test to simulate an X feed. LIVE_SITES=1 enables public X and Instagram format checks in the browser and .NET tests. The latter also checks a direct Blender MP4 and MP3 clip in a temporary folder.

From the project root after setup, run `node --test tests/video.test.mjs` and `dotnet run --project tests`. The latter uses a temporary loopback server, short 4K and portrait fixtures and a test tone. It exercises real yt-dlp and FFmpeg, then checks the files with FFprobe. Run `dotnet run --project tests -- --bot-check` for the YouTube retry checks alone. They use a stand-in for yt-dlp and need no installed tools or network.

Optional browser checks use Playwright Core with Chromium installed. Run `node tests/browser.cjs` with `PLAYWRIGHT_CORE` pointing to a local playwright-core installation and `TEST_CHROMIUM` pointing to a compatible Chrome for Testing executable if needed. A disposable profile emulates the active tab URL and uses a mock native port for progress tests. Set `LIVE_TEST=1` for a real video metadata check through the installed helper. Setting both `LIVE_TEST=1` and `LIVE_DOWNLOAD=1` also saves a 360p test copy of [Big Buck Bunny](https://peach.blender.org/about/) (© 2008 Blender Foundation, CC BY 3.0) to Downloads.

Set LIVE_CLIP=1 for the .NET tests to check four-second MP4 and MP3 clips of the Blender sample in a temporary directory. Adding LIVE_CLIP=1 to the live browser download test selects a four-second clip instead of the full video.

Run `node tests/preview.cjs` with the same Playwright settings to test playback on a local silent media fixture. Set `LIVE_TEST=1` to preview a short interval of the Blender sample in an isolated Chrome profile.

Run `node tests/panel.cjs` to test opening the Chrome side panel, switching videos and tabs, returning to the previous selection and requesting a clip after its helper was released. The test uses intercepted pages and a mock native host.
