import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { data, dataHora, hojeISO, int, pct } from "../fmt";
import { useApi } from "../hooks";
import { CheckSapc, GRUPOS_SAPC } from "./Sapc";
import { Abas, Barras, Card, Chip, Detalhe, Estado, Gaveta, Kpi } from "./ui";

type Sub = "dia" | "conferir" | "mes";

export const ROTULO_DESFECHO: Record<string, string> = {
  aguardando: "Aguardando", sem_esus: "Sem e-SUS do dia", internou: "Internou", leito_virtual: "Leito virtual",
  nao_internou: "Não internou", cancelada: "Cancelada",
};
const TOM_DESFECHO: Record<string, string> = {
  aguardando: "info", sem_esus: "neutro", internou: "ok", leito_virtual: "info", nao_internou: "perigo", cancelada: "neutro",
};
const ROTULO_PEND: Record<string, string> = {
  diverge_controle: "Sistema e controle discordam", leito_diferente: "Outro leito", fora_programacao: "Fora da programação",
  sem_motivo: "Sem motivo", documentos: "Documento pendente",
};
const TIPOS: [string, string][] = [["", "Todos"], ["eletiva", "Eletivas"], ["tratamento_clinico", "Tratamento clínico"], ["emergencia", "Emergência"]];

const somaDias = (iso: string, n: number) => {
  const d = new Date(iso + "T12:00:00");
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString("sv-SE");
};

/** Aba Programação do SAPC: programação do dia, lista a conferir e resumo do mês. */
export function Programacao({ podeConferir }: { podeConferir: boolean }) {
  const [sub, setSub] = useState<Sub>("dia");
  const [dia, setDia] = useState<string | null>(null);
  const [mesSel, setMesSel] = useState(hojeISO().slice(0, 7));
  const [abertoId, setAbertoId] = useState<any | null>(null);
  const [versao, setVersao] = useState(0);
  const meta = useApi<any>("/sapc/programacao/meta", { v: versao });

  // abre no dia de hoje, ou no último dia programado se hoje ainda não tem programação
  useEffect(() => {
    if (dia || !meta.dados) return;
    const hoje = hojeISO();
    const ult = meta.dados.ultima_data as string | null;
    setDia(ult && ult < hoje ? ult : hoje);
  }, [meta.dados, dia]);

  const mudou = () => setVersao((v) => v + 1);
  return (
    <>
      <div className="prog-topo">
        <Abas<Sub> abas={[["dia", "Programação do dia"], ["conferir", "A conferir"], ["mes", "Resumo do mês"]]} ativa={sub} onChange={setSub} />
        <Importar podeImportar={podeConferir} meta={meta.dados} onImportou={mudou} />
      </div>
      {sub === "dia" && dia && <Dia dia={dia} setDia={setDia} versao={versao} onAbrir={setAbertoId} />}
      {sub === "conferir" && <AConferir mes={mesSel} setMes={setMesSel} versao={versao} onAbrir={setAbertoId} />}
      {sub === "mes" && <ResumoMes mes={mesSel} setMes={setMesSel} versao={versao} irConferir={() => setSub("conferir")} />}
      <GavetaConferencia item={abertoId} podeConferir={podeConferir} motivos={meta.dados?.motivos ?? []}
        onFechar={() => setAbertoId(null)} onSalvou={(x) => { setAbertoId(x); mudou(); }} />
    </>
  );
}

