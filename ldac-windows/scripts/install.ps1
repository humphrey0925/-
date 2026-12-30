#Requires -RunAsAdministrator
<#
.SYNOPSIS
Trusts the test certificate and adds the driver package to the driver store.
.DESCRIPTION
No device changes driver yet: you choose the headset in Device Manager afterwards.
#>
$ErrorActionPreference = 'Stop'
$dist = Join-Path (Split-Path $PSScriptRoot) 'dist'
$inf = Join-Path $dist 'driver\ldacbth.inf'
if (-not (Test-Path $inf)) { throw "Build the driver first (scripts\build.ps1): $inf is missing" }

# bcdedit's text is localised, but the element name and the registry value behind it are not.
$options = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control').SystemStartOptions
if ($options -notmatch 'TESTSIGNING') {
    throw @'
Windows is not in test mode, so it would refuse this self-signed driver.
  1. Turn Secure Boot off in the firmware settings. If BitLocker is on, save the recovery key first.
  2. Run: bcdedit /set testsigning on
  3. Restart, then run this script again.
'@
}

foreach ($store in 'Root', 'TrustedPublisher') {
    Import-Certificate -FilePath "$dist\ldacbth-test.cer" -CertStoreLocation "Cert:\LocalMachine\$store" | Out-Null
}
pnputil.exe /add-driver $inf
if ($LASTEXITCODE -ne 0) { throw "pnputil failed with exit code $LASTEXITCODE" }

Write-Host @'

The driver is available. To use it for a headset:
  1. Pair the headset in Windows as usual and keep it switched on.
  2. Device Manager > Sound, video and game controllers > the headset's A2DP entry
     ("Microsoft Bluetooth A2dp Source" on the Driver Details page).
  3. Update driver > Browse my computer > Let me pick from a list.
  4. Choose "LDAC Bluetooth Audio Transport".
  5. Run: dist\ldac-cli.exe probe
scripts\uninstall.ps1 restores the Microsoft driver.
'@
