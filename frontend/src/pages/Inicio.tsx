import { useMemo } from "react";
import { Link } from "react-router-dom";
import { Cabecalho } from "../components/Layout";
import { DaraKpiItem, DaraSnapshot, requestDaraAction, useRegisterDaraSnapshot } from "../daraContext";
import { dataHora, int, pct } from "../fmt";
import { useApi } from "../hooks";
import { useAuth } from "../auth";
import { SLOGAN } from "../marca";
import { inicioMesISO, hojeISO } from "../fmt";

const NOMES: Record<string, string> = {
  fila: "Fila cirúrgica",
  cirurgias: "Salas cirúrgicas",
  leitos_hospitalar: "Leitos hospitalares",
  leitos_emergencia: "Leitos da emergência",
  movimentacao: "Movimentação",
  internacoes: "Internações (e-SUS)",
};

function saudacao() {
  const h = new Date().getHours();
  return h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
}

function hojeExtenso() {
  const t = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return t.charAt(0).toUpperCase() + t.slice(1);
}

const desatualizado = (iso?: string) => !!iso && Date.now() - new Date(iso).getTime() > 26 * 3600 * 1000;

export default function Inicio() {
  const { usuario } = useAuth();
  const primeiroNome = usuario?.nome?.split(" ")[0];
  const inicioMes = inicioMesISO();
  const hoje = hojeISO();
  const fila = useApi<any>("/fila/resumo");
  const centro = useApi<any>("/centro/resumo", { inicio: inicioMes, fim: hoje });
  const leitos = useApi<any>("/leitos/mapa");
  const ultimas = useApi<Record<string, any>>("/importacoes/ultimas");
  const li = leitos.dados?.indicadores;

  const daraSnapshot = useMemo<DaraSnapshot | null>(() => {
    if (!fila.dados && !centro.dados && !li && !ultimas.dados) return null;
    const chavesRelatorios = Object.keys(NOMES);
    let atualizados = 0;
    let desatualizados = 0;
    for (const k of chavesRelatorios) {
      const item = ultimas.dados?.[k];
      if (item && !desatualizado(item.concluido_em)) {
        atualizados++;
      } else {
        desatualizados++;
      }
    }
    const kpis: DaraKpiItem[] = [
      { label: "Pacientes em fila cirúrgica", value: fila.dados?.total ?? null, unit: "pacientes" },
      { label: "Mediana de espera na fila", value: fila.dados?.mediana_espera_dias ?? null, unit: "dias" },
      { label: "Cirurgias realizadas no mês", value: centro.dados?.realizadas ?? null, unit: "cirurgias" },
      {
        label: "Taxa de suspensão cirúrgica",
        value: centro.dados?.taxa_suspensao ?? null,
        unit: "%",
        status: centro.dados?.taxa_suspensao != null && centro.dados.taxa_suspensao > 15 ? "alerta" : "ok",
      },
      {
        label: "Taxa de ocupação de leitos",
        value: li?.taxa_ocupacao ?? null,
        unit: "%",
        status: li?.taxa_ocupacao != null ? (li.taxa_ocupacao > 90 ? "perigo" : li.taxa_ocupacao > 85 || li.taxa_ocupacao < 80 ? "alerta" : "ok") : "neutro",
      },
      { label: "Leitos ocupados", value: li?.ocupados ?? null, unit: "leitos" },
      { label: "Leitos operacionais", value: li?.operacionais ?? null, unit: "leitos" },
      { label: "Relatórios atualizados", value: atualizados, unit: "relatórios", status: "ok" },
      {
        label: "Relatórios desatualizados ou pendentes",
        value: desatualizados,
        unit: "relatórios",
        status: desatualizados > 0 ? "alerta" : "ok",
      },
    ];
    return {
      route: "/",
      screenTitle: "Panorama do hospital",
      filters: { inicio_mes: inicioMes, fim: hoje },
      kpis,
      seriesSummary: [],
      updatedAt: new Date().toISOString(),
    };
  }, [fila.dados, centro.dados, li, ultimas.dados, inicioMes, hoje]);

  useRegisterDaraSnapshot(daraSnapshot);

  return (
    <>
      <section className="faixa-inicio">
        <div>
          <p className="faixa-data">{hojeExtenso()}</p>
          <h1>{saudacao()}{primeiroNome ? `, ${primeiroNome}` : ""}</h1>
          <p className="faixa-slogan">{SLOGAN}</p>
        </div>
      </section>
      <Cabecalho
        titulo="Panorama do hospital"
        sub="Principais indicadores de cada módulo, com os dados da última importação."
        acoes={
          <button
            type="button"
            className="dara-atalho sem-imprimir"
            onClick={() =>
              requestDaraAction({
                question: "Faça um resumo executivo do panorama atual do hospital, destacando os principais indicadores e alertas.",
                mode: "resumo",
                openDrawer: true,
              })
            }
          >
            Resumir panorama com Dara
          </button>
        }
      />
      <div className="grade-3 grade-paineis">
        <Link to="/fila" className="painel-link">
          <h3>Fila Cirúrgica</h3>
          <p className="muted">Espera, especialidades, pacientes e saídas.</p>
          <div className="painel-num">{int(fila.dados?.total)}</div>
          <div className="muted">solicitações em fila · mediana de {int(fila.dados?.mediana_espera_dias)} dias</div>
          {fila.dados?.melhora_clinica?.vencido > 0 && <div className="muted">{int(fila.dados.melhora_clinica.vencido)} em melhora clínica com prazo vencido</div>}
        </Link>
        <Link to="/centro-cirurgico" className="painel-link">
          <h3>Centro Cirúrgico</h3>
          <p className="muted">Produção, suspensões e uso das salas.</p>
          <div className="painel-num">{int(centro.dados?.realizadas)}</div>
          <div className="muted">cirurgias realizadas no mês · suspensão {pct(centro.dados?.taxa_suspensao)}</div>
        </Link>
        <Link to="/leitos" className="painel-link">
          <h3>Gestão de Leitos</h3>
          <p className="muted">Mapa, censo, impedimentos e saídas.</p>
          <div className="painel-num">{pct(li?.taxa_ocupacao)}</div>
          <div className="muted">ocupação · {int(li?.ocupados)} de {int(li?.operacionais)} leitos operacionais</div>
        </Link>
      </div>
      <section className="card">
        <header className="card-cab"><h2>Atualização dos dados</h2><span className="muted">Relatórios do SMSRio e do e-SUS importados no sistema</span></header>
        <div className="tabela-rolagem">
        <table className="tabela tabela-atualizacao">
          <thead><tr><th>Relatório</th><th>Importado em</th><th>Arquivo</th><th>Registros</th></tr></thead>
          <tbody>
            {Object.entries(NOMES).map(([k, nome]) => {
              const i = ultimas.dados?.[k];
              return (
                <tr key={k}>
                  <td data-rotulo="Relatório"><b>{nome}</b></td>
                  <td data-rotulo="Importado em"><span className="valor-atualizacao">{i ? <>{dataHora(i.concluido_em)} {desatualizado(i.concluido_em) && <span className="chip chip-alerta">há mais de 1 dia</span>}</> : <span className="chip chip-alerta">Nunca importado</span>}</span></td>
                  <td data-rotulo="Arquivo" className="muted col-arquivo" title={i?.arquivo_nome ?? undefined}><span>{i?.arquivo_nome ?? "—"}</span></td>
                  <td data-rotulo="Registros">{i ? int(i.linhas_lidas) : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      </section>
    </>
  );
}
