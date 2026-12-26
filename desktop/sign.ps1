param([Parameter(Mandatory=$true)][string]$Installer)
$ErrorActionPreference = 'Stop'
$Installer = (Resolve-Path $Installer).Path
$pfx = Join-Path $env:RUNNER_TEMP ('layaider-' + [guid]::NewGuid() + '.pfx')
$cert = $null
try {
    [IO.File]::WriteAllBytes($pfx,[Convert]::FromBase64String($env:WINDOWS_PFX_BASE64))
    $password = ConvertTo-SecureString $env:WINDOWS_PFX_PASSWORD -AsPlainText -Force
    $cert = Import-PfxCertificate -FilePath $pfx -Password $password -CertStoreLocation Cert:\CurrentUser\My |
        Where-Object HasPrivateKey | Select-Object -First 1
    if (!$cert) { throw 'The signing certificate has no private key.' }
    $actual = $cert.GetCertHashString([Security.Cryptography.HashAlgorithmName]::SHA256)
    if ($actual -ne $env:WINDOWS_SIGNER_SHA256) { throw 'Unexpected Windows signing identity.' }
    $sdk = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
    $tool = Get-ChildItem "$sdk\*\x64\signtool.exe" | Sort-Object FullName -Descending | Select-Object -First 1
    if (!$tool) { throw 'Windows SDK SignTool is missing.' }
    & $tool.FullName sign /fd SHA256 /td SHA256 /tr http://timestamp.digicert.com /sha1 $cert.Thumbprint $Installer
    if ($LASTEXITCODE) { throw 'Windows signing failed.' }
    & $tool.FullName verify /pa $Installer
    if ($LASTEXITCODE) { throw 'Installer signature or trust verification failed.' }
    $signature = Get-AuthenticodeSignature $Installer
    if ($signature.SignerCertificate.Thumbprint -ne $cert.Thumbprint -or !$signature.TimeStamperCertificate) { throw 'Release identity or timestamp mismatch.' }
} finally {
    Remove-Item $pfx -Force -ErrorAction SilentlyContinue
    if ($cert) { Remove-Item "Cert:\CurrentUser\My\$($cert.Thumbprint)" -DeleteKey -ErrorAction SilentlyContinue }
}
