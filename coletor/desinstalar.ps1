# Remove o agendamento e os dados guardados do coletor (configuração, chave e senha).
Unregister-ScheduledTask -TaskName "Gestao HGB - Coletor" -Confirm:$false -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force (Join-Path $env:LOCALAPPDATA "GestaoHGB-Coletor") -ErrorAction SilentlyContinue
Write-Host "Coletor removido. A pasta de envio não foi apagada."
Read-Host "Enter para fechar"
