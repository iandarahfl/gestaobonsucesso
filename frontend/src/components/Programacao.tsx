import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import { data, dataHora, hojeISO, int, pct } from "../fmt";
import { useApi } from "../hooks";
import { CheckSapc, FichaSapc, GRUPOS_SAPC } from "./Sapc";
import { Abas, Barras, Card, Chip, Detalhe, Estado, Gaveta, Info, Kpi, baixarCsv } from "./ui";
import { GraficoBarras, GraficoLinha } from "./graficos";

type Sub = "dia" | "conferir" | "mes" | "indicadores";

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
const ROTULO_ALERTA: Record<string, string> = {
  leito_repetido: "Leito repetido no dia", leito_ocupado: "Leito ocupado no censo", leito_impedido: "Leito impedido no censo",
  sapc_incompleto: "Prontidão SAPC incompleta",
};
const AVISO_SMS = "O LEITO DEVERÁ SER CEDIDO NA PLATAFORMA SMS RIO E DEVIDAMENTE REGULADO (PISCANDO NO SISTEMA)";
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
  const [form, setForm] = useState<{ item?: any; data?: string } | null>(null);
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
        <Abas<Sub> abas={[["dia", "Programação do dia"], ["conferir", "A conferir"], ["mes", "Resumo do mês"], ["indicadores", "Indicadores"]]} ativa={sub} onChange={setSub} />
        <Importar podeImportar={podeConferir} meta={meta.dados} onImportou={mudou} />
      </div>
      {sub === "dia" && dia && <Dia dia={dia} setDia={setDia} versao={versao} onAbrir={setAbertoId} podeEditar={podeConferir} onNovo={() => setForm({ data: dia })} />}
      {sub === "conferir" && <AConferir mes={mesSel} setMes={setMesSel} versao={versao} onAbrir={setAbertoId} />}
      {sub === "indicadores" && <Indicadores versao={versao} />}
      {sub === "mes" && <ResumoMes mes={mesSel} setMes={setMesSel} versao={versao} irConferir={() => setSub("conferir")} />}
      <GavetaConferencia item={abertoId} podeConferir={podeConferir} motivos={meta.dados?.motivos ?? []}
        onFechar={() => setAbertoId(null)} onSalvou={(x) => { setAbertoId(x); mudou(); }}
        onEditar={(x) => { setAbertoId(null); setForm({ item: x }); }} onMudou={(x) => { setAbertoId(x); mudou(); }} />
      {form && <FormProgramacao inicial={form} onFechar={() => setForm(null)}
        onSalvou={(x) => { setForm(null); mudou(); if (x?.data_programada) setDia(x.data_programada); setSub("dia"); setAbertoId(x); }} />}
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

