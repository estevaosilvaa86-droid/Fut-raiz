# Backup do banco de produção (Neon) para a pasta backups/, usando o pg_dump do Docker.
# Uso: .\scripts\backup-producao.ps1   (pede o endereço do banco sem mostrar na tela)
# Ou defina $env:PROD_DATABASE_URL antes. O endereço nunca é gravado em arquivo.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
New-Item -ItemType Directory -Force backups | Out-Null

$url = $env:PROD_DATABASE_URL
if (-not $url) {
    $secure = Read-Host 'Cole o DATABASE_URL de produção' -AsSecureString
    $url = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
        [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
}
if ($url -notmatch '^postgres(ql)?(\+psycopg)?://') { throw 'Endereço de banco inválido' }
$env:PGDUMP_URL = $url -replace '^postgresql\+psycopg://', 'postgresql://'

$name = "producao-$(Get-Date -Format 'yyyyMMdd-HHmmss').dump"
$folder = (Resolve-Path backups).Path
try {
    # postgres:17 traz um pg_dump compatível com servidores 16 e 17.
    docker run --rm -e PGDUMP_URL -v "${folder}:/backups" postgres:17 `
        sh -c "pg_dump `"`$PGDUMP_URL`" -Fc --no-owner -f /backups/$name && pg_restore --list /backups/$name > /dev/null"
    if ($LASTEXITCODE -ne 0) { throw 'Backup falhou' }
    Get-FileHash -Algorithm SHA256 "backups/$name"
} finally {
    Remove-Item Env:PGDUMP_URL -ErrorAction SilentlyContinue
}
