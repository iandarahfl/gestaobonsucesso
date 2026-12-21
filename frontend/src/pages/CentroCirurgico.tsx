import { useState } from "react";
import { api } from "../api";
import { GraficoBarras, GraficoRosca, objParaLista } from "../components/graficos";
import { Cabecalho } from "../components/Layout";
import { Abas, Barras, Campo, Card, Chip, Estado, Kpi, Multi, Paginador, baixarCsv } from "../components/ui";
import { data, dataHora, hojeISO, horas, inicioMesISO, int, pct } from "../fmt";
import { useApi } from "../hooks";

type Aba = "producao" | "salas" | "suspensoes" | "registros";

const tomStatus: Record<string, string> = { Realizada: "ok", Cancelada: "perigo", Atrasada: "alerta", Agendada: "info" };

export default function CentroCirurgico() {
  const [aba, setAba] = useState<Aba>("producao");
  const [f, setF] = useState({
    inicio: inicioMesISO(), fim: hojeISO(), especialidade: [] as string[], sala: [] as string[],
    status: [] as string[], tipo: [] as string[], complexidade: [] as string[], busca: "",
  });
  const [pagina, setPagina] = useState(1);
  const opcoes = useApi<any>("/centro/opcoes");
  const resumo = useApi<any>(aba !== "registros" ? "/centro/resumo" : null, f);
  const registros = useApi<any>(aba === "registros" ? "/centro/registros" : null, { ...f, pagina, por_pagina: 25 });
  const muda = (k: string, v: any) => { setF({ ...f, [k]: v }); setPagina(1); };
  const o = opcoes.dados ?? {};
  const r = resumo.dados;

  async function exportar() {
    const d = await api<any>("/centro/registros", { params: { ...f, pagina: 1, por_pagina: 200 } });
    let itens = d.itens;
    for (let p = 2; p <= d.paginas; p++) itens = itens.concat((await api<any>("/centro/registros", { params: { ...f, pagina: p, por_pagina: 200 } })).itens);
    baixarCsv(`centro-cirurgico-${f.inicio}-a-${f.fim}.csv`, itens);
  }

  return (
    <>
      <Cabecalho titulo="Centro Cirúrgico" sub={`${data(f.inicio)} a ${data(f.fim)}`}
        acoes={<><button onClick={() => window.print()}>Imprimir / PDF</button><button onClick={exportar}>Exportar CSV</button></>} />
      <Abas<Aba> abas={[["producao", "Produção"], ["salas", "Salas e agenda"], ["suspensoes", "Suspensões"], ["registros", "Registros"]]}
        ativa={aba} onChange={(a) => { setAba(a); setPagina(1); }} />
      <div className="filtros">
        <Campo rotulo="De"><input type="date" value={f.inicio} onChange={(e) => muda("inicio", e.target.value)} /></Campo>
        <Campo rotulo="Até"><input type="date" value={f.fim} onChange={(e) => muda("fim", e.target.value)} /></Campo>
        <Multi rotulo="Especialidade" opcoes={o.especialidade ?? []} valor={f.especialidade} onChange={(v) => muda("especialidade", v)} />
        <Multi rotulo="Sala" opcoes={o.sala ?? []} valor={f.sala} onChange={(v) => muda("sala", v)} />
        <Multi rotulo="Status" opcoes={o.status ?? []} valor={f.status} onChange={(v) => muda("status", v)} />
        <Multi rotulo="Tipo" opcoes={o.tipo ?? []} valor={f.tipo} onChange={(v) => muda("tipo", v)} />
        <Multi rotulo="Complexidade" opcoes={o.complexidade ?? []} valor={f.complexidade} onChange={(v) => muda("complexidade", v)} />
        <Campo rotulo="Paciente ou procedimento"><input value={f.busca} placeholder="Nome, prontuário, CNS…" onChange={(e) => muda("busca", e.target.value)} /></Campo>
      </div>

      {aba !== "registros" && (
        <Estado carregando={resumo.carregando} erro={resumo.erro} vazio={r && !Object.keys(r.status).length}>
          {r && (
            <>
              <div className="grade-kpi">
                <Kpi tom="destaque" rotulo="Realizadas" valor={int(r.realizadas)} variacao={r.realizadas_variacao} detalhe={`${int(r.emergencias)} de emergência`} />
                <Kpi rotulo="Programadas" valor={int(r.programadas)} detalhe="Eletivas no período" />
                <Kpi tom="perigo" rotulo="Suspensas" valor={int(r.suspensas)} variacao={r.suspensas_variacao} inverter />
                <Kpi tom="alerta" rotulo="Taxa de suspensão" valor={pct(r.taxa_suspensao)} detalhe="Suspensas ÷ programadas" />
                <Kpi rotulo="Tempo de sala utilizado" valor={horas(r.minutos_utilizados)} detalhe={`Duração média ${horas(r.duracao_media_min)}`} />
                <Kpi rotulo="Taxa de utilização" valor={pct(r.taxa_utilizacao)}
                  detalhe={r.minutos_disponiveis ? `${horas(r.minutos_disponiveis)} disponibilizadas` : "Cadastre a grade de horários das salas"} />
              </div>
              {r.pendentes_registro > 0 && (
                <div className="aviso aviso-alerta">
                  <b>{int(r.pendentes_registro)} cirurgias "Atrasadas"</b> ainda sem registro de realização ou cancelamento no SMSRio. Elas não entram nos indicadores até serem fechadas.
                </div>
              )}
            </>
          )}
          {r && aba === "producao" && (
            <div className="grade-2">
              <Card titulo="Produção diária" subtitulo="Realizadas e suspensas" className="largura-total">
                <GraficoBarras dados={r.por_dia} x="data" rotuloX={(v) => data(v).slice(0, 5)}
                  series={[{ chave: "realizadas", nome: "Realizadas" }, { chave: "suspensas", nome: "Suspensas", cor: "#C2453D" }]} />
              </Card>
              <Card titulo="Produção por especialidade" subtitulo="Clique para filtrar">
                <Barras itens={r.por_especialidade.map((e: any) => ({ rotulo: e.especialidade, valor: e.realizadas, onClick: () => muda("especialidade", [e.especialidade]) }))} />
              </Card>
              <Card titulo="Realizadas por porte" subtitulo="Pela duração em sala">
                <GraficoRosca dados={objParaLista(r.por_porte)} />
              </Card>
              <Card titulo="Realizadas por complexidade" subtitulo="Complexidade vinda da fila cirúrgica, quando há vínculo pelo CNS">
                <GraficoRosca dados={objParaLista(r.por_complexidade)} />
              </Card>
            </div>
          )}
          {r && aba === "salas" && (
            <div className="grade-2">
              <Card titulo="Uso por sala" className="largura-total" subtitulo={`Atraso médio da primeira cirurgia eletiva do dia (referência 07h00): ${int(r.atraso_medio_primeira_min)} min`}>
                <table className="tabela">
                  <thead><tr><th>Sala</th><th>Realizadas</th><th>Suspensas</th><th>Tempo em sala</th><th>Média por cirurgia</th></tr></thead>
                  <tbody>
                    {r.por_sala.map((s: any) => (
                      <tr key={s.sala}><td>{s.sala}</td><td>{int(s.realizadas)}</td><td>{int(s.suspensas)}</td><td>{horas(s.minutos)}</td>
                        <td>{s.realizadas ? horas(s.minutos / s.realizadas) : "—"}</td></tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </div>
          )}
          {r && aba === "suspensoes" && (
            <div className="grade-2">
              <Card titulo="Motivos de suspensão">
                <Barras itens={objParaLista(r.motivos_suspensao).map((x) => ({ rotulo: x.nome, valor: x.valor }))} />
              </Card>
              <Card titulo="Suspensões por especialidade">
                <Barras itens={r.por_especialidade.filter((e: any) => e.suspensas).sort((a: any, b: any) => b.suspensas - a.suspensas)
                  .map((e: any) => ({ rotulo: e.especialidade, valor: e.suspensas }))} />
              </Card>
            </div>
          )}
        </Estado>
      )}

      {aba === "registros" && (
        <Card titulo="Registros cirúrgicos">
          <Estado carregando={registros.carregando} erro={registros.erro}>
            {registros.dados && (
              <>
                <div className="tabela-rolagem">
                  <table className="tabela">
                    <thead><tr><th>Data</th><th>Sala</th><th>Especialidade</th><th>Paciente</th><th>Procedimento</th><th>Entrada</th><th>Saída</th><th>Duração</th><th>Status</th><th>Motivo</th></tr></thead>
                    <tbody>
                      {registros.dados.itens.map((c: any) => (
                        <tr key={c.id}>
                          <td>{data(c.data)}</td><td>{c.sala}</td><td>{c.especialidade ?? "—"}</td><td><b>{c.paciente}</b></td>
                          <td className="trunc" title={c.procedimento}>{c.procedimento}{c.lateralidade && c.lateralidade !== "Não se aplica" ? ` (${c.lateralidade})` : ""}</td>
                          <td>{dataHora(c.entrada_sala).slice(11)}</td><td>{c.saida_sala ? dataHora(c.saida_sala).slice(11) : "—"}</td>
                          <td>{horas(c.duracao_min)}</td><td><Chip tom={tomStatus[c.status] ?? "neutro"}>{c.status}</Chip></td>
                          <td className="trunc" title={c.justificativa ?? ""}>{c.justificativa ?? ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Paginador {...registros.dados} onChange={setPagina} />
              </>
            )}
          </Estado>
        </Card>
      )}
    </>
  );
}