function Dia({ dia, setDia, versao, onAbrir, podeEditar, onNovo }: {
  dia: string; setDia: (d: string) => void; versao: number; onAbrir: (x: any) => void; podeEditar: boolean; onNovo: () => void;
}) {
  const [impressao, setImpressao] = useState<null | "folha" | "documentos">(null);
  const [fichaFila, setFichaFila] = useState<number | null>(null);
  const [recarga, setRecarga] = useState(0);
  const [tipo, setTipo] = useState("");
  const r = useApi<any>("/sapc/programacao/dia", { data: dia, tipo: tipo || undefined, v: versao, r: recarga });
  const d = r.dados;
  const dias: string[] = (d?.dias ?? []).map((x: any) => x.data);
  const anterior = [...dias].reverse().find((x) => x < dia);
  const proximo = dias.find((x) => x > dia);
  const des = d?.desfechos ?? {};
  const total = d?.itens.filter((x: any) => !x.cancelada).length ?? 0;
  return (
    <>
      <div className="filtros-linha prog-dia-nav">
        <button className="seta-dia" onClick={() => setDia(anterior ?? somaDias(dia, -1))} title="Dia programado anterior">‹</button>
        <input type="date" value={dia} onChange={(e) => e.target.value && setDia(e.target.value)} />
        <button className="seta-dia" onClick={() => setDia(proximo ?? somaDias(dia, 1))} title="Próximo dia programado">›</button>
        <button className="link" onClick={() => setDia(hojeISO())}>Hoje</button>
        {podeEditar && <button className="primario" onClick={onNovo}>+ Programar paciente</button>}
        {d && d.itens.length > 0 && <button onClick={() => setImpressao("folha")}>Imprimir folha do dia</button>}
        {d && d.itens.length > 0 && <button onClick={() => setImpressao("documentos")}>Documentos de internação</button>}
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
                    <th>Leito prog. → real</th><th>Prontidão <Info texto="Os 3 checks do SAPC do paciente na Fila Cirúrgica: risco cirúrgico, exames pré-operatórios e consultas pré-operatórias. Verde = completo; número = itens feitos de total; + = nenhum item incluído ainda. Clique num quadrado para abrir a ficha e marcar os itens." /></th><th>Desfecho · alertas</th>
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
                        <td className="sem-quebra">{x.sapc ? GRUPOS_SAPC.map(([k]) => <CheckSapc key={k} g={x.sapc.grupos[k]} onClick={x.fila_id ? () => setFichaFila(x.fila_id) : undefined} />) : <span className="muted" title="Paciente não encontrado na Fila Cirúrgica pelo prontuário">—</span>}</td>
                        <td><Chip tom={TOM_DESFECHO[x.desfecho]}>{ROTULO_DESFECHO[x.desfecho]}</Chip>{x.desfecho_manual && <small className="muted"> manual</small>}
                          <div className="prog-alertas">
                          {x.pendencias.map((p: string) => <Chip key={p} tom={p === "documentos" || p === "sem_motivo" ? "alerta" : "perigo"}>{ROTULO_PEND[p]}</Chip>)}
                          {x.alertas?.map((a: string) => <Chip key={a} tom={a === "sapc_incompleto" ? "alerta" : "perigo"}>{ROTULO_ALERTA[a]}</Chip>)}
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
            <FichaSapc id={fichaFila} onFechar={() => setFichaFila(null)} podeMarcar={podeEditar} onMudou={() => setRecarga((v) => v + 1)} />
            {impressao && <Impressao modo={impressao} dia={dia} d={d} onFim={() => setImpressao(null)} />}
          </>
        )}
      </Estado>
    </>
  );
}

