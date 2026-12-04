# Recompila time.exe a partir de time.cs (csc do .NET Framework, presente no Windows)
param(
    [string]$Saida = "time.exe"
)

$ErrorActionPreference = "Stop"
$raiz = Split-Path -Parent $MyInvocation.MyCommand.Path
$destino = Join-Path $raiz $Saida

$candidatos = @(
    (Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\csc.exe"),
    (Join-Path $env:WINDIR "Microsoft.NET\Framework\v4.0.30319\csc.exe")
)
$csc = $candidatos | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $csc) {
    throw "csc.exe não encontrado (é preciso o .NET Framework 4.x)."
}

& $csc /nologo /target:winexe /optimize+ /platform:anycpu `
    /r:System.dll /r:System.Windows.Forms.dll /r:System.ServiceProcess.dll `
    "/out:$destino" (Join-Path $raiz "time.cs")

if ($LASTEXITCODE -ne 0) { throw "A compilação falhou (código $LASTEXITCODE)." }

Write-Host "OK: $destino" -ForegroundColor Green
