# Start user-level MySQL for this branch (127.0.0.1:3307).
$ErrorActionPreference = "Stop"
$bin = "C:\Program Files\MySQL\MySQL Server 8.4\bin"
$datadir = Join-Path $PSScriptRoot "..\..\backups\mysql-local\data" | Resolve-Path
$mysql = Join-Path $bin "mysql.exe"
$mysqld = Join-Path $bin "mysqld.exe"
$err = Join-Path $datadir "..\error.log"

try {
  & $mysql -h 127.0.0.1 -P 3307 -u root -plocal_template_submission -e "SELECT 1;" 2>$null | Out-Null
  if ($LASTEXITCODE -eq 0) {
    Write-Host "Local MySQL already running on 127.0.0.1:3307"
    exit 0
  }
} catch {}

Write-Host "Starting local mysqld on 3307 (datadir=$datadir)..."
Start-Process -FilePath $mysqld -ArgumentList @(
  "--datadir=$datadir",
  "--port=3307",
  "--bind-address=127.0.0.1",
  "--console"
) -WindowStyle Hidden -RedirectStandardError $err

Start-Sleep 6
& $mysql -h 127.0.0.1 -P 3307 -u root -plocal_template_submission -e "SELECT 'ok' AS local_mysql; SHOW DATABASES LIKE 'local_indothai%';"
if ($LASTEXITCODE -ne 0) {
  Write-Host "Failed to connect. Check $err"
  exit 1
}