/** Folha do dia e documentos de internação: renderiza fora do app e chama a impressão do navegador. */
function Impressao({ modo, dia, d, onFim }: { modo: "folha" | "documentos"; dia: string; d: any; onFim: () => void }) {
  const fimRef = useRef(onFim);
  fimRef.current = onFim;
  useEffect(() => {
    document.body.classList.add("imprimindo-sapc");
    const fim = () => { document.body.classList.remove("imprimindo-sapc"); fimRef.current(); };
    window.addEventListener("afterprint", fim, { once: true });
    const t = setTimeout(() => window.print(), 150);
    return () => { clearTimeout(t); window.removeEventListener("afterprint", fim); document.body.classList.remove("imprimindo-sapc"); };
  }, [modo]);
  const itens = d.itens.filter((x: any) => !x.cancelada);
  const leito = (x: any) => (x.nao_necessita_leito ? "Não necessita leito" : x.leito_programado ?? x.leito_texto ?? "—");
  return createPortal(
    <div id="impressao-sapc">
      {modo === "folha" ? (
        <section className="folha">
          <header><b>Hospital Geral de Bonsucesso · SAPC</b><h1>Gerenciamento de leitos de programação das internações para {data(dia)}</h1></header>
          <table>
            <thead><tr><th>Perfil</th><th>Prontuário</th><th>Regulação</th><th>Fila</th><th>Inserção</th><th>Paciente</th><th>Mapa cirúrgico</th><th>Idade</th><th>Sexo</th><th>Clínica</th><th>Médico</th><th>Procedimento</th><th>Provável alta</th><th>Leito</th></tr></thead>
            <tbody>
              {itens.map((x: any) => (
                <tr key={x.id}><td>{x.perfil}</td><td>{x.prontuario}</td><td>{x.regulacao}</td><td>{x.posicao_fila ?? "—"}</td><td>{data(x.data_insercao_fila)}</td>
                  <td>{x.nome}</td><td>{data(x.data_cirurgia)}</td><td>{x.idade}</td><td>{x.sexo}</td><td>{x.clinica}</td><td>{x.medico}</td><td>{x.procedimento}</td>
                  <td>{x.provavel_alta ? data(x.provavel_alta) : "Sem previsão"}</td><td>{leito(x)}</td></tr>
              ))}
            </tbody>
          </table>
          <footer>
            <b>Quantitativo:</b> {d.quantitativo.map((q: any) => `${q.perfil} ${q.sexo.toLowerCase()}: ${q.pacientes}`).join(" · ")} · Total: {itens.length}
            <p>{AVISO_SMS}</p>
          </footer>
        </section>
      ) : itens.map((x: any) => (
        <section key={x.id} className="documento">
          <header><b>Hospital Geral de Bonsucesso · SAPC</b><h1>Documento de internação programada</h1><span>Internação prevista para {data(x.data_programada)}</span></header>
          <dl>
            {([["Paciente", x.nome], ["Prontuário", x.prontuario], ["Idade", x.idade], ["Sexo", x.sexo], ["Perfil", x.perfil], ["Regulação", x.regulacao],
              ["Posição na fila", x.posicao_fila ? `${x.posicao_fila}º` : "Não se aplica"], ["Inserção na fila", data(x.data_insercao_fila)],
              ["Clínica", x.clinica], ["Médico", x.medico], ["Procedimento", x.procedimento], ["Data da cirurgia (mapa)", data(x.data_cirurgia)],
              ["Provável alta", x.provavel_alta ? data(x.provavel_alta) : "Sem previsão"], ["Leito reservado", leito(x)], ["Observação", x.observacao ?? "—"]] as [string, any][])
              .map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v ?? "—"}</dd></div>)}
          </dl>
          <h2>Registro da internação (preencher no setor de internação)</h2>
          <div className="preencher">
            <span>Data e hora da internação: ____/____/________ ____:____</span>
            <span>Leito ocupado: ____________</span>
            <span>☐ Não internou · Motivo: ______________________________________</span>
            <span>Responsável: ______________________________ Matrícula: __________</span>
          </div>
          <p className="aviso-sms">{AVISO_SMS}</p>
          <small>Devolver este documento ao SAPC após o registro.</small>
        </section>
      ))}
    </div>,
    document.body,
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

