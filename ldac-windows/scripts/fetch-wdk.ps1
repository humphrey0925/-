<#
.SYNOPSIS
Downloads the Windows Driver Kit pieces the build needs from NuGet into .wdk (about 350 MB).
.DESCRIPTION
Not needed if a WDK is installed: set WDK_ROOT to "C:\Program Files (x86)\Windows Kits\10" instead.
The packages are covered by Microsoft's license terms, included in each package.
.PARAMETER ToolsOnly
Fetches only what packaging needs (Inf2Cat and SignTool), not the headers.
#>
[CmdletBinding()]
param([switch]$ToolsOnly)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue' # the progress bar slows downloads down a lot
Add-Type -AssemblyName System.IO.Compression.FileSystem

$version = '10.0.26100.6584'
$dest = Join-Path (Split-Path $PSScriptRoot) '.wdk'
$packages = @('Microsoft.Windows.WDK.x64', 'Microsoft.Windows.SDK.BuildTools')
if (-not $ToolsOnly) { $packages += 'Microsoft.Windows.SDK.CPP' }

New-Item -ItemType Directory -Force $dest | Out-Null
foreach ($name in $packages) {
    $marker = Join-Path $dest "$name.$version.done"
    if (Test-Path $marker) { continue }
    $id = $name.ToLowerInvariant()
    $file = Join-Path $dest "$id.zip"
    Write-Host "Downloading $name $version..."
    Invoke-WebRequest -UseBasicParsing -OutFile $file `
        "https://api.nuget.org/v3-flatcontainer/$id/$version/$id.$version.nupkg"
    # The packages share the c\ layout, so they are merged into one tree. Only the needed folders
    # are extracted.
    $zip = [IO.Compression.ZipFile]::OpenRead($file)
    try {
        foreach ($entry in $zip.Entries) {
            $path = [Uri]::UnescapeDataString($entry.FullName)
            if ($path -notmatch '^(c/(Include/[\d.]+/(km|shared|ucrt)|Include/wdf/kmdf|Lib/[\d.]+/km/x64|Lib/wdf/kmdf/x64|bin/[\d.]+/x86)|bin/[\d.]+/x64)/' -or $path.EndsWith('/')) { continue }
            $target = [IO.Path]::GetFullPath((Join-Path $dest $path))
            if (-not $target.StartsWith([IO.Path]::GetFullPath($dest))) { throw "unsafe path in package: $path" }
            New-Item -ItemType Directory -Force (Split-Path $target) | Out-Null
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $target, $true)
        }
    } finally { $zip.Dispose() }
    Remove-Item $file
    New-Item -ItemType File $marker | Out-Null
}
Write-Host "WDK files are in $dest"
