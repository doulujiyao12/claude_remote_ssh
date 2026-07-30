$ErrorActionPreference = 'Stop'

$installDir = [IO.Path]::GetFullPath($PSScriptRoot)
$sourceSkill = Join-Path $installDir 'skills\remote-server'
$targetSkill = Join-Path $env:USERPROFILE '.codex\skills\remote-server'

if (-not (Test-Path -LiteralPath (Join-Path $installDir 'remote.mjs'))) {
    throw "remote.mjs was not found in $installDir"
}
if (-not (Test-Path -LiteralPath (Join-Path $sourceSkill 'SKILL.md'))) {
    throw "The bundled remote-server Skill was not found."
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw 'Node.js was not found in PATH.'
}
if (-not (Get-Command ssh -ErrorAction SilentlyContinue)) {
    throw 'Windows OpenSSH Client was not found in PATH.'
}

if (-not (Test-Path -LiteralPath (Join-Path $installDir 'node_modules'))) {
    Write-Host 'Installing npm dependencies...'
    npm install --prefix $installDir
    if ($LASTEXITCODE -ne 0) {
        throw "npm install failed with exit code $LASTEXITCODE"
    }
}

New-Item -ItemType Directory -Force -Path $targetSkill | Out-Null
Copy-Item -LiteralPath (Join-Path $sourceSkill 'agents') `
    -Destination $targetSkill -Recurse -Force
Copy-Item -LiteralPath (Join-Path $sourceSkill 'references') `
    -Destination $targetSkill -Recurse -Force

$sourceText = [IO.File]::ReadAllText(
    (Join-Path $sourceSkill 'SKILL.md'),
    [Text.Encoding]::UTF8
)
$installedText = $sourceText.Replace('{{INSTALL_DIR}}', $installDir)
[IO.File]::WriteAllText(
    (Join-Path $targetSkill 'SKILL.md'),
    $installedText,
    [Text.UTF8Encoding]::new($false)
)

Write-Host "Installed remote-server Skill to $targetSkill"
Write-Host 'Completely restart Codex and create a new task to load it.'