function GavetaConferencia({ item, podeConferir, motivos, onFechar, onSalvou, onEditar, onMudou }: {
  item: any | null; podeConferir: boolean; motivos: string[]; onFechar: () => void; onSalvou: (x: any) => void;
  onEditar: (x: any) => void; onMudou: (x: any | null) => void;
}) {
  const [acao, setAcao] = useState<null | "remarcar" | "cancelar">(null);
  const [acaoValor, setAcaoValor] = useState({ data: "", motivo: "" });
  const [f, setF] = useState<any>({});
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  useEffect(() => {
    if (item) setF({ desfecho_manual: item.desfecho_manual ?? "", motivo_nao_internacao: item.motivo_nao_internacao ?? "",
      folha_devolvida: item.folha_devolvida, documento_devolvido: item.documento_devolvido, obs_conferencia: item.obs_conferencia ?? "" });
    setErro(null);
    setAcao(null);
    setAcaoValor({ data: "", motivo: "" });
  }, [item]);
  if (!item) return null;
  async function executar() {
    setErro(null);
    try {
      if (acao === "remarcar") {
        const r = await api<any>(`/sapc/programacao/${item.id}/remarcar`, { method: "POST", body: JSON.stringify({ nova_data: acaoValor.data, motivo: acaoValor.motivo || null }) });
        onMudou({ ...r, outras_datas: [item.data_programada] });
      } else if (acao === "cancelar") {
        const r = await api<any>(`/sapc/programacao/${item.id}/cancelar`, { method: "POST", body: JSON.stringify({ motivo: acaoValor.motivo, desfazer: item.cancelada }) });
        onMudou({ ...r, outras_datas: item.outras_datas ?? [] });
      }
    } catch (e: any) {
      setErro(e.message);
    }
  }
  async function excluir() {
    if (!window.confirm("Excluir esta programação? Isso não pode ser desfeito.")) return;
    try {
      await api(`/sapc/programacao/${item.id}`, { method: "DELETE" });
      onMudou(null);
    } catch (e: any) {
      setErro(e.message);
    }
  }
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
      {podeConferir && (
        <div className="prog-acoes">
          <button onClick={() => onEditar(item)}>Editar</button>
          <button onClick={() => setAcao(acao === "remarcar" ? null : "remarcar")} disabled={item.cancelada}>Remarcar</button>
          <button onClick={() => setAcao(acao === "cancelar" ? null : "cancelar")}>{item.cancelada ? "Desfazer cancelamento" : "Cancelar"}</button>
          {item.origem === "sistema" && !item.conferido_em && <button className="perigo" onClick={excluir}>Excluir</button>}
        </div>
      )}
      {acao && (
        <div className="prog-acao-caixa">
          {acao === "remarcar" && <div className="campo-form"><span>Nova data de internação</span><input type="date" value={acaoValor.data} onChange={(e) => setAcaoValor({ ...acaoValor, data: e.target.value })} /></div>}
          <div className="campo-form"><span>{acao === "remarcar" ? "Motivo (opcional)" : item.cancelada ? "Por que desfazer" : "Motivo do cancelamento"}</span>
            <input value={acaoValor.motivo} maxLength={200} onChange={(e) => setAcaoValor({ ...acaoValor, motivo: e.target.value })} /></div>
          <button className="primario" disabled={acao === "remarcar" ? !acaoValor.data : acaoValor.motivo.trim().length < 3} onClick={executar}>
            {acao === "remarcar" ? "Remarcar" : item.cancelada ? "Desfazer cancelamento" : "Confirmar cancelamento"}
          </button>
          {acao === "remarcar" && <small className="muted">A programação atual fica como "não internou · cirurgia remarcada" e uma nova é criada na data escolhida.</small>}
        </div>
      )}
      {item.pendencias?.length > 0 && <div className="prog-alertas" style={{ marginBottom: 10 }}>{item.pendencias.map((p: string) => <Chip key={p} tom="alerta">{ROTULO_PEND[p]}</Chip>)}</div>}
      <h3 className="gaveta-sub">Programação</h3>
      <Detalhe itens={[["Prontuário", item.prontuario], ["Perfil", item.perfil], ["Regulação", item.regulacao],
        ["Posição na fila", item.posicao_fila ? `${item.posicao_fila}º` : null], ["Inserção na fila", data(item.data_insercao_fila)],
        ["Clínica", item.clinica], ["Procedimento", item.procedimento], ["Médico", item.medico], ["Mapa cirúrgico", data(item.data_cirurgia)],
        ["Provável alta", data(item.provavel_alta)], ["Leito programado", item.nao_necessita_leito ? "Não necessita leito" : item.leito_programado ?? item.leito_texto],
        ["Observação", item.observacao], ["Origem", item.fora_programacao ? "Só no controle (fora da programação)" : item.origem === "sistema" ? "Cadastrada ou editada no sistema" : "Planilha de programação"]]} />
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


const VAZIO = { data_programada: "", data_cirurgia: "", tipo: "", perfil: "ADULTO", regulacao: "SISREG", prontuario: "", nome: "", idade: "", sexo: "",
  clinica: "", medico: "", procedimento: "", posicao_fila: "", data_insercao_fila: "", provavel_alta: "", leito_programado: "", nao_necessita_leito: false,
  observacao: "", fila_id: null as number | null };

/** Criar ou editar uma programação. Na criação, buscar o paciente na Fila Cirúrgica preenche os dados. */
function FormProgramacao({ inicial, onFechar, onSalvou }: { inicial: { item?: any; data?: string }; onFechar: () => void; onSalvou: (x: any) => void }) {
  const editando = !!inicial.item;
  const [f, setF] = useState<any>(() => {
    const base = { ...VAZIO, data_programada: inicial.data ?? hojeISO() };
    if (!inicial.item) return base;
    const x = inicial.item;
    return Object.fromEntries(Object.keys(VAZIO).map((k) => [k, x[k] ?? (typeof (VAZIO as any)[k] === "boolean" ? false : k === "fila_id" ? null : "")]));
  });
  const [busca, setBusca] = useState("");
  const [achados, setAchados] = useState<any[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const op = useApi<any>("/sapc/programacao/opcoes");
  const leitos = useApi<any>("/sapc/programacao/leitos");
  const situacao = f.leito_programado ? leitos.dados?.leitos?.find((l: any) => l.leito === f.leito_programado) : null;
  const muda = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));

  async function buscar() {
    if (busca.trim().length < 3) return;
    try { setAchados((await api<any>("/sapc/programacao/buscar-fila", { params: { q: busca.trim() } })).itens); } catch (e: any) { setErro(e.message); }
  }
  function escolher(a: any) {
    setF((x: any) => ({ ...x, fila_id: a.id, nome: a.nome ?? "", prontuario: a.prontuario ?? "", procedimento: a.procedimento ?? "", clinica: a.especialidade ?? "",
      posicao_fila: a.posicao ?? "", data_insercao_fila: a.data_entrada ?? "", regulacao: a.regulacao && ["SISREG", "SER"].includes(a.regulacao) ? a.regulacao : x.regulacao }));
    setAchados(null);
  }
  async function salvar() {
    setSalvando(true); setErro(null);
    const corpo: any = { ...f };
    for (const k of Object.keys(corpo)) if (corpo[k] === "") corpo[k] = null;
    if (corpo.posicao_fila !== null) corpo.posicao_fila = Number(corpo.posicao_fila) || null;
    try {
      const r = await api<any>(editando ? `/sapc/programacao/${inicial.item.id}` : "/sapc/programacao", { method: editando ? "PUT" : "POST", body: JSON.stringify(corpo) });
      onSalvou({ ...r, outras_datas: inicial.item?.outras_datas ?? [] });
    } catch (e: any) { setErro(e.message); } finally { setSalvando(false); }
  }
  const campo = (k: string, rot: string, tipo = "text", extra: any = {}) => (
    <label className="campo-form"><span>{rot}</span><input type={tipo} value={f[k] ?? ""} onChange={(e) => muda(k, e.target.value)} {...extra} /></label>
  );
  return (
    <Gaveta aberta titulo={editando ? "Editar programação" : "Programar paciente"} onFechar={onFechar}>
      {!editando && (
        <div className="prog-busca">
          <span className="muted">Buscar na Fila Cirúrgica (nome, prontuário ou CNS)</span>
          <div className="prog-busca-linha">
            <input value={busca} onChange={(e) => setBusca(e.target.value)} onKeyDown={(e) => e.key === "Enter" && buscar()} placeholder="Digite pelo menos 3 letras ou números" />
            <button onClick={buscar}>Buscar</button>
          </div>
          {achados && (
            <div className="prog-achados">
              {achados.length === 0 && <p className="muted">Ninguém encontrado na fila. Preencha os dados abaixo para programar sem vínculo.</p>}
              {achados.map((a) => (
                <button key={a.id} type="button" className="prog-achado" onClick={() => escolher(a)}>
                  <b>{a.nome}</b><span>{a.prontuario ?? "sem prontuário"} · {a.especialidade} · entrada {data(a.data_entrada)}</span><span className="muted">{a.procedimento}</span>
                  {a.sapc && <span>{GRUPOS_SAPC.map(([k]) => <CheckSapc key={k} g={a.sapc.grupos[k]} />)} {a.sapc.classe === "pronto" ? <Chip tom="ok">Pronto</Chip> : <Chip tom="alerta">Prontidão incompleta</Chip>}</span>}
                </button>
              ))}
            </div>
          )}
          {f.fila_id && <div className="aviso aviso-ok">Vinculado à solicitação da fila. Os campos vazios são preenchidos com os dados da fila ao salvar.</div>}
        </div>
      )}
      <div className="prog-form">
        {campo("data_programada", "Data da internação", "date")}
        {campo("data_cirurgia", "Data da cirurgia (mapa)", "date")}
        <label className="campo-form"><span>Perfil</span>
          <select value={f.perfil ?? ""} onChange={(e) => muda("perfil", e.target.value)}>{(op.dados?.perfis ?? ["ADULTO"]).map((p: string) => <option key={p}>{p}</option>)}</select></label>
        <label className="campo-form"><span>Regulação</span>
          <select value={f.regulacao ?? ""} onChange={(e) => muda("regulacao", e.target.value)}>{(op.dados?.regulacoes ?? []).map((p: string) => <option key={p}>{p}</option>)}</select></label>
        {campo("nome", "Nome do paciente", "text", { className: "largo" })}
        {campo("prontuario", "Prontuário")}
        {campo("idade", "Idade", "text", { placeholder: "ex.: 54 anos" })}
        <label className="campo-form"><span>Sexo</span>
          <select value={f.sexo ?? ""} onChange={(e) => muda("sexo", e.target.value)}><option value="">—</option><option value="F">Feminino</option><option value="M">Masculino</option></select></label>
        {campo("clinica", "Clínica")}
        {campo("medico", "Médico")}
        {campo("procedimento", "Procedimento", "text", { className: "largo" })}
        {campo("posicao_fila", "Posição na fila", "number")}
        {campo("data_insercao_fila", "Inserção na fila", "date")}
        {campo("provavel_alta", "Provável alta (vazio = sem previsão)", "date")}
        <label className="campo-form"><span>Leito reservado</span>
          <input list="leitos-censo" value={f.leito_programado ?? ""} disabled={f.nao_necessita_leito} placeholder="ex.: 222/01" onChange={(e) => muda("leito_programado", e.target.value)} />
          <datalist id="leitos-censo">{(leitos.dados?.leitos ?? []).map((l: any) => <option key={l.leito} value={l.leito}>{l.status} · {l.setor}</option>)}</datalist>
          {situacao && <small className={/OCUP|IMPED|BLOQ/i.test(situacao.status) ? "texto-perigo" : "muted"}>No censo de {dataHora(leitos.dados.referencia)}: {situacao.status}{situacao.motivo ? ` (${situacao.motivo})` : ""}</small>}
        </label>
        <label className="campo-form check"><input type="checkbox" checked={!!f.nao_necessita_leito} onChange={(e) => muda("nao_necessita_leito", e.target.checked)} /> Não necessita leito (***)</label>
        <label className="campo-form largo"><span>Observação</span><textarea rows={2} maxLength={500} value={f.observacao ?? ""} onChange={(e) => muda("observacao", e.target.value)} /></label>
      </div>
      {erro && <div className="aviso aviso-erro">{erro}</div>}
      <button className="primario" onClick={salvar} disabled={salvando || !f.data_programada}>{salvando ? "Salvando…" : editando ? "Salvar alterações" : "Programar"}</button>
    </Gaveta>
  );
}

