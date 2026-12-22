# Testa um arquivo de backup: restaura num Postgres temporário e confere se os dados voltaram.
param([Parameter(Mandatory=$true)][string]$Arquivo)
$ErrorActionPreference = 'Stop'
$Arquivo = (Resolve-Path -LiteralPath $Arquivo).Path
Set-Location (Join-Path $PSScriptRoot '..')
$id = [Guid]::NewGuid().ToString('N')
$db = "futsal_test_$id"
$tmp = "/tmp/$id.dump"
$created = $false
try {
    docker compose cp $Arquivo "db:$tmp"
    if ($LASTEXITCODE -ne 0) { throw 'Copia falhou' }
    docker compose exec -T db createdb -U futsal $db
    if ($LASTEXITCODE -ne 0) { throw 'Criacao falhou' }
    $created = $true
    docker compose exec -T db pg_restore -U futsal -d $db --exit-on-error $tmp
    if ($LASTEXITCODE -ne 0) { throw 'Restauracao falhou' }
    docker compose exec -T db psql -U futsal -d $db -v ON_ERROR_STOP=1 -c 'SELECT count(*) FROM players; SELECT count(*) FROM futsal_nights;'
    if ($LASTEXITCODE -ne 0) { throw 'Consulta falhou' }
    Write-Host 'Restauracao de teste concluida.'
} finally {
    if ($created) { docker compose exec -T db dropdb -U futsal $db; if ($LASTEXITCODE -ne 0) { Write-Warning "Remova manualmente o banco de teste $db" } }
    docker compose exec -T db rm -f $tmp | Out-Null
}
