import { useState } from "react";
import { Abas, Card, Chip } from "../components/ui";
import { requestDaraAction } from "../daraContext";
import { dataHora } from "../fmt";

/** Um relatório de origem: onde exportar, como fazer a primeira carga e a atualização. */
type Fonte = {
  tipo: string;
  nome: string;
  origem: "SMSRio" | "e-SUS Report";
  link: string;
  arquivo: string;
  limite: string;
  primeira: string;
  rotina: string;
  frequencia: "Diária" | "Semanal" | "Consulta";
  alimenta: string;
};

export const FONTES: Fonte[] = [
  {
    tipo: "fila", nome: "Fila cirúrgica", origem: "SMSRio", link: "https://web2.smsrio.org/hospitalar/eletivas/#/consulta",
    arquivo: "exportacao.xls", limite: "Sem limite: é a planilha completa",
    primeira: "Exporte a planilha completa, com todos os status (em fila, melhora clínica e encerrados). Os encerrados formam a aba Saídas.",
    rotina: "Todo dia, a planilha completa de novo. Quem não vier na planilha é marcado como ausente, então nunca envie uma planilha filtrada.",
    frequencia: "Diária", alimenta: "Fila Cirúrgica e o vínculo da fila com o Centro Cirúrgico e com as internações",
  },
  {
    tipo: "cirurgias", nome: "Salas cirúrgicas", origem: "SMSRio", link: "https://web2.smsrio.org/hospitalar/salasCirurgicas/#/extracao-dados-periodo",
    arquivo: "ExtracaoPeriodoSalasCirurgicas.xls", limite: "Até 31 dias por arquivo",
    primeira: "Exporte um arquivo por mês (até 31 dias cada) desde 1º de janeiro do ano anterior, ou desde quando quiser ter histórico, e envie todos de uma vez.",
    rotina: "Todo dia, os últimos 7 dias até hoje (pode ser até 31, se preferir). O sistema substitui os dias do arquivo, então as cirurgias \"Atrasadas\" que foram fechadas depois são corrigidas.",
    frequencia: "Diária", alimenta: "Centro Cirúrgico (todas as abas)",
  },
  {
    tipo: "leitos_hospitalar", nome: "Leitos hospitalares", origem: "SMSRio", link: "https://web2.smsrio.org/hospitalar/censo/#/",
    arquivo: "RelacaoLeitos.xls", limite: "Foto do momento (não escolhe período)",
    primeira: "Envie os arquivos diários que a equipe já guardou, quantos quiser de uma vez. A data e a hora do censo vêm do título do arquivo. Arquivos em que a emergência foi colada embaixo da relação hospitalar também são aceitos: o sistema separa as duas sozinho.",
    rotina: "Todo dia, sempre no mesmo horário (sugestão: entre 7h e 8h). Se vier mais de um no mesmo dia, o sistema usa o primeiro.",
    frequencia: "Diária", alimenta: "Gestão de Leitos: mapa, ocupação, evolução e quadro BMH",
  },
  {
    tipo: "leitos_emergencia", nome: "Leitos da emergência", origem: "SMSRio", link: "https://web2.smsrio.org/hospitalar/censoEmergencia/#/",
    arquivo: "RelacaoLeitos.xls (emergência)", limite: "Foto do momento (não escolhe período)",
    primeira: "Envie os arquivos diários guardados, como na relação hospitalar.",
    rotina: "Todo dia, no mesmo horário da relação hospitalar.",
    frequencia: "Diária", alimenta: "Gestão de Leitos: aba Emergência",
  },
  {
    tipo: "internacoes", nome: "Internações", origem: "e-SUS Report", link: "http://esusreport.hfb.gov/consulta/internacao/relatorio-internacao/relatorio/13",
    arquivo: "HFB.internacao.relatorio-internacao…csv", limite: "Sem limite de período",
    primeira: "Exporte de 1º de janeiro do ano anterior até hoje, num arquivo só.",
    rotina: "Todo dia, os últimos 12 meses até hoje. O relatório filtra pela data de internação: com janela curta, as altas de quem internou antes ficam de fora. Registros repetidos são atualizados, não duplicados.",
    frequencia: "Diária", alimenta: "Gestão de Leitos: entradas, saídas, permanência, mortalidade, BMH e vínculo com a fila",
  },
  {
    tipo: "movimentacao", nome: "Movimentação de leitos", origem: "SMSRio", link: "https://web2.smsrio.org/hospitalar/censo/#/historicomovimentacao",
    arquivo: "historicomovimentacao.xls", limite: "Até 7 dias por arquivo",
    primeira: "Exporte blocos de 7 dias dos últimos 3 meses (ou mais, se quiser histórico) e envie todos de uma vez.",
    rotina: "Todo dia, os últimos 7 dias. Passagens repetidas são atualizadas, não duplicadas.",
    frequencia: "Diária", alimenta: "Gestão de Leitos: movimentações internas, passagens e histórico de cada leito",
  },
  {
    tipo: "impedimentos", nome: "Leitos impedidos", origem: "SMSRio", link: "https://web2.smsrio.org/hospitalar/censo/#/relatorio-impedidos",
    arquivo: "historicoimpedimentos.xls", limite: "Até 31 dias por arquivo",
    primeira: "Exporte blocos de 31 dias desde 1º de janeiro e envie todos de uma vez.",
    rotina: "Uma vez por semana (ou todo dia, se preferir), os últimos 31 dias. Bloqueios repetidos são atualizados com a data de liberação.",
    frequencia: "Semanal", alimenta: "Gestão de Leitos: lista de bloqueios e conciliação com o censo",
  },
  {
    tipo: "", nome: "Mapa de movimentação cirúrgica", origem: "e-SUS Report", link: "http://esusreport.hfb.gov/consulta/cirurgia/agenda-cirurgias/relatorio/60",
    arquivo: "HFB.cirurgia.agenda-cirurgias…csv", limite: "Sem limite de período",
    primeira: "Não precisa: o sistema ainda não importa este relatório.", rotina: "Só para consulta no e-SUS Report.",
    frequencia: "Consulta", alimenta: "Nenhuma tela por enquanto",
  },
];

