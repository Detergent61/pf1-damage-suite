$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$manifestPath = Join-Path $PSScriptRoot 'module.json'
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
$output = Join-Path (Split-Path -Parent $PSScriptRoot) 'dist\pf1-v12'
$filename = '{0}-{1}-pf1-v12.zip' -f $manifest.id, $manifest.version
New-Item -Path $output -ItemType Directory -Force | Out-Null
$archive = Join-Path $output $filename
$assets = 'module.json','README.md','LICENSES','scripts','src','styles','template','lang','packs'
$files = foreach ($asset in $assets) {
    $item = Get-Item -LiteralPath (Join-Path $PSScriptRoot $asset)
    if ($item.PSIsContainer) {
        Get-ChildItem -LiteralPath $item.FullName -Recurse -File |
            Where-Object { $_.Name -cnotin 'LOCK','LOG','LOG.old','.DS_Store','Thumbs.db' }
    } else { $item }
}

# Build next to the output so a failed build leaves the previous ZIP intact.
$temp = Join-Path $output ([guid]::NewGuid().ToString('N') + '.tmp')
try {
    $zip = [IO.Compression.ZipFile]::Open($temp, 'Create')
    try {
        foreach ($file in ($files | Sort-Object FullName)) {
            $relative = $file.FullName.Substring($PSScriptRoot.Length + 1).Replace('\','/')
            $entryName = $manifest.id + '/' + $relative
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $file.FullName, $entryName, 'Optimal') | Out-Null
        }
    } finally { $zip.Dispose() }
    $zip = [IO.Compression.ZipFile]::OpenRead($temp)
    try {
        $required = @('module.json') + $manifest.esmodules + $manifest.styles + $manifest.languages.path
        foreach ($pack in $manifest.packs) {
            $current = ($pack.path + '/CURRENT')
            $required += $current
            $required += $pack.path + '/' + (Get-Content -LiteralPath (Join-Path $PSScriptRoot $current) -Raw).Trim()
        }
        foreach ($entry in $required) {
            if (!$zip.GetEntry($manifest.id + '/' + $entry)) { throw "Missing package entry $entry" }
        }
        if ($zip.Entries.Count -ne $files.Count) { throw 'Package entry count mismatch' }
    } finally { $zip.Dispose() }
    Move-Item -LiteralPath $temp -Destination $archive -Force
    Copy-Item -LiteralPath $manifestPath -Destination (Join-Path $output 'module.json') -Force
    Get-Item -LiteralPath $archive | Select-Object FullName, Length
} finally {
    if (Test-Path -LiteralPath $temp -PathType Leaf) { Remove-Item -LiteralPath $temp }
}
