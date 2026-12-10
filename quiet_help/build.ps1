$ErrorActionPreference = 'Stop'

$helperRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$helperPython = Join-Path $helperRoot '.venv\Scripts\python.exe'

if (-not (Test-Path -LiteralPath $helperPython)) {
  $pyLauncher = Get-Command py.exe -ErrorAction SilentlyContinue
  if ($pyLauncher) {
    & $pyLauncher.Source -3.12 -m venv (Join-Path $helperRoot '.venv')
  } else {
    $systemPython = (Get-Command python.exe -ErrorAction Stop).Source
    & $systemPython -m venv (Join-Path $helperRoot '.venv')
  }
}

& $helperPython -m pip install --disable-pip-version-check -r (Join-Path $helperRoot 'requirements.txt') 'PyInstaller==6.16.0'
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Push-Location $helperRoot
try {
  & $helperPython -m PyInstaller --noconfirm --clean `
    --distpath (Join-Path $helperRoot 'dist') `
    --workpath (Join-Path $helperRoot 'build') `
    (Join-Path $helperRoot 'QuietHelp.spec')
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
  Pop-Location
}
Write-Output (Join-Path $helperRoot 'dist\QuietHelp.exe')