function Importar({ podeImportar, meta, onImportou }: { podeImportar: boolean; meta: any; onImportou: () => void }) {
  const entrada = useRef<HTMLInputElement>(null);
  const [enviando, setEnviando] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<{ ok: boolean; texto: string }[]>([]);
  async function enviar(arquivos: FileList | null) {
    if (!arquivos?.length) return;
    const out: { ok: boolean; texto: string }[] = [];
    for (const arq of Array.from(arquivos)) {
      setEnviando(arq.name);
      const fd = new FormData();
      fd.append("arquivo", arq);
      try {
        const r = await api<any>("/importacoes", { method: "POST", body: fd });
        out.push({ ok: true, texto: `${arq.name}: ${int(r.inseridas)} novos, ${int(r.atualizadas)} atualizados${r.removidas ? `, ${int(r.removidas)} retirados` : ""}. ${r.mensagem ?? ""}` });
      } catch (e: any) {
        out.push({ ok: false, texto: `${arq.name}: ${e.message}` });
      }
    }
    setEnviando(null);
    setMsgs(out);
    onImportou();
    if (entrada.current) entrada.current.value = "";
  }
  const u = meta?.ultimas ?? {};
  const linha = (rot: string, x: any) => (
    <span>{rot}: {x ? <>{data(x.inicio)} a {data(x.fim)} <span className="muted">· enviado {dataHora(x.em)}</span></> : <span className="muted">nunca enviado</span>}</span>
  );
  return (
    <div className="prog-importar">
      <div className="prog-fontes">
        {linha("Programação", u.programacao)}
        {linha("Controle", u.controle_eletivas)}
        {linha("e-SUS internação", u.internacoes)}
      </div>
      {podeImportar && (
        <label className={`botao primario ${enviando ? "ocupado" : ""}`} title="Planilha de programação do mês (.xlsx baixado do Google) ou o Controle de transferências com a aba Internações eletivas">
          {enviando ? `Enviando ${enviando}…` : "Enviar planilha"}
          <input ref={entrada} type="file" multiple accept=".xlsx" hidden onChange={(e) => enviar(e.target.files)} disabled={!!enviando} />
        </label>
      )}
      {msgs.map((m, i) => <div key={i} className={`aviso ${m.ok ? "aviso-ok" : "aviso-erro"} prog-msg`}>{m.texto}</div>)}
    </div>
  );
}

