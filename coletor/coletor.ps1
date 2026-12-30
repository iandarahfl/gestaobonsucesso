# Coletor automático do Gestão HGB.
# Roda no Windows (PowerShell 5.1, já vem instalado), agendado pelo instalar.ps1.
#  1. Envia para o sistema todo relatório salvo na pasta de envio (SMSRio, e-SUS, planilhas do SAPC).
#  2. Uma vez por dia, baixa o relatório de internação do e-SUS Report e envia (quando configurado).
# Segredos (chave do coletor e senha do e-SUS) ficam criptografados com a conta do Windows (DPAPI):
# só o mesmo usuário, no mesmo computador, consegue lê-los.

param([switch]$Agora, [switch]$SoPasta)

$ErrorActionPreference = "Stop"
$Base = Split-Path -Parent $MyInvocation.MyCommand.Path
$Dados = Join-Path $env:LOCALAPPDATA "GestaoHGB-Coletor"
New-Item -ItemType Directory -Force -Path $Dados | Out-Null
$Log = Join-Path $Dados "coletor.log"
$Estado = Join-Path $Dados "estado.json"

function Registrar([string]$texto) {
    $linha = "{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $texto
    Add-Content -Path $Log -Value $linha -Encoding UTF8
    Write-Host $linha
    # mantém o log com no máximo ~2.000 linhas
    $l = Get-Content $Log -Encoding UTF8
    if ($l.Count -gt 2500) { $l | Select-Object -Last 2000 | Set-Content $Log -Encoding UTF8 }
}

function Ler-Segredo([string]$nome) {
    $arq = Join-Path $Dados "$nome.seg"
    if (-not (Test-Path $arq)) { return $null }
    $seg = Get-Content $arq | ConvertTo-SecureString
    return [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($seg))
}

$cfgArq = Join-Path $Dados "config.json"
if (-not (Test-Path $cfgArq)) { throw "Coletor não configurado. Rode configurar.ps1 primeiro." }
$Cfg = Get-Content $cfgArq -Raw -Encoding UTF8 | ConvertFrom-Json
$Token = Ler-Segredo "chave"
if (-not $Token) { throw "Chave do coletor não encontrada. Rode configurar.ps1." }

Add-Type -AssemblyName System.Net.Http
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Enviar-Arquivo([string]$caminho) {
    $cli = New-Object System.Net.Http.HttpClient
    $cli.Timeout = [TimeSpan]::FromMinutes(15)
    $cli.DefaultRequestHeaders.Add("X-Coletor-Token", $Token)
    $form = New-Object System.Net.Http.MultipartFormDataContent
    $bytes = [IO.File]::ReadAllBytes($caminho)
    $conteudo = New-Object System.Net.Http.ByteArrayContent(, $bytes)
    $form.Add($conteudo, "arquivo", [IO.Path]::GetFileName($caminho))
    try {
        $resp = $cli.PostAsync(($Cfg.Url.TrimEnd("/") + "/api/importacoes/coletor"), $form).Result
        $corpo = $resp.Content.ReadAsStringAsync().Result
        return @{ ok = $resp.IsSuccessStatusCode; codigo = [int]$resp.StatusCode; corpo = $corpo }
    } finally { $cli.Dispose() }
}

function Processar-Pasta {
    $pasta = $Cfg.Pasta
    foreach ($sub in @("Enviados", "Com erro")) { New-Item -ItemType Directory -Force -Path (Join-Path $pasta $sub) | Out-Null }
    $arquivos = Get-ChildItem -Path $pasta -File | Where-Object { $_.Extension -match '^\.(xls|xlsx|csv|htm|html)$' }
    foreach ($a in $arquivos) {
        # espera o navegador terminar de salvar (arquivo parado há 1 minuto)
        if ($a.LastWriteTime -gt (Get-Date).AddMinutes(-1)) { continue }
        try {
            $r = Enviar-Arquivo $a.FullName
        } catch {
            Registrar "Sem conexão com o sistema ao enviar $($a.Name): $($_.Exception.Message). Tento de novo na próxima rodada."
            return
        }
        $destino = if ($r.ok) { "Enviados" } elseif ($r.codigo -ge 500 -or $r.codigo -eq 0) { $null } else { "Com erro" }
        if ($r.ok) {
            $j = $r.corpo | ConvertFrom-Json
            $txt = if ($j.repetido) { "já tinha sido importado" } else { "importado ($($j.importacao.tipo), $($j.importacao.linhas_lidas) linhas)" }
            Registrar "OK  $($a.Name): $txt"
        } else {
            Registrar "ERRO $($a.Name) [$($r.codigo)]: $($r.corpo)"
        }
        if ($destino) {
            $novo = Join-Path (Join-Path $pasta $destino) ("{0:yyyyMMdd-HHmm} {1}" -f (Get-Date), $a.Name)
            Move-Item -Path $a.FullName -Destination $novo -Force
        }
    }
    # limpa enviados com mais de 30 dias (são dados de pacientes)
    Get-ChildItem -Path (Join-Path $pasta "Enviados") -File | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-30) } | Remove-Item -Force
}

function Ler-Estado { if (Test-Path $Estado) { Get-Content $Estado -Raw | ConvertFrom-Json } else { [pscustomobject]@{ esus = "" } } }

function Rodar-Esus {
    if (-not $Cfg.Esus -or -not $Cfg.Esus.Usuario) { return }
    $est = Ler-Estado
    $hoje = (Get-Date).ToString("yyyy-MM-dd")
    if (-not $Agora -and ($est.esus -eq $hoje -or (Get-Date).Hour -lt [int]$Cfg.Esus.HoraMinima)) { return }
    $senha = Ler-Segredo "esus"
    if (-not $senha) { Registrar "Senha do e-SUS não configurada."; return }
    . (Join-Path $Base "esus.ps1")
    if (-not $EsusPronto) { return }
    try {
        $arq = Baixar-InternacaoEsus -Cfg $Cfg -Senha $senha -PastaDestino $Dados
    } catch {
        Registrar "e-SUS: não consegui baixar o relatório ($($_.Exception.Message)). Tento de novo na próxima rodada."
        return
    }
    $r = Enviar-Arquivo $arq
    if ($r.ok) {
        Registrar "e-SUS: relatório de internação enviado."
        $est | Add-Member -NotePropertyName esus -NotePropertyValue $hoje -Force
        $est | ConvertTo-Json | Set-Content $Estado -Encoding UTF8
    } else {
        Registrar "e-SUS: o sistema recusou o relatório [$($r.codigo)]: $($r.corpo)"
    }
    Remove-Item $arq -Force -ErrorAction SilentlyContinue
}

try {
    Processar-Pasta
    if (-not $SoPasta) { Rodar-Esus }
} catch {
    Registrar "Falha: $($_.Exception.Message)"
    exit 1
}
