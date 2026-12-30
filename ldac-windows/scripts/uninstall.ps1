#Requires -RunAsAdministrator
<#
.SYNOPSIS
Removes the driver from every headset and the driver store, and removes the test certificate.
#>
$ErrorActionPreference = 'Stop'

# Looking in the INF folder also finds a package that was never assigned to a device.
$packages = @(Get-ChildItem "$env:windir\INF" -Filter 'oem*.inf' |
    Where-Object { Select-String -Quiet -SimpleMatch 'ldacbth.sys' $_.FullName } |
    Select-Object -ExpandProperty Name)

if (-not $packages) { Write-Host 'The driver is not installed.' }
foreach ($name in $packages) {
    pnputil.exe /delete-driver $name /uninstall
    # 3010: success, restart required
    if ($LASTEXITCODE -notin 0, 3010) { throw "pnputil failed with exit code $LASTEXITCODE" }
}
# Devices left without a driver get the Microsoft one back.
pnputil.exe /scan-devices

foreach ($store in 'Root', 'TrustedPublisher') {
    Get-ChildItem "Cert:\LocalMachine\$store" |
        Where-Object { $_.Subject -eq 'CN=LDAC for Windows test signing' } |
        Remove-Item
}
Write-Host 'Done. To leave test mode: bcdedit /set testsigning off, then restart.'