function Dia({ dia, setDia, versao, onAbrir }: { dia: string; setDia: (d: string) => void; versao: number; onAbrir: (x: any) => void }) {
  const [tipo, setTipo] = useState("");
  const r = useApi<any>("/sapc/programacao/dia", { data: dia, tipo: tipo || undefined, v: versao });
  const d = r.dados;
  const dias: string[] = (d?.dias ?? []).map((x: any) => x.data);
  const anterior = [...dias].reverse().find((x) => x < dia);
  const proximo = dias.find((x) => x > dia);
  const des = d?.desfechos ?? {};
  const total = d?.itens.filter((x: any) => !x.cancelada).length ?? 0;
  return (
    <>
      <div className="filtros-linha prog-dia-nav">
        <button onClick={() => setDia(anterior ?? somaDias(dia, -1))} title="Dia programado anterior">‹</button>
        <input type="date" value={dia} onChange={(e) => e.target.value && setDia(e.target.value)} />
        <button onClick={() => setDia(proximo ?? somaDias(dia, 1))} title="Próximo dia programado">›</button>
        <button className="link" onClick={() => setDia(hojeISO())}>Hoje</button>
        <div className="prog-tipos">
          {TIPOS.map(([k, rot]) => (
            <button key={k} className={`pilula ${tipo === k ? "ativa" : ""}`} onClick={() => setTipo(k)}>
              {rot}{d && <small>{k ? d.por_tipo[k] ?? 0 : Object.values<number>(d.por_tipo).reduce((a, b) => a + b, 0)}</small>}
            </button>
          ))}
        </div>
      </div>
      <Estado carregando={r.carregando && !d} erro={r.erro}>
        {d && (
          <>
            <div className="grade-kpi prog-kpis">
              <Kpi tom="hero" rotulo={`Programados em ${data(dia)}`} valor={int(total)} detalhe={des.cancelada ? `${int(des.cancelada)} cancelada(s) fora da conta` : "Sem cancelamentos"} />
              <Kpi tom="ok" rotulo="Internaram" valor={int(des.internou ?? 0)} detalhe="Encontrados no e-SUS em leito" />
              <Kpi tom="info" rotulo="Leito virtual" valor={int(des.leito_virtual ?? 0)} detalhe="Unidade ZZZ no e-SUS" />
              <Kpi tom={des.nao_internou ? "perigo" : "padrao"} rotulo="Não internaram" valor={int(des.nao_internou ?? 0)} detalhe="Sem internação até 3 dias depois" />
              <Kpi rotulo="Aguardando" valor={int((des.aguardando ?? 0) + (des.sem_esus ?? 0))} detalhe="Janela aberta ou e-SUS ainda não enviado"
                info="O sistema procura a internação do mesmo prontuário entre 1 dia antes e 3 dias depois da data programada." />
            </div>
            <Card titulo="Pacientes programados" subtitulo="Clique no paciente para ver a conferência">
              <div className="tabela-rolagem">
                <table className="tabela lista-prog">
                  <thead><tr>
                    <th>Paciente</th><th>Regulação</th><th>Clínica · procedimento</th><th>Mapa cirúrgico</th>
                    <th>Leito prog. → real</th><th title="Risco cirúrgico, exames e consultas PO do SAPC">Prontidão</th><th>Desfecho · alertas</th>
                  </tr></thead>
                  <tbody>
                    {d.itens.map((x: any) => (
                      <tr key={x.id} className={`linha-paciente ${x.cancelada ? "cancelada" : ""}`} onClick={() => onAbrir(x)}>
                        <td className="col-paciente">
                          <b className="nome-paciente" title={x.nome}>{x.nome ?? "—"}</b>
                          <span className="sub-paciente">{x.sexo && <span className={`etiqueta sexo-${x.sexo[0]}`}>{x.sexo[0] === "M" ? "H" : "M"}</span>}{x.idade}{x.prontuario && <span className="muted">· {x.prontuario}</span>}{x.perfil && !x.perfil.startsWith("ADULTO") && <Chip tom="info">{x.perfil}</Chip>}</span>
                        </td>
                        <td className="sem-quebra">{x.regulacao}{x.posicao_fila ? <small className="muted"> · {x.posicao_fila}º</small> : null}</td>
                        <td className="col-clinproc" title={`${x.clinica ?? ""} · ${x.procedimento ?? ""}`}><span className="muted">{x.clinica}</span><span>{x.procedimento}</span></td>
                        <td className="sem-quebra">{data(x.data_cirurgia)}</td>
                        <td className="sem-quebra">{x.nao_necessita_leito ? <Chip>Sem leito</Chip> : x.leito_programado ?? <span className="muted" title={x.leito_texto ?? ""}>{(x.leito_texto ?? "—").slice(0, 12)}</span>}
                          {(x.leito_real || x.data_internacao) && <> → <b className={x.leito_real && x.leito_programado && x.leito_real !== x.leito_programado ? "texto-perigo" : ""}>{x.leito_real ?? "virtual"}</b></>}</td>
                        <td className="sem-quebra">{x.sapc ? GRUPOS_SAPC.map(([k]) => <CheckSapc key={k} g={x.sapc.grupos[k]} />) : <span className="muted" title="Paciente não encontrado na Fila Cirúrgica pelo prontuário">—</span>}</td>
                        <td><Chip tom={TOM_DESFECHO[x.desfecho]}>{ROTULO_DESFECHO[x.desfecho]}</Chip>{x.desfecho_manual && <small className="muted"> manual</small>}
                          <div className="prog-alertas">
                          {x.pendencias.map((p: string) => <Chip key={p} tom={p === "documentos" || p === "sem_motivo" ? "alerta" : "perigo"}>{ROTULO_PEND[p]}</Chip>)}
                          {x.outras_datas.length > 0 && <Chip tom="info">Também em {x.outras_datas.map((o: string) => data(o).slice(0, 5)).join(", ")}</Chip>}
                          </div>
                        </td>
                      </tr>
                    ))}
                    {d.itens.length === 0 && <tr><td colSpan={7} className="vazio">Nenhum paciente programado neste dia.</td></tr>}
                  </tbody>
                </table>
              </div>
              {d.quantitativo.length > 0 && (
                <div className="prog-quant">
                  <b>Quantitativo</b>
                  {d.quantitativo.map((q: any) => <span key={q.perfil + q.sexo}>{q.perfil} {q.sexo.toLowerCase()}: <b>{q.pacientes}</b></span>)}
                </div>
              )}
            </Card>
          </>
        )}
      </Estado>
    </>
  );
}

function SeletorMes({ mes, setMes }: { mes: string; setMes: (m: string) => void }) {
  return <label className="campo"><span>Mês</span><input type="month" value={mes} onChange={(e) => e.target.value && setMes(e.target.value)} /></label>;
}

