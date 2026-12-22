# Backup do banco local (Docker) para a pasta backups/, com pg_dump.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
New-Item -ItemType Directory -Force backups | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
$tmp = "/tmp/futraiz-$stamp.dump"
$out = "backups/futraiz-$stamp.dump"
try {
    docker compose exec -T db pg_dump -U futsal -d futsal -Fc -f $tmp
    if ($LASTEXITCODE -ne 0) { throw 'pg_dump falhou' }
    docker compose exec -T db pg_restore --list $tmp | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Arquivo invalido' }
    docker compose cp "db:$tmp" $out
    if ($LASTEXITCODE -ne 0) { throw 'Copia falhou' }
    Get-FileHash -Algorithm SHA256 $out
} finally { docker compose exec -T db rm -f $tmp | Out-Null }
