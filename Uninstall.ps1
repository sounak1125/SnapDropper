$ErrorActionPreference = 'Stop'
$homeDir = Join-Path $env:LOCALAPPDATA 'SnapDropper'
$registry = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\local.snapdropper.host'
if (Get-Process -Name SnapDropper -ErrorAction SilentlyContinue) { throw 'Finish the current download and close the popup first.' }
if ((Test-Path -LiteralPath $registry) -and (Get-Item -LiteralPath $registry).GetValue('') -eq "$homeDir\host.json") {
    Remove-Item -LiteralPath $registry
}
if ((Test-Path -LiteralPath "$homeDir\.snapdropper") -and [IO.File]::ReadAllText("$homeDir\.snapdropper") -eq 'local.snapdropper.host') {
    $extensionDir = Join-Path $homeDir 'extension'
    if (Test-Path -LiteralPath $extensionDir -PathType Container) {
        foreach ($name in 'chime.html','chime.js','icon16.png','icon24.png','icon32.png','icon48.png','icon128.png','manifest.json','panel.html','player.js','popup.css','popup.html','popup.js','preview.js','sources.js','trim.js','updates.js','video.js','worker.js') {
            $path = Join-Path $extensionDir $name
            if (Test-Path -LiteralPath $path -PathType Leaf) { Remove-Item -LiteralPath $path -Force }
        }
        if (!(Get-ChildItem -LiteralPath $extensionDir -Force)) { [IO.Directory]::Delete($extensionDir) }
    }
    foreach ($file in 'SnapDropper.exe','SnapDropper.previous','SnapDropper.dll','SnapDropper.pdb','SnapDropper.deps.json','SnapDropper.runtimeconfig.json','node.txt','node.exe','NODE-LICENSE.txt','DOTNET-LICENSE.txt','DOTNET-NOTICES.txt','host.json','download-folder.txt','ffmpeg.exe','ffprobe.exe','yt-dlp.exe','.ffmpeg-9.1','.snapdropper') {
        if (Test-Path -LiteralPath "$homeDir\$file" -PathType Leaf) { Remove-Item -LiteralPath "$homeDir\$file" -Force }
    }
    if (!(Get-ChildItem -LiteralPath $homeDir -Force)) { [IO.Directory]::Delete($homeDir) }
}
Write-Host 'Helper removed. Remove SnapDropper in chrome://extensions to finish. Saved media is untouched.'
