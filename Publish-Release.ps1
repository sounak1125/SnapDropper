#requires -Version 7.2
param([switch]$BuildOnly)
$ErrorActionPreference = 'Stop'
$repo = 'sounak1125/SnapDropper'
Push-Location $PSScriptRoot
try {
    $version = (Get-Content -LiteralPath extension/manifest.json -Raw | ConvertFrom-Json).version
    if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Use a stable three-part version.' }
    $tag = "v$version"
    if (!$BuildOnly) {
        $status = git status --porcelain
        if ($LASTEXITCODE -or $status) { throw 'Commit and push the intended changes before publishing.' }
        $head = git rev-parse HEAD
        $remote = gh api "repos/$repo/commits/main" --jq .sha
        if ($LASTEXITCODE -or !$head -or $head -ne $remote) { throw 'The checkout must match GitHub main.' }
    }
    $key = [Security.Cryptography.CngKey]::Open('SnapDropper-Release-sounak1125-v1')
    $rsa = [Security.Cryptography.RSACng]::new($key)
    try {
        $expected = [IO.File]::ReadAllText("$PSScriptRoot/helper/release-public.pem")
        if ($rsa.ExportSubjectPublicKeyInfoPem().Trim().Replace("`r","") -cne $expected.Trim().Replace("`r","")) { throw 'Signing key mismatch.' }
        & "$PSScriptRoot/Build-Release.ps1"
        $zip = "$PSScriptRoot/SnapDropper-$version-Windows-x64.zip"
        $hash = [Convert]::FromHexString((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash)
        $algorithm = [Security.Cryptography.HashAlgorithmName]::SHA256
        $padding = [Security.Cryptography.RSASignaturePadding]::Pss
        $signature = $rsa.SignHash($hash,$algorithm,$padding)
        if (!$rsa.VerifyHash($hash,$signature,$algorithm,$padding)) {throw 'Signature verification failed.'}
        [IO.File]::WriteAllBytes("$zip.sig",$signature)
    } finally { $rsa.Dispose(); $key.Dispose() }
    if (!$BuildOnly) {
        dotnet run --project tests -- --update $zip
        if ($LASTEXITCODE) { throw 'Update verification tests failed.' }
        gh release create $tag $zip "$zip.sig" --repo $repo --target $head --draft --title "SnapDropper $tag" --notes-file release/NOTES.md
        if ($LASTEXITCODE) { throw 'Could not create the release. Check GitHub for a partial draft.' }
        $id = gh release view $tag --repo $repo --json databaseId --jq .databaseId
        if ($LASTEXITCODE -or !$id) { throw 'Could not read the release draft.' }
        $assets = gh api "repos/$repo/releases/$id" | ConvertFrom-Json
        foreach ($file in $zip,"$zip.sig") {
            $name = [IO.Path]::GetFileName($file)
            $asset = $assets.assets | Where-Object name -eq $name
            if ($asset.digest -ne ("sha256:" + (Get-FileHash -LiteralPath $file).Hash)) {throw "Check $name in the draft."}
        }
        gh release edit $tag --repo $repo --draft=false --latest
        if ($LASTEXITCODE) { throw 'Check the draft on GitHub.' }
    }
} finally { Pop-Location }
