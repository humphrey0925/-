<#
.SYNOPSIS
Builds the driver and ldac-cli, and signs the driver package with a self-signed test certificate.
.DESCRIPTION
The result is in dist\. Needs Rust (MSVC toolchain), Visual Studio Build Tools with the C++
workload, and LLVM (winget install LLVM.LLVM).
.PARAMETER SkipCompile
Only creates the catalog and signs the ldacbth.sys already in dist\. Needs no compilers.
#>
[CmdletBinding()]
param([switch]$SkipCompile)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$dist = Join-Path $root 'dist'
$wdk = Join-Path $root '.wdk'

function Invoke-Tool([string]$Exe, [string[]]$Arguments) {
    & $Exe @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$(Split-Path -Leaf $Exe) failed with exit code $LASTEXITCODE" }
}

function Find-Tool([string]$Pattern) {
    $tool = Get-ChildItem $wdk -Recurse -Filter (Split-Path -Leaf $Pattern) |
        Where-Object { $_.FullName -like "*$Pattern" } | Select-Object -First 1
    if (-not $tool) { throw "$Pattern was not found under $wdk" }
    $tool.FullName
}

& (Join-Path $PSScriptRoot 'fetch-wdk.ps1') -ToolsOnly:$SkipCompile
New-Item -ItemType Directory -Force $dist | Out-Null

if (-not $SkipCompile) {
    Push-Location (Join-Path $root 'driver')
    try { Invoke-Tool cargo @('build', '--release') } finally { Pop-Location }
    Push-Location $root
    try { Invoke-Tool cargo @('build', '--release', '--target', 'x86_64-pc-windows-msvc') } finally { Pop-Location }
    # Cargo can only name the image .dll; the kernel does not care, but the INF does.
    Copy-Item "$root\driver\target\x86_64-pc-windows-msvc\release\ldacbth.dll" "$dist\ldacbth.sys"
    Copy-Item "$root\driver\target\x86_64-pc-windows-msvc\release\ldacbth.pdb" $dist
    Copy-Item "$root\driver\ldacbth.inf" $dist
    Copy-Item "$root\target\x86_64-pc-windows-msvc\release\ldac-cli.exe" $dist
}

# The certificate stays in the current user's store and is reused by later builds.
$subject = 'CN=LDAC for Windows test signing'
$cert = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert |
    Where-Object { $_.Subject -eq $subject -and $_.NotAfter -gt (Get-Date).AddDays(30) } |
    Select-Object -First 1
if (-not $cert) {
    $cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject $subject -HashAlgorithm SHA256 `
        -CertStoreLocation Cert:\CurrentUser\My -NotAfter (Get-Date).AddYears(3) -KeyExportPolicy NonExportable
}
Export-Certificate -Cert $cert -FilePath "$dist\ldacbth-test.cer" | Out-Null

$signtool = Find-Tool 'x64\signtool.exe'
$sign = @('sign', '/fd', 'SHA256', '/s', 'My', '/sha1', $cert.Thumbprint)
# Inf2Cat hashes every file in the folder it is given, so it gets one with just the package. The
# .sys is signed first because signing changes it.
$package = Join-Path $dist 'driver'
if (Test-Path $package) { Remove-Item $package -Recurse }
New-Item -ItemType Directory $package | Out-Null
Copy-Item "$dist\ldacbth.sys", "$dist\ldacbth.inf" $package
Invoke-Tool $signtool ($sign + "$package\ldacbth.sys")
Invoke-Tool (Find-Tool 'x86\Inf2Cat.exe') @("/driver:$package", '/os:10_VB_X64')
Invoke-Tool $signtool ($sign + "$package\ldacbth.cat")

Write-Host "`nDriver package: $package"
Write-Host 'Next: run scripts\install.ps1 as administrator.'
