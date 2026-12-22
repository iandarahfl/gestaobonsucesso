import { Link } from "react-router-dom";
import { Cabecalho } from "../components/Layout";
import { dataHora, int, pct } from "../fmt";
import { useApi } from "../hooks";
import { inicioMesISO, hojeISO } from "../fmt";

const NOMES: Record<string, string> = {
  fila: "Fila cirúrgica",
  cirurgias: "Salas cirúrgicas",
  leitos_hospitalar: "Leitos hospitalares",
  leitos_emergencia: "Leitos da emergência",
  movimentacao: "Movimentação",
  internacoes: "Internações (e-SUS)",
};

export default function Inicio() {
  const fila = useApi<any>("/fila/resumo");
  const centro = useApi<any>("/centro/resumo", { inicio: inicioMesISO(), fim: hojeISO() });
  const leitos = useApi<any>("/leitos/mapa");
  const ultimas = useApi<Record<string, any>>("/importacoes/ultimas");
  const li = leitos.dados?.indicadores;

  return (
    <>
      <div className="faixa-inicio" style={{ backgroundImage: "url(/marca/banner.svg?v=2)" }} />
      <Cabecalho titulo="Visão geral" sub="Resumo dos três painéis com os dados da última importação." />
      <div className="grade-3">
        <Link to="/fila" className="painel-link">
          <h3>Fila Cirúrgica</h3>
          <p className="muted">Espera, especialidades, pacientes e saídas.</p>
          <div className="painel-num">{int(fila.dados?.total)}</div>
          <div className="muted">pacientes em fila · mediana de {int(fila.dados?.mediana_espera_dias)} dias</div>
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
        <header className="card-cab"><h2>Última atualização de cada relatório</h2></header>
        <table className="tabela">
          <thead><tr><th>Relatório</th><th>Importado em</th><th>Arquivo</th><th>Registros</th></tr></thead>
          <tbody>
            {Object.entries(NOMES).map(([k, nome]) => {
              const i = ultimas.dados?.[k];
              return (
                <tr key={k}>
                  <td>{nome}</td>
                  <td>{i ? dataHora(i.concluido_em) : <span className="chip chip-alerta">Nunca importado</span>}</td>
                  <td className="muted">{i?.arquivo_nome ?? "—"}</td>
                  <td>{i ? int(i.linhas_lidas) : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}
