# Coletor automático do Gestão HGB

Programa para Windows (PowerShell, já vem instalado) que envia os relatórios para o sistema sem passar pela tela Importações.

- **Pasta de envio:** todo relatório salvo nela (SMSRio, e-SUS, planilhas do SAPC) é enviado em até 30 minutos. O sistema reconhece o tipo sozinho. Os arquivos enviados vão para `Enviados` (apagados depois de 30 dias) e os recusados para `Com erro`.
- **e-SUS Report:** uma vez por dia, a partir das 6h, baixa o relatório de internação e envia (em preparação).
- **Quando roda:** ao entrar no Windows e a cada 30 minutos com o computador ligado. Se o computador ficou desligado, ele recupera na próxima vez que ligar.
- Arquivo idêntico a um já importado é ignorado, então reenviar não duplica nada.

## 1. No Easypanel (uma vez)

No serviço do sistema, em **Environment**, crie a variável `COLETOR_TOKEN` com uma chave aleatória de pelo menos 32 caracteres e faça o Deploy. Para gerar uma chave, no PowerShell:

```powershell
-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 40 | ForEach-Object {[char]$_})
```

## 2. No computador do hospital

1. Copie a pasta `coletor` do repositório para o computador (por exemplo `Documentos\coletor`).
2. Clique com o botão direito em `instalar.ps1` > **Executar com o PowerShell**.
3. Responda: endereço do sistema, pasta de envio, a chave do passo 1 e, se quiser, usuário e senha do e-SUS Report.

A chave e a senha ficam criptografadas com a sua conta do Windows (só você, neste computador, consegue lê-las). Nada disso vai para o repositório.

Se o Windows bloquear o script, rode no PowerShell: `powershell -ExecutionPolicy Bypass -File instalar.ps1`.

## Acompanhar e remover

- Registro do que foi enviado: `%LOCALAPPDATA%\GestaoHGB-Coletor\coletor.log`. Na tela Importações, os envios aparecem como "Coletor automático".
- Rodar na hora: `powershell -ExecutionPolicy Bypass -File coletor.ps1 -Agora`.
- Para remover: `desinstalar.ps1` (apaga o agendamento, a chave e a senha guardadas).
