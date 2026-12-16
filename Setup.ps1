param([switch]$Prebuilt)
$ErrorActionPreference = 'Stop'
$homeDir = Join-Path $env:LOCALAPPDATA 'SnapDropper'
$manifestPath = Join-Path $homeDir 'host.json'
$registry = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\local.snapdropper.host'
$marker = Join-Path $homeDir '.snapdropper'
if ((Test-Path -LiteralPath $homeDir) -and (!(Test-Path -LiteralPath $marker) -or [IO.File]::ReadAllText($marker) -ne 'local.snapdropper.host')) {
    throw "Existing unrelated directory at $homeDir. Setup stopped."
}
if ($Prebuilt) {
    if (![Environment]::Is64BitOperatingSystem -or $env:PROCESSOR_ARCHITECTURE -eq 'ARM64') {
        throw 'This package requires x64 Windows.'
    }
    $binary = Join-Path $PSScriptRoot 'SnapDropper.exe'
    if (!(Test-Path -LiteralPath $binary) -or (Get-FileHash -LiteralPath $binary).Hash -ne (Get-Content -LiteralPath "$binary.sha256" -Raw).Trim()) {
        throw 'Helper missing or damaged. Extract the entire ZIP and run Install.cmd again.'
    }
    $node = Join-Path $homeDir 'node.exe'
} else {
    if (!(Get-Command dotnet.exe -ErrorAction SilentlyContinue) -or !(dotnet --list-sdks | Select-String '^10\.')) {
        throw 'Install the .NET 10 SDK from https://dotnet.microsoft.com/download/dotnet/10.0 and run setup again.'
    }
    $node = (Get-Command node.exe -ErrorAction Stop).Source
    if ([int](& $node -p 'parseInt(process.versions.node)') -lt 22) { throw 'Install Node.js 22 or newer and run setup again.' }
}
if (Get-Process -Name SnapDropper -ErrorAction SilentlyContinue) { throw 'Finish any download and close the SnapDropper popup first.' }
[void][IO.Directory]::CreateDirectory($homeDir)
[IO.File]::WriteAllText($marker, 'local.snapdropper.host')
$utf8 = New-Object System.Text.UTF8Encoding($false)
$stage = Join-Path $homeDir ([guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($stage)

function Get-VerifiedFile($url, $dest, $hash) {
    Write-Host "Fetching $url"
    curl.exe --proto '=https' --proto-redir '=https' --fail --silent --show-error --location --retry 2 --max-time 600 --output $dest $url
    if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $dest -Algorithm SHA256).Hash -ne $hash) {
        throw "Download failed or checksum mismatch for $url."
    }
}
try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    if ($Prebuilt) {
        $nodeHash = '48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e'
        if (!(Test-Path -LiteralPath $node) -or (Get-FileHash -LiteralPath $node).Hash -ne $nodeHash) {
            Get-VerifiedFile 'https://nodejs.org/dist/v24.24.0/node-v24.24.0-win-x64.zip' "$stage\node.zip" '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'
            $zip = [IO.Compression.ZipFile]::OpenRead("$stage\node.zip")
            try {
                foreach ($pair in @{ 'node.exe'='node.exe'; 'LICENSE'='NODE-LICENSE.txt' }.GetEnumerator()) {
                    $entry = $zip.GetEntry("node-v24.24.0-win-x64/$($pair.Key)")
                    [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, "$stage\$($pair.Value)", $false)
                }
            } finally { $zip.Dispose() }
            if ((Get-FileHash -LiteralPath "$stage\node.exe").Hash -ne $nodeHash) { throw 'Node.js verification failed.' }
            Copy-Item -LiteralPath "$stage\node.exe","$stage\NODE-LICENSE.txt" -Destination $homeDir -Force
        }
    }
    $ytHash = '4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6'
    $yt = Join-Path $homeDir 'yt-dlp.exe'
    if (!(Test-Path -LiteralPath $yt) -or (Get-FileHash -LiteralPath $yt).Hash -ne $ytHash) {
        Get-VerifiedFile 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp.exe' "$stage\yt-dlp.exe" $ytHash
        Move-Item -LiteralPath "$stage\yt-dlp.exe" -Destination $yt -Force
    }
    $ffHash = 'ED8F66CB877087A96F5BBB40A2944F0E764F2AD8870D5CB647360D912E62BC07'
    $probeHash = 'DF0199F606FAA88E9AD192732A7C3987ACFB647663534C297772E17730611A08'
    if (!(Test-Path -LiteralPath "$homeDir\ffmpeg.exe") -or !(Test-Path -LiteralPath "$homeDir\ffprobe.exe") -or
        (Get-FileHash -LiteralPath "$homeDir\ffmpeg.exe").Hash -ne $ffHash -or
        (Get-FileHash -LiteralPath "$homeDir\ffprobe.exe").Hash -ne $probeHash) {
        Get-VerifiedFile 'https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip' "$stage\ffmpeg.zip" 'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd'
        $zip = [IO.Compression.ZipFile]::OpenRead("$stage\ffmpeg.zip")
        try {
            foreach ($name in 'ffmpeg.exe','ffprobe.exe') {
                $entry = $zip.Entries | Where-Object { $_.Name -eq $name } | Select-Object -First 1
                [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, "$homeDir\$name", $true)
            }
        } finally { $zip.Dispose() }
    }
    $extensionDir = Join-Path $PSScriptRoot 'extension'
    if ($Prebuilt) {
        $extensionDir = Join-Path $homeDir 'extension'
        [void][IO.Directory]::CreateDirectory($extensionDir)
        Get-ChildItem -LiteralPath "$PSScriptRoot\extension" -File | Copy-Item -Destination $extensionDir -Force
        Copy-Item -LiteralPath $binary,"$PSScriptRoot\DOTNET-LICENSE.txt","$PSScriptRoot\DOTNET-NOTICES.txt" -Destination $homeDir -Force
    } else {
        dotnet publish "$PSScriptRoot\helper\SnapDropper.csproj" -c Release --self-contained false -o "$stage\app" --nologo
        if ($LASTEXITCODE -ne 0) { throw 'Could not build SnapDropper.' }
        Copy-Item -Path "$stage\app\*" -Destination $homeDir -Force
    }
    [IO.File]::WriteAllText("$homeDir\node.txt", $node, $utf8)
    $manifest = Get-Content -Raw -LiteralPath "$extensionDir\manifest.json" | ConvertFrom-Json
    $sha = [Security.Cryptography.SHA256]::Create()
    $bytes = $sha.ComputeHash([Convert]::FromBase64String($manifest.key))
    $id = -join ($bytes[0..15] | ForEach-Object { [char](97 + ($_ -shr 4)); [char](97 + ($_ -band 15)) })
    $native = @{
        name='local.snapdropper.host'; description='SnapDropper media helper'
        path="$homeDir\SnapDropper.exe"; type='stdio'
        allowed_origins=@("chrome-extension://$id/")
    } | ConvertTo-Json
    [IO.File]::WriteAllText($manifestPath, $native, $utf8)
    New-Item -Path $registry -Force | Out-Null
    Set-Item -LiteralPath $registry -Value $manifestPath
    Write-Host "SnapDropper $($manifest.version) installed." -ForegroundColor Green
    Write-Host 'Open chrome://extensions in Google Chrome.'
    Write-Host 'First install? Enable Developer mode and click Load unpacked.'
    Write-Host 'Paste this into the Folder field and click Select Folder.'
    if ($Prebuilt) { Write-Host '%LOCALAPPDATA%\SnapDropper\extension' -ForegroundColor Green }
    else { Write-Host $extensionDir -ForegroundColor Green }
    Write-Host 'Updating? Click Reload on the existing SnapDropper card instead.'
} finally {
    if ((Split-Path -Parent ([IO.Path]::GetFullPath($stage))) -eq $homeDir -and (Split-Path -Leaf $stage) -match '^[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $stage -Recurse -Force
    }
}
