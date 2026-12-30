# Configura o coletor e agenda no Windows (sem precisar de administrador).
# Uso: clique com o botão direito > "Executar com o PowerShell", ou:
#   powershell -ExecutionPolicy Bypass -File instalar.ps1

$ErrorActionPreference = "Stop"
$Base = Split-Path -Parent $MyInvocation.MyCommand.Path
$Dados = Join-Path $env:LOCALAPPDATA "GestaoHGB-Coletor"
New-Item -ItemType Directory -Force -Path $Dados | Out-Null
$cfgArq = Join-Path $Dados "config.json"
$atual = if (Test-Path $cfgArq) { Get-Content $cfgArq -Raw -Encoding UTF8 | ConvertFrom-Json } else { $null }

function Perguntar([string]$texto, [string]$padrao) {
    $r = Read-Host "$texto [$padrao]"
    if ([string]::IsNullOrWhiteSpace($r)) { return $padrao } else { return $r.Trim() }
}
function Guardar-Segredo([string]$nome, [string]$texto) {
    $seg = Read-Host $texto -AsSecureString
    if ($seg.Length -gt 0) { $seg | ConvertFrom-SecureString | Set-Content (Join-Path $Dados "$nome.seg") }
}

Write-Host ""
Write-Host "=== Coletor automático do Gestão HGB ===" -ForegroundColor Green
Write-Host ""
$url = Perguntar "Endereço do sistema" ($(if ($atual) { $atual.Url } else { "https://site-gestaobonsucesso.yg64ke.easypanel.host" }))
$pasta = Perguntar "Pasta de envio (os relatórios salvos nela sobem sozinhos)" ($(if ($atual) { $atual.Pasta } else { Join-Path ([Environment]::GetFolderPath("MyDocuments")) "Gestao HGB - Para enviar" }))
New-Item -ItemType Directory -Force -Path $pasta | Out-Null
Guardar-Segredo "chave" "Chave do coletor (a mesma da variável COLETOR_TOKEN no Easypanel; Enter mantém a atual)"

Write-Host ""
Write-Host "e-SUS Report (deixe o usuário em branco para não baixar automaticamente)"
$esusUsuario = Perguntar "Usuário do e-SUS Report" ($(if ($atual -and $atual.Esus) { $atual.Esus.Usuario } else { "" }))
if ($esusUsuario) { Guardar-Segredo "esus" "Senha do e-SUS Report (Enter mantém a atual)" }

$cfg = [pscustomobject]@{
    Url   = $url.TrimEnd("/")
    Pasta = $pasta
    Esus  = [pscustomobject]@{
        Usuario    = $esusUsuario
        Endereco   = "http://esusreport.hfb.gov"
        HoraMinima = 6          # não baixa antes das 6h
        DiasAtras  = 400        # exporta de 400 dias atrás até hoje, para pegar as altas de quem internou antes
    }
}
$cfg | ConvertTo-Json -Depth 4 | Set-Content $cfgArq -Encoding UTF8

# Agenda: ao entrar no Windows e a cada 30 minutos enquanto o computador estiver ligado.
$acao = New-ScheduledTaskAction -Execute "powershell.exe" `
    -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Base\coletor.ps1`""
$aoEntrar = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$repetir = New-ScheduledTaskTrigger -Once -At (Get-Date).Date.AddHours(6) -RepetitionInterval (New-TimeSpan -Minutes 30) -RepetitionDuration (New-TimeSpan -Days 3650)
$config = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopIfGoingOnBatteries -AllowStartIfOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName "Gestao HGB - Coletor" -Action $acao -Trigger @($aoEntrar, $repetir) -Settings $config `
    -Description "Envia os relatórios da pasta de envio e o e-SUS para o Gestão HGB." -Force | Out-Null

Write-Host ""
Write-Host "Pronto. Testando o envio agora..." -ForegroundColor Green
& (Join-Path $Base "coletor.ps1") -Agora
Write-Host ""
Write-Host "Agendado: roda ao entrar no Windows e a cada 30 minutos." -ForegroundColor Green
Write-Host "Pasta de envio: $pasta"
Write-Host "Registro (log): $(Join-Path $Dados 'coletor.log')"
Read-Host "Enter para fechar"
