import { useMemo, useState } from "react";
import { api, podeSapc } from "../api";
import { useAuth } from "../auth";
import { Cabecalho } from "../components/Layout";
import { Programacao } from "../components/Programacao";
import { ChecksSapc, FichaSapc, GRUPOS_SAPC, ROTULO_ESTADO, TOM_ESTADO } from "../components/Sapc";
import { Abas, Barras, Card, Chip, Estado, Kpi, Multi, Paginador, Th, abreviaEsp, baixarCsv } from "../components/ui";
import { DaraSeriesSummary, DaraSnapshot, requestDaraAction, summarizeChartSeries, useRegisterDaraSnapshot } from "../daraContext";
import { data, hojeISO, int, pct } from "../fmt";
import { useApi } from "../hooks";

type Aba = "visao" | "programacao" | "prontos" | "preparo" | "sem_inicio" | "exames" | "catalogo";

export default function Sapc() {
  const { usuario } = useAuth();
  const [aba, setAba] = useState<Aba>("visao");
  const [especialidade, setEspecialidade] = useState<string[]>([]);
  const [fichaId, setFichaId] = useState<number | null>(null);
  const [versao, setVersao] = useState(0);
  const opcoes = useApi<any>("/fila/opcoes");
  const podeMarcar = podeSapc(usuario?.perfil);
  const abas: [Aba, string][] = [["visao", "Visão geral"], ["programacao", "Programação"], ["prontos", "Prontos para operar"], ["preparo", "Em preparo"],
    ["sem_inicio", "Sem início"], ["exames", "Controle de exames"]];
  if (usuario?.perfil === "superadmin") abas.push(["catalogo", "Catálogo"]);

  return (
    <>
      <Cabecalho
        titulo="SAPC"
        sub="Serviço de Acompanhamento de Pacientes Cirúrgicos: prontidão dos pacientes em fila, programação de internação e conferência com o e-SUS."
        acoes={
          <button
            type="button"
            className="dara-atalho sem-imprimir"
            onClick={() =>
              requestDaraAction({
                question: "Faça um diagnóstico da prontidão cirúrgica no SAPC, destacando gargalos em pendências, exames pendentes e itens vencidos.",
                mode: "diagnostico",
                openDrawer: true,
              })
            }
          >
            Diagnóstico Dara
          </button>
        }
      />
      <Abas<Aba> abas={abas} ativa={aba} onChange={setAba} />
      {aba !== "catalogo" && aba !== "programacao" && (
        <div className="filtros-linha">
          <Multi rotulo="Especialidade" opcoes={opcoes.dados?.especialidade ?? []} valor={especialidade} onChange={setEspecialidade} />
          {especialidade.length > 0 && <button className="link" onClick={() => setEspecialidade([])}>Limpar filtro</button>}
        </div>
      )}
      {aba === "visao" && <Visao especialidade={especialidade} versao={versao} irPara={setAba} />}
      {(aba === "prontos" || aba === "preparo" || aba === "sem_inicio") && (
        <ListaPacientes lista={aba} especialidade={especialidade} versao={versao} onAbrir={setFichaId} />
      )}
      {aba === "exames" && <ControleExames especialidade={especialidade} versao={versao} podeMarcar={podeMarcar} onAbrir={setFichaId} onMudou={() => setVersao((v) => v + 1)} />}
      {aba === "catalogo" && <Catalogo />}
      {aba === "programacao" && <Programacao podeConferir={podeMarcar} />}
      <FichaSapc id={fichaId} onFechar={() => setFichaId(null)} podeMarcar={podeMarcar} onMudou={() => setVersao((v) => v + 1)} />
    </>
  );
}

