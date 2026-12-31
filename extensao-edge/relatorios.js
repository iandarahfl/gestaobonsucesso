// Catálogo dos relatórios automatizados. Para incluir um relatório novo, acrescente um item aqui.
// Passos (executados em ordem dentro da página):
//   esperar:  seletor (e texto opcional) que precisa aparecer
//   sumir:    seletor que precisa desaparecer (ex.: tela de "carregando")
//   rede:     espera a página terminar as requisições
//   clicar:   seletor + texto do botão
//   selecionar: escolhe a opção (pelo texto) de uma lista suspensa
//   conferir: confirma que a lista está com a opção escolhida (para antes de exportar, se não estiver)
//   datas:    preenche Início/Fim de um calendário (vuejs-datepicker) com os últimos N dias
const SMSRIO_BASE = "https://web2.smsrio.org";
const RELATORIOS_SMSRIO = [
  {
    id: "fila", nome: "Fila cirúrgica", url: SMSRIO_BASE + "/hospitalar/eletivas/#/consulta",
    espera: 360, // ~50 mil solicitações: o SMSRio leva 1 a 2 minutos para montar o arquivo
    passos: [
      { esperar: "button", texto: "Listar solicitações" },
      { rede: true },
      // O sistema precisa do histórico completo: status TODOS (a tela abre em "EM FILA, AGUARDANDO CIRURGIA").
      { selecionar: "select", opcao: "TODOS" },
      { conferir: "select", opcao: "TODOS" },
      { clicar: "button", texto: "Listar solicitações" },
      { rede: true, max: 180 },
      { esperar: "div[id^='export_']", texto: "Exportar" },
      { clicar: "div[id^='export_']", texto: "Exportar" },
    ],
  },
  {
    id: "salas", nome: "Salas cirúrgicas (mês atual)", url: SMSRIO_BASE + "/hospitalar/salasCirurgicas/#/extracao-dados-periodo",
    espera: 180,
    passos: [
      { esperar: "button", texto: "Exportar Dados" },
      { rede: true },
      { clicar: "button", texto: "Exportar Dados" },
    ],
  },
  {
    id: "leitos", nome: "Relação de leitos", url: SMSRIO_BASE + "/hospitalar/censo/#/",
    espera: 120,
    passos: [
      { sumir: "div.loading", max: 120 },
      { esperar: ".botoes-excel button", texto: "Relação de Leitos" },
      { rede: true },
      { clicar: ".botoes-excel button", texto: "Relação de Leitos" },
    ],
  },
  {
    id: "emergencia", nome: "Relação de macas (emergência)", url: SMSRIO_BASE + "/hospitalar/censoEmergencia/#/",
    espera: 120,
    passos: [
      { sumir: "div.loading", max: 120 },
      { esperar: ".botoes-excel button", texto: "Relação de Macas" },
      { rede: true },
      { clicar: ".botoes-excel button", texto: "Relação de Macas" },
    ],
  },
  {
    id: "movimentacao", nome: "Movimentação (últimos 7 dias)", url: SMSRIO_BASE + "/hospitalar/censo/#/historicomovimentacao",
    espera: 120,
    passos: [
      { sumir: "div.loading", max: 120 },
      { esperar: ".busca-movimentacao button", texto: "Pesquisar" },
      { datas: ".busca-movimentacao .vdp-datepicker", dias: 7 },
      { conferirDatas: ".busca-movimentacao .vdp-datepicker", dias: 7, max: 20 },
      { clicar: ".busca-movimentacao button", texto: "Pesquisar" },
      { rede: true, max: 120 },
      { esperar: ".busca-movimentacao button", texto: "Exportar" },
      { clicar: ".busca-movimentacao button", texto: "Exportar" },
    ],
  },
  {
    id: "impedimentos", nome: "Impedimentos", url: SMSRIO_BASE + "/hospitalar/censo/#/relatorio-impedidos",
    espera: 120,
    passos: [
      { sumir: "div.loading", max: 120 },
      { esperar: ".relatorio-impedidos-container button", texto: "Pesquisar" },
      { clicar: ".relatorio-impedidos-container button", texto: "Pesquisar" },
      { rede: true, max: 120 },
      { esperar: "button", texto: "Exportar" },
      { clicar: "button", texto: "Exportar" },
    ],
  },
];
