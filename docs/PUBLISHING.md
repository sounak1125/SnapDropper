# Publishing SnapDropper updates

This repository publishes Windows x64 releases for the unpacked Chrome extension. Pushing code alone does not send updates to users. Publish one stable release when you are ready.

1. On the release owner's Windows account, use PowerShell 7.2 or newer with the .NET 10 SDK, Git, GitHub CLI and the local SnapDropper tools installed. Authenticate GitHub CLI as a maintainer.
2. Increase the three-part version in `extension/manifest.json`. Keep the same extension key. Refresh `release/NOTES.md`, `release/START HERE.txt` and the guide. Write short plain-text notes for the popup.
3. Run `node --test tests/*.test.mjs`, `dotnet run --project tests` and the browser tests described in the README. Commit the intended files and push to main.
4. Run `pwsh -File .\Publish-Release.ps1`. The script requires a clean checkout matching GitHub main. It builds the ZIP, signs it with the current Windows user's release key, tests installation and rollback in a temporary directory, uploads a draft, verifies both asset digests and publishes the latest release. To build and sign locally without uploading, add `-BuildOnly`.
5. Verify the [public release](https://github.com/sounak1125/SnapDropper/releases/latest) and use **Check for updates** on an older 1.1.x installation. Users receive the new version after their next successful check and choose when to install.

## Signing key

The RSA private key is held by Windows CNG under the name `SnapDropper-Release-sounak1125-v1` in the publishing Windows account. Only `helper/release-public.pem` belongs in Git. Keep a protected, encrypted backup of the signing key before moving or resetting that Windows account. Losing it prevents installed copies from trusting new releases. A key rotation requires an update signed with the old key or a manual reinstall.

## Compatibility

Updates accept stable tags in the form `v1.2.3`, the matching `SnapDropper-1.2.3-Windows-x64.zip` and its detached `.zip.sig` signature. The updater replaces the helper, its notices and top-level extension files. Preserve this layout. Changes to setup, registry entries or bundled dependency versions require the full installer. Tell users in the release notes when this applies. Never reuse a published version. Publish a higher version for fixes.

To rebuild an unsigned package locally without the release key, run `pwsh -File .\Build-Release.ps1`. The in-app updater rejects unsigned packages.