function AConferir({ mes, setMes, versao, onAbrir }: { mes: string; setMes: (m: string) => void; versao: number; onAbrir: (x: any) => void }) {
  const [pend, setPend] = useState("");
  const resumo = useApi<any>("/sapc/programacao/mes", { mes, v: versao });
  const r = useApi<any>("/sapc/programacao/conferir", { mes, pendencia: pend || undefined, v: versao });
  const cont = resumo.dados?.pendencias ?? {};
  return (
    <>
      <div className="filtros-linha">
        <SeletorMes mes={mes} setMes={setMes} />
        <div className="prog-tipos">
          <button className={`pilula ${pend === "" ? "ativa" : ""}`} onClick={() => setPend("")}>Todas</button>
          {Object.entries(ROTULO_PEND).map(([k, rot]) => (
            <button key={k} className={`pilula ${pend === k ? "ativa" : ""}`} onClick={() => setPend(k)}>{rot}<small>{cont[k] ?? 0}</small></button>
          ))}
        </div>
      </div>
      <Estado carregando={r.carregando && !r.dados} erro={r.erro}>
        {r.dados && (
          <Card titulo={`${int(r.dados.total)} programação(ões) a conferir`} subtitulo="Casos em que o sistema não decide sozinho ou falta registrar o motivo e os documentos">
            <div className="tabela-rolagem">
              <table className="tabela lista-prog">
                <thead><tr><th>Data</th><th>Paciente</th><th>Clínica</th><th>Sistema (e-SUS)</th><th>Controle</th><th>Leito prog. → real</th><th>Pendências</th></tr></thead>
                <tbody>
                  {r.dados.itens.map((x: any) => (
                    <tr key={x.id} className="linha-paciente" onClick={() => onAbrir(x)}>
                      <td className="sem-quebra">{data(x.data_programada)}</td>
                      <td className="col-paciente"><b className="nome-paciente" title={x.nome}>{x.nome ?? "—"}</b><span className="sub-paciente">{x.prontuario}</span></td>
                      <td className="trunc">{x.clinica}</td>
                      <td><Chip tom={TOM_DESFECHO[x.desfecho_auto]}>{ROTULO_DESFECHO[x.desfecho_auto]}</Chip></td>
                      <td>{x.controle_desfecho ? <Chip tom={TOM_DESFECHO[x.controle_desfecho]}>{ROTULO_DESFECHO[x.controle_desfecho]}</Chip> : <span className="muted">—</span>}</td>
                      <td className="sem-quebra">{x.leito_programado ?? "—"} → {x.leito_real ?? "—"}</td>
                      <td className="prog-alertas">{x.pendencias.map((p: string) => <Chip key={p} tom={p === "documentos" || p === "sem_motivo" ? "alerta" : "perigo"}>{ROTULO_PEND[p]}</Chip>)}</td>
                    </tr>
                  ))}
                  {r.dados.itens.length === 0 && <tr><td colSpan={7} className="vazio">Nada a conferir neste mês.</td></tr>}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </Estado>
    </>
  );
}

function TabelaGrupo({ linhas, titulo }: { linhas: any[]; titulo: string }) {
  return (
    <div className="tabela-rolagem">
      <table className="tabela">
        <thead><tr><th>{titulo}</th><th className="num">Programados</th><th className="num">Internou</th><th className="num">Virtual</th><th className="num">Não internou</th><th>Efetivação</th></tr></thead>
        <tbody>
          {linhas.map((l) => (
            <tr key={l.grupo}>
              <td>{l.grupo}</td><td className="num">{int(l.programados)}</td><td className="num">{int(l.internou)}</td>
              <td className="num">{int(l.leito_virtual)}</td><td className="num">{int(l.nao_internou)}</td>
              <td className="sem-quebra"><span className="barra-pct"><span style={{ width: `${l.efetivacao ?? 0}%` }} /></span> {pct(l.efetivacao)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ResumoMes({ mes, setMes, versao, irConferir }: { mes: string; setMes: (m: string) => void; versao: number; irConferir: () => void }) {
  const r = useApi<any>("/sapc/programacao/mes", { mes, v: versao });
  const d = r.dados;
  const des = d?.desfechos ?? {};
  const maxDia = Math.max(1, ...(d?.por_dia ?? []).map((x: any) => x.internou + x.leito_virtual + x.nao_internou + x.aguardando + x.sem_esus));
  const totalPend = Object.values<number>(d?.pendencias ?? {}).reduce((a, b) => a + b, 0);
  return (
    <>
      <div className="filtros-linha"><SeletorMes mes={mes} setMes={setMes} /></div>
      <Estado carregando={r.carregando && !d} erro={r.erro}>
        {d && (
          <>
            <div className="grade-kpi prog-kpis">
              <Kpi tom="hero" rotulo="Efetivação da programação" valor={pct(d.efetivacao)}
                detalhe={`${int((des.internou ?? 0) + (des.leito_virtual ?? 0))} internaram de ${int((des.internou ?? 0) + (des.leito_virtual ?? 0) + (des.nao_internou ?? 0))} já conferidos`}
                info="Internou ou leito virtual, dividido pelos programados com desfecho fechado (sem cancelados e sem os que ainda aguardam o e-SUS)." />
              <Kpi rotulo="Programações" valor={int(d.programados)} detalhe={`${int(d.pacientes)} pacientes · ${int(d.canceladas)} canceladas`} />
              <Kpi tom="info" rotulo="Leito virtual" valor={int(des.leito_virtual ?? 0)} detalhe="Internação na unidade ZZZ" />
              <Kpi tom="perigo" rotulo="Não internaram" valor={int(des.nao_internou ?? 0)} detalhe={`${int(d.pendencias.sem_motivo ?? 0)} ainda sem motivo`} />
              <Kpi rotulo="Leito igual ao programado" valor={d.leito_comparados ? pct((100 * d.leito_igual) / d.leito_comparados) : "—"}
                detalhe={`${int(d.leito_igual)} de ${int(d.leito_comparados)} internações com leito programado`} />
              <Kpi tom={totalPend ? "alerta" : "ok"} rotulo="A conferir" valor={int(totalPend)} detalhe="Pendências na lista de conferência" acao={{ texto: "Abrir lista", onClick: irConferir }} />
            </div>
            <Card titulo="Desfecho por dia programado">
              <div className="prog-dias">
                {d.por_dia.map((x: any) => (
                  <div key={x.data} className="prog-dia-col" title={`${data(x.data)}: ${x.internou} internou, ${x.leito_virtual} virtual, ${x.nao_internou} não internou, ${x.aguardando + x.sem_esus} aguardando`}>
                    <div className="prog-pilha">
                      {(["nao_internou", "aguardando", "sem_esus", "leito_virtual", "internou"] as const).map((k) => x[k] > 0 && (
                        <span key={k} className={`seg seg-${k}`} style={{ height: `${(100 * x[k]) / maxDia}%` }} />
                      ))}
                    </div>
                    <small>{x.data.slice(8, 10)}</small>
                  </div>
                ))}
              </div>
              <div className="prog-legenda">
                <span><i className="seg-internou" /> Internou</span><span><i className="seg-leito_virtual" /> Leito virtual</span>
                <span><i className="seg-nao_internou" /> Não internou</span><span><i className="seg-aguardando" /> Aguardando</span>
              </div>
            </Card>
            <Card titulo="Por regulação"><TabelaGrupo titulo="Regulação" linhas={d.por_regulacao} /></Card>
            <Card titulo="Motivos de não internação" subtitulo="Registrados na conferência">
              {d.motivos.length ? <Barras itens={d.motivos.map((m: any) => ({ rotulo: m.motivo, valor: m.pacientes, tom: "alerta" }))} />
                : <p className="muted">Nenhum motivo registrado ainda. Registre na conferência de cada paciente que não internou.</p>}
            </Card>
            <Card titulo="Por clínica"><TabelaGrupo titulo="Clínica" linhas={d.por_clinica} /></Card>
          </>
        )}
      </Estado>
    </>
  );
}

const SIM_NAO: [string, boolean | null][] = [["—", null], ["Sim", true], ["Não", false]];

function GavetaConferencia({ item, podeConferir, motivos, onFechar, onSalvou }: {
  item: any | null; podeConferir: boolean; motivos: string[]; onFechar: () => void; onSalvou: (x: any) => void;
}) {
  const [f, setF] = useState<any>({});
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  useEffect(() => {
    if (item) setF({ desfecho_manual: item.desfecho_manual ?? "", motivo_nao_internacao: item.motivo_nao_internacao ?? "",
      folha_devolvida: item.folha_devolvida, documento_devolvido: item.documento_devolvido, obs_conferencia: item.obs_conferencia ?? "" });
    setErro(null);
  }, [item]);
  if (!item) return null;
  const final = f.desfecho_manual || item.desfecho_auto;
  async function salvar() {
    setSalvando(true);
    setErro(null);
    try {
      const r = await api<any>(`/sapc/programacao/${item.id}/conferencia`, { method: "PUT", body: JSON.stringify({
        desfecho_manual: f.desfecho_manual || null, motivo_nao_internacao: final === "nao_internou" ? f.motivo_nao_internacao || null : null,
        folha_devolvida: f.folha_devolvida, documento_devolvido: f.documento_devolvido, obs_conferencia: f.obs_conferencia || null }) });
      onSalvou({ ...r, outras_datas: item.outras_datas });
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setSalvando(false);
    }
  }
  const sn = (campo: string, rot: string) => (
    <div className="campo-form"><span>{rot}</span>
      <div className="grupo-botoes">
        {SIM_NAO.map(([t, v]) => <button key={t} type="button" disabled={!podeConferir} className={f[campo] === v || (v === null && f[campo] === undefined) ? "ativo" : ""} onClick={() => setF({ ...f, [campo]: v })}>{t}</button>)}
      </div>
    </div>
  );
  return (
    <Gaveta aberta titulo={<>{item.nome ?? "Paciente"} <small className="muted">{data(item.data_programada)}</small></>} onFechar={onFechar}>
      {item.pendencias?.length > 0 && <div className="prog-alertas" style={{ marginBottom: 10 }}>{item.pendencias.map((p: string) => <Chip key={p} tom="alerta">{ROTULO_PEND[p]}</Chip>)}</div>}
      <h3 className="gaveta-sub">Programação</h3>
      <Detalhe itens={[["Prontuário", item.prontuario], ["Perfil", item.perfil], ["Regulação", item.regulacao],
        ["Posição na fila", item.posicao_fila ? `${item.posicao_fila}º` : null], ["Inserção na fila", data(item.data_insercao_fila)],
        ["Clínica", item.clinica], ["Procedimento", item.procedimento], ["Médico", item.medico], ["Mapa cirúrgico", data(item.data_cirurgia)],
        ["Provável alta", data(item.provavel_alta)], ["Leito programado", item.nao_necessita_leito ? "Não necessita leito" : item.leito_programado ?? item.leito_texto],
        ["Observação", item.observacao], ["Origem", item.fora_programacao ? "Só no controle (fora da programação)" : "Planilha de programação"]]} />
      <h3 className="gaveta-sub">Conferência automática (e-SUS)</h3>
      <Detalhe itens={[["Resultado", <Chip tom={TOM_DESFECHO[item.desfecho_auto]}>{ROTULO_DESFECHO[item.desfecho_auto]}</Chip>],
        ["Data da internação", data(item.data_internacao)], ["Leito", item.leito_real ?? (item.desfecho_auto === "leito_virtual" ? "Virtual (ZZZ)" : null)],
        ["Especialidade", item.especialidade_real]]} />
      {(item.controle_desfecho || item.controle_obs) && (
        <>
          <h3 className="gaveta-sub">Planilha de controle</h3>
          <Detalhe itens={[["Desfecho", item.controle_desfecho ? ROTULO_DESFECHO[item.controle_desfecho] : null], ["Clínica de internação", item.controle_clinica],
            ["Enf/Leito", item.controle_leito], ["Observações", item.controle_obs]]} />
        </>
      )}
      <h3 className="gaveta-sub">Conferência</h3>
      <div className="campo-form"><span>Desfecho</span>
        <select value={f.desfecho_manual} disabled={!podeConferir} onChange={(e) => setF({ ...f, desfecho_manual: e.target.value })}>
          <option value="">Usar o automático ({ROTULO_DESFECHO[item.desfecho_auto]})</option>
          <option value="internou">Internou</option><option value="leito_virtual">Leito virtual</option><option value="nao_internou">Não internou</option>
        </select>
      </div>
      {final === "nao_internou" && (
        <div className="campo-form"><span>Motivo da não internação</span>
          <select value={f.motivo_nao_internacao} disabled={!podeConferir} onChange={(e) => setF({ ...f, motivo_nao_internacao: e.target.value })}>
            <option value="">Selecione…</option>
            {motivos.map((m) => <option key={m}>{m}</option>)}
          </select>
        </div>
      )}
      {sn("folha_devolvida", "Folha de programação devolvida")}
      {sn("documento_devolvido", "Documento de internação devolvido")}
      <div className="campo-form"><span>Observação da conferência</span>
        <textarea rows={3} maxLength={500} disabled={!podeConferir} value={f.obs_conferencia} onChange={(e) => setF({ ...f, obs_conferencia: e.target.value })} />
      </div>
      {item.conferido_em && <p className="muted">Conferido por {item.conferido_por ?? "—"} em {dataHora(item.conferido_em)}.</p>}
      {erro && <div className="aviso aviso-erro">{erro}</div>}
      {podeConferir && <button className="primario" onClick={salvar} disabled={salvando}>{salvando ? "Salvando…" : "Salvar conferência"}</button>}
    </Gaveta>
  );
}