const MES_ROT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const rotMes = (m: string) => `${MES_ROT[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}`;
const ROTULO_SALAS: Record<string, string> = {
  realizada: "Cirurgia realizada", cancelada: "Cancelada no centro cirúrgico", agendada: "Só agendada, sem realização", sem_registro: "Sem registro nas salas",
};
const diasTxt = (v: number | null) => (v == null ? "—" : `${int(v)} dias`);

/** Indicadores da programação num período de meses, com evolução mensal e cruzamento com as Salas Cirúrgicas. */
function Indicadores({ versao }: { versao: number }) {
  const hoje = hojeISO().slice(0, 7);
  const [de, setDe] = useState(`${hoje.slice(0, 4)}-01`);
  const [ate, setAte] = useState(hoje);
  const [tipo, setTipo] = useState("");
  const r = useApi<any>("/sapc/programacao/indicadores", { de, ate, tipo: tipo || undefined, v: versao });
  const d = r.dados;
  const mensal = (d?.mensal ?? []).map((x: any) => ({ ...x, rotulo: rotMes(x.mes) }));
  const sal = d?.salas;
  const totalSalas = Object.values<number>(sal?.situacao ?? {}).reduce((a, b) => a + b, 0);
  return (
    <>
      <div className="filtros-linha">
        <label className="campo"><span>De</span><input type="month" value={de} onChange={(e) => e.target.value && setDe(e.target.value)} /></label>
        <label className="campo"><span>Até</span><input type="month" value={ate} onChange={(e) => e.target.value && setAte(e.target.value)} /></label>
        <div className="prog-tipos">
          {TIPOS.map(([k, rot]) => <button key={k} className={`pilula ${tipo === k ? "ativa" : ""}`} onClick={() => setTipo(k)}>{rot}</button>)}
        </div>
      </div>
      <Estado carregando={r.carregando && !d} erro={r.erro} vazio={d && d.programados === 0}>
        {d && d.programados > 0 && (
          <>
            <div className="grade-kpi prog-kpis">
              <Kpi tom="hero" rotulo="Efetivação da programação" valor={pct(d.efetivacao)} detalhe={`${int(d.efetivados)} de ${int(d.fechados)} programados com desfecho`}
                info="Internou ou leito virtual, dividido pelos programados com desfecho fechado (sem cancelados e sem os que aguardam o e-SUS)." />
              <Kpi tom="info" rotulo="Em leito virtual" valor={pct(d.pct_virtual)} detalhe={`${int(d.leito_virtual)} das internações efetivadas`} />
              <Kpi tom={d.pct_cirurgia != null && d.pct_cirurgia < 80 ? "alerta" : "ok"} rotulo="Cirurgia realizada" valor={pct(d.pct_cirurgia)}
                detalhe={`${int(d.cirurgia_realizada)} de ${int(d.cirurgia_comparados)} eletivas que internaram`}
                info="Eletivas que internaram e aparecem como cirurgia realizada (ou atrasada) nas Salas Cirúrgicas, pelo prontuário, da véspera da internação até 3 dias depois do mapa cirúrgico. Conta só o período já importado das salas." />
              <Kpi tom="perigo" rotulo="Leito diferente do reservado" valor={d.leito_comparados ? pct((100 * d.leito_diferente) / d.leito_comparados) : "—"}
                detalhe={`${int(d.leito_diferente)} de ${int(d.leito_comparados)} internações com leito reservado`} />
              <Kpi rotulo="Canceladas e remarcadas" valor={int(d.canceladas + d.remarcadas)} detalhe={`${int(d.canceladas)} canceladas · ${int(d.remarcadas)} remarcadas`}
                info="Remarcada: programação que não internou e o mesmo paciente foi programado de novo até 30 dias depois, ou com o motivo cirurgia remarcada." />
              <Kpi rotulo="Da inserção na fila à programação" valor={diasTxt(d.espera_mediana)} detalhe={`Mediana de ${int(d.espera_n)} pacientes`}
                info="Dias entre a data de inserção na fila e a data programada da internação. A mediana é o valor do meio: metade esperou menos que isso." />
            </div>
            <div className="grade-2">
              <Card titulo="Evolução mensal" subtitulo={mensal.length < 2 ? "Com o histórico de janeiro a novembro importado, a evolução aparece aqui." : "Percentuais por mês da internação programada"}>
                <GraficoLinha dados={mensal} x="rotulo" rotulos={mensal.length <= 12} dominioY={[0, 100]}
                  series={[{ chave: "efetivacao", nome: "Efetivação %" }, { chave: "pct_virtual", nome: "Leito virtual %" }, { chave: "pct_cirurgia", nome: "Cirurgia realizada %" }]} />
              </Card>
              <Card titulo="Programados por mês" subtitulo="Efetivados, não internados, cancelados e remarcados">
                <GraficoBarras dados={mensal.map((x: any) => ({ ...x, outros: Math.max(0, x.programados - x.efetivados - x.nao_internou - x.canceladas) }))} x="rotulo" empilhado rotulos={mensal.length <= 6}
                  series={[{ chave: "efetivados", nome: "Efetivados" }, { chave: "nao_internou", nome: "Não internou", cor: "#B0453A" },
                    { chave: "canceladas", nome: "Canceladas", cor: "#9AA5A1" }, { chave: "outros", nome: "Aguardando", cor: "#C79A4B" }]} />
              </Card>
            </div>
            <Card titulo="Por clínica" acoes={<button onClick={() => baixarCsv("indicadores-programacao-clinica", d.por_clinica)}>Baixar CSV</button>}>
              <TabelaIndicadores titulo="Clínica" linhas={d.por_clinica} />
            </Card>
            <Card titulo="Por regulação"><TabelaIndicadores titulo="Regulação" linhas={d.por_regulacao} /></Card>
            <div className="grade-2">
              <Card titulo="Eletivas que internaram, nas Salas Cirúrgicas"
                subtitulo={sal?.periodo ? `Salas importadas de ${data(sal.periodo[0])} a ${data(sal.periodo[1])}` : "Importe o relatório de salas cirúrgicas para ver este cruzamento"}>
                {totalSalas > 0 ? (
                  <Barras itens={Object.entries<number>(sal.situacao).sort((a, b) => b[1] - a[1])
                    .map(([k, v]) => ({ rotulo: ROTULO_SALAS[k] ?? k, valor: v, tom: k === "realizada" ? "ok" : k === "cancelada" ? "perigo" : "alerta" }))} />
                ) : <p className="muted">Sem programações dentro do período das salas.</p>}
                {sal?.cancelamentos?.length > 0 && (
                  <>
                    <h4 className="sub-card">Justificativas de cancelamento no centro cirúrgico</h4>
                    <Barras itens={sal.cancelamentos.map((c: any) => ({ rotulo: c.justificativa, valor: c.pacientes, tom: "perigo" }))} />
                  </>
                )}
              </Card>
              <Card titulo="Motivos de não internação" subtitulo={d.sem_motivo ? `${int(d.sem_motivo)} não internações ainda sem motivo registrado` : "Registrados na conferência"}>
                {d.motivos.length ? <Barras itens={d.motivos.map((x: any) => ({ rotulo: x.motivo, valor: x.pacientes, tom: "alerta" }))} />
                  : <p className="muted">Nenhum motivo registrado ainda.</p>}
              </Card>
            </div>
          </>
        )}
      </Estado>
    </>
  );
}

