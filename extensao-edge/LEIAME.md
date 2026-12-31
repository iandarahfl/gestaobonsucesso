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

## SMSRio: mapear as exportações (provisório)
1. Clique em **Gravar** na extensão.
2. Entre no SMSRio (login e reCAPTCHA são seus) e exporte uma vez cada relatório.
3. Clique em **Parar de gravar** e em **Copiar mapa**, e cole na conversa.

Grava endereço e método das requisições, os botões clicados (rótulo curto), os campos de filtro (valor só quando é data) e os nomes das colunas das respostas JSON. Não grava dados de pacientes, cookies, cabeçalhos, senhas nem nada das telas de login; cliques em células de tabela são ignorados.