function Visao({ especialidade, versao, irPara }: { especialidade: string[]; versao: number; irPara: (a: Aba) => void }) {
  const r = useApi<any>("/sapc/resumo", { especialidade, v: versao });
  const d = r.dados;

  const daraSnapshot = useMemo<DaraSnapshot | null>(() => {
    if (!d) return null;
    const seriesSummary: DaraSeriesSummary[] = [];
    if (Array.isArray(d.pendencias) && d.pendencias.length > 0) {
      seriesSummary.push(
        summarizeChartSeries("Pendências por item", "barras", d.pendencias, "rotulo", [
          { key: "pacientes", name: "Pacientes pendentes" },
        ]),
      );
    }
    if (Array.isArray(d.exames_pendentes) && d.exames_pendentes.length > 0) {
      seriesSummary.push(
        summarizeChartSeries("Exames pendentes por tipo", "barras", d.exames_pendentes, "exame", [
          { key: "pacientes", name: "Pacientes" },
        ]),
      );
    }
    if (Array.isArray(d.especialidades) && d.especialidades.length > 0) {
      seriesSummary.push(
        summarizeChartSeries("Prontidão por especialidade", "tabela_agregada", d.especialidades, "especialidade", [
          { key: "prontos", name: "Prontos" },
          { key: "em_preparo", name: "Em preparo" },
          { key: "sem_inicio", name: "Sem início" },
        ]),
      );
    }
    const filters: Record<string, string | number | boolean | string[]> = {};
    if (especialidade.length > 0) filters.especialidade = especialidade;
    return {
      route: "/sapc",
      screenTitle: "SAPC — Prontidão Cirúrgica",
      tab: "visao",
      filters,
      kpis: [
        { label: "Pacientes em fila", value: d.em_fila ?? null },
        { label: "Prontos para operar", value: d.prontos ?? null, status: "ok" },
        { label: "Percentual prontos", value: d.pct_prontos ?? null, unit: "%" },
        { label: "Em preparo", value: d.em_preparo ?? null, status: "alerta" },
        { label: "Sem início", value: d.sem_inicio ?? null },
        { label: "Itens vencidos", value: d.itens_vencidos ?? null, status: d.itens_vencidos > 0 ? "perigo" : "ok" },
        { label: "Itens vencendo", value: d.itens_vencendo ?? null, status: d.itens_vencendo > 0 ? "alerta" : "ok" },
        { label: "Mediana até ficar pronto", value: d.mediana_dias_ate_pronto ?? null, unit: "dias" },
      ],
      seriesSummary,
      updatedAt: new Date().toISOString(),
    };
  }, [d, especialidade]);

  useRegisterDaraSnapshot(daraSnapshot);
  return (
    <Estado carregando={r.carregando && !d} erro={r.erro}>
      {d && (
        <>
          <div className="grade-kpi grade-kpi-fila">
            <Kpi tom="hero" rotulo="Prontos para operar" valor={int(d.prontos)} detalhe={`${pct(d.pct_prontos)} dos ${int(d.em_fila)} pacientes em fila`}
              info="Pacientes em fila com risco cirúrgico, exames e consultas pré-operatórias concluídos e dentro da validade." acao={{ texto: "Ver lista", onClick: () => irPara("prontos") }} />
            <Kpi tom="alerta" rotulo="Em preparo" valor={int(d.em_preparo)} detalhe="Com algum item registrado, mas não todos" acao={{ texto: "Ver lista", onClick: () => irPara("preparo") }} />
            <Kpi rotulo="Sem início" valor={int(d.sem_inicio)} detalhe="Nenhum item registrado pelo SAPC" acao={{ texto: "Ver lista", onClick: () => irPara("sem_inicio") }} />
            <Kpi tom={d.itens_vencidos ? "perigo" : d.itens_vencendo ? "alerta" : "padrao"} rotulo="Validade" valor={int(d.itens_vencendo + d.itens_vencidos)}
              detalhe={`${int(d.itens_vencidos)} vencidos · ${int(d.itens_vencendo)} vencem em até ${d.aviso_dias} dias`}
              info="Itens realizados cuja validade (90 a 180 dias) já venceu ou vence nos próximos dias. Item vencido volta a ficar pendente." />
            <Kpi rotulo="Tempo até ficar pronto" valor={d.mediana_dias_ate_pronto === null ? "—" : <>{int(d.mediana_dias_ate_pronto)} <small>dias</small></>}
              detalhe="Mediana, da entrada na fila ao último item concluído" />
          </div>
          <div className="grade-2">
            <Card titulo="Pendências por item" subtitulo="Pacientes em fila sem o item concluído">
              <Barras itens={d.pendencias.map((p: any) => ({ rotulo: p.rotulo, valor: p.pacientes, tom: "alerta" }))} />
            </Card>
            <Card titulo="Exames pendentes por tipo" subtitulo="Exames incluídos e ainda não realizados (ou vencidos)" acoes={<button className="link" onClick={() => irPara("exames")}>Controle de exames ↗</button>}>
              {d.exames_pendentes.length ? <Barras itens={d.exames_pendentes.map((e: any) => ({ rotulo: e.exame, valor: e.pacientes }))} /> : <p className="muted">Nenhum exame pendente.</p>}
            </Card>
          </div>
          <Card titulo="Prontidão por especialidade" acoes={<button onClick={() => baixarCsv("sapc-especialidades.csv", d.especialidades)}>Exportar CSV</button>}>
            <div className="tabela-rolagem">
              <table className="tabela">
                <thead><tr><th>Especialidade</th><th className="num">Em fila</th><th className="num">Prontos</th><th className="num">Em preparo</th><th className="num">Sem início</th><th>% prontos</th></tr></thead>
                <tbody>
                  {d.especialidades.map((e: any) => (
                    <tr key={e.especialidade}>
                      <td>{e.especialidade}</td><td className="num">{int(e.total)}</td><td className="num"><b>{int(e.prontos)}</b></td>
                      <td className="num">{int(e.em_preparo)}</td><td className="num">{int(e.sem_inicio)}</td>
                      <td><span className="barra-pct"><span style={{ width: `${e.pct_prontos}%` }} /></span> {pct(e.pct_prontos)}</td>
                    </tr>
                  ))}
                  {d.especialidades.length === 0 && <tr><td colSpan={6} className="vazio">Nenhum paciente em fila.</td></tr>}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </Estado>
  );
}

const TITULOS: Record<string, string> = {
  prontos: "Pacientes prontos para operar",
  preparo: "Pacientes em preparo",
  sem_inicio: "Pacientes sem início",
};
const INFO_LISTA: Record<string, string> = {
  prontos: "Risco cirúrgico, exames e consultas pré-operatórias concluídos e dentro da validade. O paciente continua aqui até sair da fila no SMSRio.",
  preparo: "Pacientes com algum item registrado, mas ainda sem os três checks completos. A coluna Falta mostra o que está pendente.",
  sem_inicio: "Pacientes em fila sem nenhum item registrado pelo SAPC.",
};

function ListaPacientes({ lista, especialidade, versao, onAbrir }: { lista: string; especialidade: string[]; versao: number; onAbrir: (id: number) => void }) {
  const [busca, setBusca] = useState("");
  const [alerta, setAlerta] = useState(false);
  const [pagina, setPagina] = useState(1);
  const [porPagina, setPorPagina] = useState(25);
  const [ordem, setOrdem] = useState({ campo: lista === "prontos" ? "pronto_desde" : "ordem", desc: false });
  const params = { lista, especialidade, busca, alerta: alerta || undefined, ordenar: ordem.campo, desc: ordem.desc, v: versao };
  const r = useApi<any>("/sapc/pacientes", { ...params, pagina, por_pagina: porPagina });
  const ordenarPor = (c: string) => setOrdem((o) => ({ campo: c, desc: o.campo === c ? !o.desc : false }));
  async function exportar() {
    const t = await api<any>("/sapc/pacientes", { params: { ...params, pagina: 1, por_pagina: 10000 } });
    baixarCsv(`sapc-${lista}-${hojeISO()}.csv`, t.itens.map((p: any) => ({
      posicao: p.ordem, paciente: p.nome, prontuario: p.prontuario, especialidade: p.especialidade, procedimento: p.procedimento,
      entrada: p.data_entrada, espera_dias: p.espera_dias, pronto_desde: p.pronto_desde, falta: p.faltam.join(", "),
      vencendo: p.vencendo.join(", "), vencidos: p.vencidos.join(", "),
    })));
  }
  return (
    <Card titulo={TITULOS[lista]} info={INFO_LISTA[lista]} subtitulo={r.dados ? `${int(r.dados.total)} pacientes` : undefined}
      acoes={<button onClick={exportar} disabled={!r.dados?.total}>Exportar CSV</button>}>
      <div className="filtros-linha">
        <input className="busca" placeholder="Buscar nome, prontuário, CNS ou procedimento" value={busca} onChange={(e) => { setBusca(e.target.value); setPagina(1); }} />
        <label className="check-linha"><input type="checkbox" checked={alerta} onChange={(e) => { setAlerta(e.target.checked); setPagina(1); }} /> Só com item vencido ou vencendo</label>
      </div>
      <Estado carregando={r.carregando && !r.dados} erro={r.erro}>
        {r.dados && (
          <>
            <div className="tabela-rolagem">
              <table className="tabela lista-fila">
                <thead><tr>
                  <Th campo="ordem" ordem={ordem} onClick={ordenarPor}>Posição</Th>
                  <th>Paciente</th>
                  <Th campo="especialidade" ordem={ordem} onClick={ordenarPor}>Especialidade</Th>
                  <th>Procedimento</th>
                  <Th campo="espera" ordem={ordem} onClick={ordenarPor}>Espera</Th>
                  {GRUPOS_SAPC.map(([k, curto]) => <th key={k} className="col-check">{curto}</th>)}
                  {lista === "prontos"
                    ? <Th campo="pronto_desde" ordem={ordem} onClick={ordenarPor} info="Data do último item concluído.">Pronto desde</Th>
                    : <Th campo="faltam" ordem={ordem} onClick={ordenarPor}>Falta</Th>}
                </tr></thead>
                <tbody>
                  {r.dados.itens.map((p: any) => (
                    <tr key={p.id} className={`linha-paciente ${p.judicializada ? "judicial" : ""}`} onClick={() => onAbrir(p.id)} title="Abrir prontidão do paciente">
                      <td className="num">{p.ordem ?? "—"}</td>
                      <td><b>{p.nome}</b>{p.judicializada && <Chip tom="perigo">Judicial</Chip>}{p.prontuario && <div className="muted mono">{p.prontuario}</div>}</td>
                      <td className="sem-quebra" title={p.especialidade}>{abreviaEsp(p.especialidade)}</td>
                      <td className="trunc" title={p.procedimento}>{p.procedimento}</td>
                      <td><Chip tom={p.espera_dias > 365 ? "perigo" : p.espera_dias > 180 ? "alerta" : "neutro"}>{int(p.espera_dias)} d</Chip></td>
                      <ChecksSapc s={p} onAbrir={() => onAbrir(p.id)} />
                      <td>
                        {lista === "prontos"
                          ? <>{data(p.pronto_desde)} <span className="muted">({int(p.dias_pronto)} d)</span></>
                          : <span className="muted">{p.faltam.join(", ") || "—"}</span>}
                        {p.vencidos.length > 0 && <div><Chip tom="perigo">Vencido: {p.vencidos.join(", ")}</Chip></div>}
                        {p.vencendo.length > 0 && <div><Chip tom="alerta">Vence logo: {p.vencendo.join(", ")}</Chip></div>}
                      </td>
                    </tr>
                  ))}
                  {r.dados.itens.length === 0 && <tr><td colSpan={9} className="vazio">Nenhum paciente nesta lista.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="rodape-lista">
              <label className="muted">Linhas por página{" "}
                <select value={porPagina} onChange={(e) => { setPorPagina(Number(e.target.value)); setPagina(1); }}>
                  {[25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
              <Paginador {...r.dados} onChange={setPagina} />
            </div>
          </>
        )}
      </Estado>
    </Card>
  );
}

const ESTADOS_FILTRO = ["pendente", "agendado", "vencido", "vencendo", "realizado", "nao_se_aplica"];

function ControleExames({ especialidade, versao, podeMarcar, onAbrir, onMudou }: {
  especialidade: string[]; versao: number; podeMarcar: boolean; onAbrir: (id: number) => void; onMudou: () => void;
}) {
  const [estados, setEstados] = useState<string[]>(["pendente", "agendado", "vencido"]);
  const [exames, setExames] = useState<string[]>([]);
  const [busca, setBusca] = useState("");
  const [pagina, setPagina] = useState(1);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [dataLote, setDataLote] = useState(hojeISO());
  const [validade, setValidade] = useState(180);
  const [erro, setErro] = useState<string | null>(null);
  const cat = useApi<any>("/sapc/catalogo");
  const catExames = (cat.dados?.itens ?? []).filter((c: any) => c.grupo === "exame");
  const exameIds = catExames.filter((c: any) => exames.includes(c.nome)).map((c: any) => c.id);
  const r = useApi<any>("/sapc/exames", { situacao: estados, exame: exameIds, especialidade, busca, pagina, por_pagina: 50, v: versao });
  const chave = (x: any) => `${x.fila_id}:${x.catalogo_id}`;
  const alternar = (k: string) => setSel((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  async function marcarLote() {
    setErro(null);
    try {
      await api("/sapc/exames/lote", { method: "POST", body: JSON.stringify({
        itens: [...sel].map((k) => k.split(":").map(Number)), situacao: "realizado", data: dataLote, validade_dias: validade,
      }) });
      setSel(new Set());
      onMudou();
    } catch (e: any) {
      setErro(e.message);
    }
  }
  const visiveis = r.dados?.itens ?? [];
  const todosMarcados = visiveis.length > 0 && visiveis.every((x: any) => sel.has(chave(x)));
  return (
    <Card titulo="Controle de exames" info="Exames incluídos para os pacientes em fila. Marque vários e registre como realizados de uma vez; para agendar ou editar um exame, abra o paciente."
      subtitulo={r.dados ? Object.entries(r.dados.contagem).map(([k, v]) => `${ROTULO_ESTADO[k]}: ${int(v as number)}`).join(" · ") : undefined}>
      <div className="filtros-linha">
        <Multi rotulo="Situação" opcoes={ESTADOS_FILTRO.map((e) => ROTULO_ESTADO[e])} valor={estados.map((e) => ROTULO_ESTADO[e])}
          onChange={(v) => { setEstados(ESTADOS_FILTRO.filter((e) => v.includes(ROTULO_ESTADO[e]))); setPagina(1); }} />
        <Multi rotulo="Exame" opcoes={catExames.map((c: any) => c.nome)} valor={exames} onChange={(v) => { setExames(v); setPagina(1); }} />
        <input className="busca" placeholder="Buscar paciente ou procedimento" value={busca} onChange={(e) => { setBusca(e.target.value); setPagina(1); }} />
      </div>
      {podeMarcar && sel.size > 0 && (
        <div className="barra-lote">
          <b>{sel.size} selecionado(s)</b>
          <label>Realizado em <input type="date" value={dataLote} max={hojeISO()} onChange={(e) => setDataLote(e.target.value)} /></label>
          <label>Validade <select value={validade} onChange={(e) => setValidade(Number(e.target.value))}>{[90, 120, 150, 180].map((v) => <option key={v} value={v}>{v} dias</option>)}</select></label>
          <button className="primario" onClick={marcarLote}>✓ Marcar como realizados</button>
          <button className="link" onClick={() => setSel(new Set())}>Limpar seleção</button>
        </div>
      )}
      {erro && <div className="aviso aviso-erro">{erro}</div>}
      <Estado carregando={r.carregando && !r.dados} erro={r.erro}>
        {r.dados && (
          <>
            <div className="tabela-rolagem">
              <table className="tabela">
                <thead><tr>
                  {podeMarcar && <th className="col-check"><input type="checkbox" aria-label="Selecionar todos" checked={todosMarcados}
                    onChange={() => setSel((s) => { const n = new Set(s); visiveis.forEach((x: any) => todosMarcados ? n.delete(chave(x)) : n.add(chave(x))); return n; })} /></th>}
                  <th>Exame</th><th>Situação</th><th>Data</th><th>Paciente</th><th>Especialidade</th><th>Procedimento</th><th>Observação</th>
                </tr></thead>
                <tbody>
                  {visiveis.map((x: any) => (
                    <tr key={chave(x)} className="linha-paciente" onClick={() => onAbrir(x.fila_id)} title="Abrir prontidão do paciente">
                      {podeMarcar && <td className="col-check" onClick={(e) => e.stopPropagation()}>
                        {!["realizado", "vencendo", "nao_se_aplica"].includes(x.estado) && <input type="checkbox" checked={sel.has(chave(x))} onChange={() => alternar(chave(x))} aria-label="Selecionar" />}
                      </td>}
                      <td><b>{x.exame}</b></td>
                      <td><Chip tom={TOM_ESTADO[x.estado]}>{ROTULO_ESTADO[x.estado]}</Chip></td>
                      <td className="sem-quebra">{x.estado === "agendado" ? data(x.data_agendada) : x.data_realizacao ? `${data(x.data_realizacao)} → ${data(x.vence_em)}` : "—"}</td>
                      <td>{x.nome}{x.prontuario && <div className="muted mono">{x.prontuario}</div>}</td>
                      <td className="sem-quebra">{abreviaEsp(x.especialidade)}</td>
                      <td className="trunc" title={x.procedimento}>{x.procedimento}</td>
                      <td className="muted">{x.observacao ?? ""}</td>
                    </tr>
                  ))}
                  {visiveis.length === 0 && <tr><td colSpan={8} className="vazio">Nenhum exame com estes filtros. Os exames entram pela ficha de cada paciente.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="rodape-lista"><span /><Paginador {...r.dados} onChange={setPagina} /></div>
          </>
        )}
      </Estado>
    </Card>
  );
}

function Catalogo() {
  const cat = useApi<any>("/sapc/catalogo");
  const [novo, setNovo] = useState({ grupo: "exame", nome: "", validade_dias: 180 });
  const [erro, setErro] = useState<string | null>(null);
  async function enviar(caminho: string, metodo: string, corpo: any) {
    setErro(null);
    try {
      await api(caminho, { method: metodo, body: JSON.stringify(corpo) });
      cat.recarregar();
      return true;
    } catch (e: any) {
      setErro(e.message);
      return false;
    }
  }
  const itens = cat.dados?.itens ?? [];
  return (
    <div className="grade-2">
      <Card titulo="Itens acompanhados pelo SAPC" info="Risco cirúrgico e consultas ativos valem para todos os pacientes. Exames são incluídos paciente a paciente. Desativar um item o tira das próximas marcações sem apagar o histórico.">
        <Estado carregando={cat.carregando && !cat.dados} erro={cat.erro}>
          {GRUPOS_SAPC.map(([g, , rotulo]) => (
            <div key={g} className="catalogo-grupo">
              <h4>{rotulo}</h4>
              <table className="tabela tabela-compacta">
                <thead><tr><th>Nome</th><th>Validade padrão</th><th>Ordem</th><th>Ativo</th></tr></thead>
                <tbody>
                  {itens.filter((c: any) => c.grupo === g).map((c: any) => (
                    <LinhaCatalogo key={c.id} item={c} validades={cat.dados.validades} onSalvar={(v) => enviar(`/sapc/catalogo/${c.id}`, "PUT", { ...c, ...v })} />
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </Estado>
      </Card>
      <Card titulo="Incluir item">
        <label className="campo-form">Grupo
          <select value={novo.grupo} onChange={(e) => setNovo({ ...novo, grupo: e.target.value })}>
            {GRUPOS_SAPC.map(([g, , r]) => <option key={g} value={g}>{r}</option>)}
          </select>
        </label>
        <label className="campo-form">Nome<input value={novo.nome} maxLength={80} onChange={(e) => setNovo({ ...novo, nome: e.target.value })} placeholder="Ex.: Ecocardiograma" /></label>
        <label className="campo-form">Validade padrão
          <select value={novo.validade_dias} onChange={(e) => setNovo({ ...novo, validade_dias: Number(e.target.value) })}>
            {[90, 120, 150, 180].map((v) => <option key={v} value={v}>{v} dias</option>)}
          </select>
        </label>
        {erro && <div className="aviso aviso-erro">{erro}</div>}
        <button className="primario" disabled={!novo.nome.trim()} onClick={async () => {
          if (await enviar("/sapc/catalogo", "POST", { ...novo, ordem: itens.filter((c: any) => c.grupo === novo.grupo).length + 1 })) setNovo({ ...novo, nome: "" });
        }}>Incluir</button>
      </Card>
    </div>
  );
}

function LinhaCatalogo({ item, validades, onSalvar }: { item: any; validades: number[]; onSalvar: (v: any) => Promise<boolean> }) {
  const [nome, setNome] = useState(item.nome);
  return (
    <tr className={item.ativo ? "" : "inativo"}>
      <td><input value={nome} maxLength={80} onChange={(e) => setNome(e.target.value)} onBlur={() => nome.trim() && nome !== item.nome && onSalvar({ nome })} /></td>
      <td><select value={item.validade_dias} onChange={(e) => onSalvar({ validade_dias: Number(e.target.value) })}>{validades.map((v) => <option key={v} value={v}>{v} dias</option>)}</select></td>
      <td><input type="number" className="num-curto" value={item.ordem} onChange={(e) => onSalvar({ ordem: Number(e.target.value) })} /></td>
      <td><input type="checkbox" checked={item.ativo} onChange={(e) => onSalvar({ ativo: e.target.checked })} aria-label="Ativo" /></td>
    </tr>
  );
}