const ehHoje = (v?: string | null) => !!v && new Date(v).toDateString() === new Date().toDateString();
const diasDesde = (v?: string | null) => (v ? Math.floor((Date.now() - new Date(v).getTime()) / 86400000) : null);

function LinkFonte({ f }: { f: Fonte }) {
  return <a className="link-fonte" href={f.link} target="_blank" rel="noopener noreferrer" title={f.link}>Abrir no {f.origem} ↗</a>;
}

/** Lista do que precisa ser importado hoje, com a situação de cada relatório. */
export function ChecklistHoje({ ultimas }: { ultimas: Record<string, any> | null }) {
  const diarias = FONTES.filter((f) => f.frequencia !== "Consulta");
  const feitos = diarias.filter((f) => {
    const i = ultimas?.[f.tipo];
    return f.frequencia === "Semanal" ? (diasDesde(i?.concluido_em) ?? 99) < 7 : ehHoje(i?.concluido_em);
  }).length;
  return (
    <Card titulo="Importações de hoje" subtitulo={`${feitos} de ${diarias.length} em dia`}
      info="Situação da última importação de cada relatório. Os diários precisam ser enviados todo dia; o de impedimentos, ao menos uma vez por semana.">
      <ul className="checklist-hoje">
        {diarias.map((f, n) => {
          const i = ultimas?.[f.tipo];
          const quando = i?.concluido_em;
          const ok = f.frequencia === "Semanal" ? (diasDesde(quando) ?? 99) < 7 : ehHoje(quando);
          return (
            <li key={f.tipo} className={ok ? "feito" : ""}>
              <span className="marca-check" aria-hidden>{ok ? "✓" : n + 1}</span>
              <div>
                <b>{f.nome}</b> <LinkFonte f={f} />
                <div className="muted">
                  {quando ? <>Última: {dataHora(quando)}{i?.periodo_inicio && i.periodo_inicio !== i.periodo_fim ? ` · período ${i.periodo_inicio.split("-").reverse().join("/")} a ${i.periodo_fim.split("-").reverse().join("/")}` : ""}</> : "Nunca importado"}
                  {" · "}{f.frequencia === "Semanal" ? "semanal, últimos 31 dias" : f.rotina.split(".")[0].replace(/^Todo dia, /, "").replace(/^o/, "O")}
                </div>
              </div>
              {ok ? <Chip tom="ok">Em dia</Chip> : <Chip tom="alerta">{quando ? `${diasDesde(quando)} dia(s)` : "Pendente"}</Chip>}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

type AbaGuia = "rotina" | "primeira" | "uso" | "problemas";

export function GuiaImportacao() {
  const [aba, setAba] = useState<AbaGuia>("rotina");
  const perguntarDara = (
    <button
      type="button"
      className="dara-atalho sem-imprimir"
      onClick={() =>
        requestDaraAction({
          question:
            aba === "problemas"
              ? "Estou com dúvidas ou problemas na importação de relatórios do SMSRio e e-SUS. Como posso diagnosticar e corrigir?"
              : "Explique passo a passo a rotina diária de importação dos relatórios do SMSRio e e-SUS no Gestão HGB.",
          mode: "duvida",
          openDrawer: true,
        })
      }
    >
      Perguntar à Dara sobre importação
    </button>
  );
  return (
    <Card titulo="Guia de importação e uso" className="guia" acoes={aba === "rotina" || aba === "problemas" ? perguntarDara : undefined}>
      <Abas<AbaGuia> abas={[["rotina", "Rotina diária"], ["primeira", "Primeira carga"], ["uso", "Como usar o sistema"], ["problemas", "Dúvidas e problemas"]]}
        ativa={aba} onChange={setAba} />

      {aba === "rotina" && (
        <>
          <p>Todo dia, de preferência no mesmo horário da manhã, exporte os relatórios abaixo e envie todos juntos no quadro <b>Enviar relatórios</b>. Pode arrastar vários arquivos de uma vez: o sistema reconhece cada um sozinho.</p>
          <ol className="passos">
            <li><b>Entre no SMSRio e no e-SUS Report</b> com o seu usuário. O e-SUS Report só abre na rede do hospital.</li>
            <li><b>Exporte cada relatório</b> pelo link "Abrir no…", com o período da coluna "Atualização" da tabela abaixo.</li>
            <li><b>Envie os arquivos</b> no quadro Enviar relatórios, sem abrir nem alterar no Excel. Abrir e salvar de novo pode mudar datas e números.</li>
            <li><b>Confira o resultado</b> que aparece embaixo do quadro (novos, atualizados, substituídos) e o quadro <b>Importações de hoje</b>, que fica verde quando tudo está em dia.</li>
          </ol>
          <TabelaFontes coluna="rotina" />
        </>
      )}

      {aba === "primeira" && (
        <>
          <p>A primeira carga monta o histórico. Faça uma vez só. A ordem não é obrigatória (os vínculos entre relatórios são refeitos a cada consulta), mas a sequência abaixo facilita conferir. Os relatórios com limite de período são exportados em blocos (de 7 ou 31 dias) e enviados todos juntos.</p>
          <ol className="passos">
            <li><b>Fila cirúrgica:</b> a planilha completa. Ela é a base do vínculo da fila com as cirurgias e as internações.</li>
            <li><b>Salas cirúrgicas:</b> um arquivo por mês (até 31 dias cada) desde 1º de janeiro do ano anterior. Blocos que se sobrepõem não duplicam: o sistema substitui os dias repetidos.</li>
            <li><b>Relações de leitos:</b> os arquivos diários guardados (hospitalar e emergência). Um por dia já forma a série de ocupação.</li>
            <li><b>Internações do e-SUS:</b> de 1º de janeiro do ano anterior até hoje, num arquivo só.</li>
            <li><b>Movimentação e impedimentos:</b> blocos de 7 e 31 dias, respectivamente.</li>
            <li><b>Confira</b> no Histórico de importações, no fim da página, se todos os arquivos ficaram com a situação "concluida".</li>
          </ol>
          <TabelaFontes coluna="primeira" />
        </>
      )}

      {aba === "uso" && (
        <div className="grade-uso">
          <div><h3>Início</h3><p>Resumo de cada módulo e a data da última importação de cada relatório. Comece por aqui para ver se os dados estão atualizados.</p></div>
          <div><h3>Fila Cirúrgica</h3><p>Visão geral da espera, especialidades e procedimentos, a lista de pacientes em fila (clique para abrir a ficha) e as saídas da fila no período.</p></div>
          <div><h3>SAPC</h3><p>Prontidão dos pacientes em fila: risco cirúrgico, exames e consultas pré-operatórias, com validade. Com os três completos, o paciente entra em Prontos para operar. Os checks também aparecem na lista Pacientes em fila.</p></div>
          <div><h3>Centro Cirúrgico</h3><p>Produção, realizadas, suspensas, salas e agenda, indicadores do mês (Gerar PDF), registros e a aba Executiva, um resumo para a direção.</p></div>
          <div><h3>Gestão de Leitos</h3><p>Ocupação e evolução, mapa dos leitos (clique no leito para ver os detalhes), emergência, quadro BMH com memória de cálculo, vínculo com a fila e as listas de registros.</p></div>
          <div><h3>Filtros</h3><p>Ficam no botão <b>Filtros</b>, no alto de cada tela. Os atalhos de período (Este mês, Mês anterior…) ajudam. O cabeçalho mostra quantos filtros estão ativos; <b>Limpar filtros</b> volta ao padrão.</p></div>
          <div><h3>Ícones e botões</h3><p>O <b>i</b> explica como cada número é calculado. <b>⤢</b> amplia o gráfico. <b>Exportar CSV</b> baixa a lista para o Excel. <b>Imprimir / PDF</b> gera a página para impressão.</p></div>
          <div><h3>Listas</h3><p>Clique no cabeçalho de uma coluna para ordenar. Escolha 25, 50 ou 100 linhas por página no rodapé.</p></div>
          <div><h3>Perfis e privacidade</h3><p>Cada perfil vê o que precisa: a direção vê nomes abreviados e sem CNS ou prontuário. Abrir a ficha de um paciente fica registrado. Não compartilhe prints com dados de pacientes.</p></div>
        </div>
      )}

      {aba === "problemas" && (
        <dl className="duvidas">
          <dt>"Não reconheci o relatório"</dt>
          <dd>O arquivo não é um dos relatórios esperados, ou foi aberto e salvo de novo no Excel. Exporte de novo e envie o arquivo original, sem abrir.</dd>
          <dt>Enviei o mesmo arquivo duas vezes</dt>
          <dd>Não tem problema. Relação de leitos do mesmo horário substitui a anterior; salas cirúrgicas substituem os dias do arquivo; fila, internações, movimentação e impedimentos atualizam os registros existentes.</dd>
          <dt>Faltou importar um dia</dt>
          <dd>Para salas, movimentação, internações e impedimentos, o próximo arquivo cobre o dia que faltou, porque o período é maior que um dia. Para a relação de leitos, envie o arquivo daquele dia, se alguém tiver guardado; senão a série fica sem aquele ponto.</dd>
          <dt>A ocupação aparece com aviso de dias sem censo</dt>
          <dd>Faltam relações de leitos de alguns dias do período. Envie os arquivos que faltam; o aviso some quando todos os dias tiverem censo.</dd>
          <dt>Cirurgias "Atrasadas"</dt>
          <dd>São cirurgias sem registro de realização ou suspensão no SMSRio. Elas não entram nos indicadores até serem fechadas lá; a importação dos últimos 7 dias corrige quando forem fechadas.</dd>
          <dt>Números diferentes de outro painel</dt>
          <dd>Confira o período e os filtros. Os critérios de cada número estão no ícone <b>i</b> e, nos leitos, na memória de cálculo da aba Indicadores (BMH).</dd>
        </dl>
      )}
    </Card>
  );
}

function TabelaFontes({ coluna }: { coluna: "rotina" | "primeira" }) {
  return (
    <div className="tabela-rolagem">
      <table className="tabela tabela-guia">
        <thead><tr><th>Relatório</th><th>Limite do relatório</th><th>{coluna === "rotina" ? "Atualização" : "Primeira carga"}</th><th>Alimenta</th></tr></thead>
        <tbody>
          {FONTES.map((f) => (
            <tr key={f.nome} className={f.frequencia === "Consulta" ? "linha-suave" : ""}>
              <td><b>{f.nome}</b> <Chip tom={f.frequencia === "Diária" ? "info" : f.frequencia === "Semanal" ? "alerta" : "neutro"}>{f.frequencia}</Chip>
                <div><LinkFonte f={f} /></div><small className="muted">{f.arquivo}</small></td>
              <td>{f.limite}</td>
              <td>{coluna === "rotina" ? f.rotina : f.primeira}</td>
              <td className="muted">{f.alimenta}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
