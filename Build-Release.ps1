$ErrorActionPreference = 'Stop'
$manifest = Get-Content -LiteralPath "$PSScriptRoot\extension\manifest.json" -Raw | ConvertFrom-Json
$runtime = '10.0.11'
$stage = Join-Path $PSScriptRoot ".test\package-$([guid]::NewGuid().ToString('N'))"
$files = Join-Path $stage 'files'
[void][IO.Directory]::CreateDirectory($files)
dotnet publish "$PSScriptRoot\helper\SnapDropper.csproj" --nologo -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:DebugType=None -p:DebugSymbols=false "-p:RuntimeFrameworkVersion=$runtime" -o $files
if ($LASTEXITCODE -ne 0) { throw 'Helper publish failed.' }

$packages = if ($env:NUGET_PACKAGES) { $env:NUGET_PACKAGES } else { Join-Path $env:USERPROFILE '.nuget\packages' }
$runtimeDir = Join-Path $packages "microsoft.netcore.app.runtime.win-x64\$runtime"
Copy-Item -LiteralPath "$runtimeDir\LICENSE.TXT" -Destination "$files\DOTNET-LICENSE.txt"
Copy-Item -LiteralPath "$runtimeDir\THIRD-PARTY-NOTICES.TXT" -Destination "$files\DOTNET-NOTICES.txt"
Copy-Item -LiteralPath "$PSScriptRoot\Setup.ps1","$PSScriptRoot\Uninstall.ps1" -Destination $files
Copy-Item -LiteralPath "$PSScriptRoot\extension" -Destination $files -Recurse
Copy-Item -LiteralPath "$PSScriptRoot\release\Install.cmd","$PSScriptRoot\release\Uninstall.cmd","$PSScriptRoot\release\START HERE.txt","$PSScriptRoot\release\How to Install.pdf" -Destination $stage
[IO.File]::WriteAllText("$files\SnapDropper.exe.sha256", (Get-FileHash -LiteralPath "$files\SnapDropper.exe").Hash)
$archive = Join-Path $PSScriptRoot "SnapDropper-$($manifest.version)-Windows-x64.zip"
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($stage, "$stage.zip")
Copy-Item -LiteralPath "$stage.zip" -Destination $archive -Force
Get-FileHash -LiteralPath $archive | Format-List
