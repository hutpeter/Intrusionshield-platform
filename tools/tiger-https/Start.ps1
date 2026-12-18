$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
$dir=Join-Path $env:LOCALAPPDATA 'TigerWeb'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$exe=Join-Path $dir 'caddy.exe'
$config=Join-Path $dir 'Caddyfile'
if (!(Test-NetConnection 127.0.0.1 -Port 9553 -InformationLevel Quiet)) { throw 'Start Tiger first on port 9553.' }
if (Get-NetTCPConnection -State Listen -LocalPort 443 -ErrorAction SilentlyContinue) { throw 'Port 443 already in use. Check for an existing gateway.' }
if (!(Test-Path $exe)) {
 $zip=Join-Path $dir 'caddy.zip'
 $ProgressPreference='SilentlyContinue'
 Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/caddyserver/caddy/releases/download/v2.11.9/caddy_2.11.9_windows_amd64.zip' -OutFile $zip
 if ((Get-FileHash $zip).Hash -ne 'ad93112d335ee687100c4c9f11bced16ca590377976b7fe7883882b9e797e472') { throw 'Caddy checksum mismatch' }
 Expand-Archive -LiteralPath $zip -DestinationPath $dir -Force
}
if (!(Test-Path $config)) {
 $dns=(Read-Host 'Exact public DNS name only, without https://').Trim().ToLowerInvariant()
 if ($dns -notmatch '^([a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,63}$') {throw 'Invalid DNS name'}
 Resolve-DnsName $dns -Type A -DnsOnly -ErrorAction Stop | Out-Null
 $bytes=New-Object byte[] 24
 [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
 $secret=[Convert]::ToBase64String($bytes)
 $hash=($secret | & $exe hash-password)
 if ($LASTEXITCODE -ne 0 -or $hash -notmatch '^\$2[aby]\$.{56}$') {throw 'Password creation failed'}
 (Get-Content .\Gateway -Raw).Replace('DOMAIN',$dns).Replace('HASH',$hash.Trim()) | Set-Content $config -Encoding ASCII
 Write-Host "Save in your password manager now. User peter   Password $secret"
 Read-Host 'Press Enter when saved' | Out-Null
}
& $exe validate --config $config --adapter caddyfile
if ($LASTEXITCODE -ne 0) {throw 'Invalid configuration'}
$rule='TigerWebHTTPS'
if (!(Get-NetFirewallRule -Name $rule -ErrorAction SilentlyContinue)) {
 $safe=$exe.Replace("'","''")
 $cmd="New-NetFirewallRule -Name TigerWebHTTPS -DisplayName 'Tiger HTTPS' -Direction Inbound -Action Allow -Program '$safe' -Protocol TCP -LocalPort 443 -ErrorAction Stop"
 $proc=Start-Process powershell.exe -Verb RunAs -ArgumentList "-NoProfile -Command `"$cmd`"" -Wait -PassThru
 if ($proc.ExitCode -ne 0) {throw 'Windows firewall setup failed'}
}
Write-Host "Open $((Select-String -Path $config -Pattern '^https://').Line.Split(' ')[0]) after certificate issuance. Leave this window open."
& $exe run --config $config --adapter caddyfile
