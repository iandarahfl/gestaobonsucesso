# Extensão do Edge/Chrome: baixar relatórios

Baixa o relatório de internação do e-SUS Report, mês a mês, para `Downloads\esus-report\internacao-AAAA-MM.csv`.
Usa o login que já está aberto no Edge; não guarda usuário nem senha.

## Instalar (uma vez)
1. Baixe a pasta `extensao-edge` do repositório.
2. No Edge, abra `edge://extensions`, ligue **Modo de desenvolvedor** e clique em **Carregar sem pacote**.
3. Escolha a pasta `extensao-edge`. Fixe o ícone na barra.

Se o Edge não deixar ligar o modo de desenvolvedor, é bloqueio da TI: peça a liberação, não contorne.

## Usar
1. Entre no e-SUS Report numa aba do Edge.
2. Clique no ícone da extensão, escolha o período (o padrão é do 1º dia de dois meses atrás até hoje, para pegar as altas de quem internou antes) e clique em **Baixar**.
3. Suba os arquivos de `Downloads\esus-report` na tela Importações do Gestão HGB.

## SMSRio
1. Entre no SMSRio no mesmo navegador (login e reCAPTCHA são seus).
2. Na extensão, marque os relatórios (fila, salas, leitos, emergência, movimentação, impedimentos) e clique em **Baixar selecionados**.
3. A extensão abre uma aba, faz os mesmos cliques que você faria e fecha a aba no fim. O próprio SMSRio gera os arquivos, iguais aos da exportação manual.
4. Os arquivos ficam em `Downloads\smsrio\AAAA-MM-DD\` (nome começa pelo relatório, ex.: `fila-exportacao.xls`). Suba todos em Importações.

Observações: a fila sai com status TODOS (histórico completo, que o sistema precisa) e leva 1 a 2 minutos; salas sai com o período padrão da tela (mês atual); movimentação usa os últimos 7 dias.

## Para incluir um relatório novo
Acrescente um item em `relatorios.js` (endereço da tela e os passos: esperar, clicar, datas). Para mapear uma tela nova, use "Mapear exportações (suporte)" no fim da extensão: grava os botões clicados, os campos de filtro (valor só quando é data) e os nomes das colunas. Não grava dados de pacientes, cookies, senhas nem nada das telas de login.

## Notas técnicas
- Não use `chrome.downloads.onDeterminingFilename`: com ele registrado, o Chrome ignora o `filename` de `downloads.download` e tudo sai como "download".
- Os arquivos do SMSRio são capturados na página (blob/data), montados no documento offscreen e salvos pela API de downloads. Isso também evita a trava de "vários downloads automáticos" do navegador.
- A espera do arquivo faz uma chamada por segundo para o service worker não ser desligado (30 s parado).
