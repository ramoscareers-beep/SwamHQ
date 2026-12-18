$ErrorActionPreference = "Stop"
Push-Location $PSScriptRoot
try {
    $python = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"
    if (-not (Test-Path -LiteralPath $python)) { throw "Create .venv and install requirements-dev.txt first." }
    & $python -B -m unittest discover -s tests
    if ($LASTEXITCODE -ne 0) { throw "Python tests failed." }
    & node --test tests/state.test.mjs
    if ($LASTEXITCODE -ne 0) { throw "Projection tests failed." }
    & $python -m PyInstaller --noconfirm --onefile --log-level WARN --windowed --add-data 'web:web' --icon assets/swam.ico --name SwamHQ swamhq.py
    if ($LASTEXITCODE -ne 0) { throw "Viewer build failed." }
    & $python -m PyInstaller --noconfirm --onefile --log-level WARN --console --icon assets/swam.ico --name SwamCapture cloud_capture.py
    if ($LASTEXITCODE -ne 0) { throw "Collector build failed." }
} finally {
    Pop-Location
}