function TabelaIndicadores({ linhas, titulo }: { linhas: any[]; titulo: string }) {
  const barra = (v: number | null) => <span className="sem-quebra"><span className="barra-pct"><span style={{ width: `${v ?? 0}%` }} /></span> {pct(v)}</span>;
  return (
    <div className="tabela-rolagem">
      <table className="tabela">
        <thead><tr><th>{titulo}</th><th className="num">Programados</th><th>Efetivação</th><th className="num">Leito virtual</th><th className="num">Leito diferente</th>
          <th className="num">Canceladas</th><th className="num">Remarcadas</th><th>Cirurgia realizada</th><th className="num">Fila → programação</th></tr></thead>
        <tbody>
          {linhas.map((l) => (
            <tr key={l.grupo}>
              <td>{l.grupo}</td><td className="num">{int(l.programados)}</td><td>{barra(l.efetivacao)}</td>
              <td className="num">{pct(l.pct_virtual)}</td><td className="num">{l.leito_comparados ? `${int(l.leito_diferente)} de ${int(l.leito_comparados)}` : "—"}</td>
              <td className="num">{int(l.canceladas)}</td><td className="num">{int(l.remarcadas)}</td>
              <td>{l.cirurgia_comparados ? barra(l.pct_cirurgia) : "—"}</td><td className="num">{diasTxt(l.espera_mediana)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
