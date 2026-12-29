import { useState } from "react";
import { api } from "../api";
import { data, dataHora, hojeISO } from "../fmt";
import { useApi } from "../hooks";
import { Chip, Estado, Gaveta } from "./ui";

export const GRUPOS_SAPC: [string, string, string][] = [
  ["risco", "Risco", "Risco cirúrgico"],
  ["exame", "Exames", "Exames PO"],
  ["consulta", "Consultas", "Consultas PO"],
];

export const ROTULO_ESTADO: Record<string, string> = {
  pendente: "Pendente", agendado: "Agendado", realizado: "Realizado", vencendo: "Vencendo",
  vencido: "Vencido", nao_se_aplica: "Não se aplica",
};
export const TOM_ESTADO: Record<string, string> = {
  pendente: "neutro", agendado: "info", realizado: "ok", vencendo: "alerta", vencido: "perigo", nao_se_aplica: "neutro",
};

type GrupoStatus = { completo: boolean; feitos: number; total: number; alerta: boolean };

/** Uma célula de check (risco, exames ou consultas) nas listas. */
export function CheckSapc({ g, onClick }: { g?: GrupoStatus; onClick?: () => void }) {
  if (!g) return <span className="check-sapc">—</span>;
  const classe = g.completo ? (g.alerta ? "ok alerta" : "ok") : g.feitos > 0 ? "parcial" : "";
  const titulo = g.completo
    ? g.alerta ? "Completo, com item perto de vencer" : "Completo"
    : g.total === 0 ? "Nenhum item incluído" : `${g.feitos} de ${g.total} concluídos`;
  return (
    <button type="button" className={`check-sapc ${classe}`} disabled={!onClick} title={onClick ? `${titulo} · clique para abrir` : titulo}
      onClick={(e) => { e.stopPropagation(); onClick?.(); }}>
      {g.completo ? "✓" : g.total > 1 || (g.feitos > 0 && !g.completo) ? `${g.feitos}/${g.total}` : g.total === 0 ? "+" : ""}
    </button>
  );
}

export function ChecksSapc({ s, onAbrir }: { s?: { grupos: Record<string, GrupoStatus> } | null; onAbrir: () => void }) {
  return (
    <>
      {GRUPOS_SAPC.map(([k, rotulo]) => (
        <td key={k} className="col-check" data-rotulo={rotulo}><CheckSapc g={s?.grupos?.[k]} onClick={onAbrir} /></td>
      ))}
    </>
  );
}

/** Gaveta com os itens de prontidão de um paciente: marcar, agendar, incluir e remover exames. */
export function FichaSapc({ id, onFechar, podeMarcar, onMudou }: {
  id: number | null; onFechar: () => void; podeMarcar: boolean; onMudou?: () => void;
}) {
  const ficha = useApi<any>(id ? `/sapc/paciente/${id}` : null);
  const [editando, setEditando] = useState<number | null>(null);
  const [novoExame, setNovoExame] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const f = ficha.dados;

  async function enviar(caminho: string, init: RequestInit) {
    setSalvando(true);
    setErro(null);
    try {
      await api(caminho, init);
      ficha.recarregar();
      onMudou?.();
      setEditando(null);
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setSalvando(false);
    }
  }
  const salvar = (corpo: any) => enviar(`/sapc/paciente/${id}/item`, { method: "PUT", body: JSON.stringify(corpo) });
  const marcarFeito = (it: any) => salvar({ catalogo_id: it.catalogo_id, situacao: "realizado", data_realizacao: hojeISO(), validade_dias: it.validade_dias });

  const fechar = () => { setEditando(null); setErro(null); onFechar(); };
  return (
    <Gaveta aberta={id !== null} titulo="Prontidão para cirurgia (SAPC)" onFechar={fechar}>
      <Estado carregando={ficha.carregando && !f} erro={ficha.erro}>
        {f && (
          <>
            <div className="ficha-topo">
              <div>
                <h3>{f.paciente.nome}</h3>
                <div className="muted">{f.paciente.especialidade} · {f.paciente.procedimento}</div>
                <div className="muted">Entrada {data(f.paciente.data_entrada)}{f.paciente.ordem ? ` · posição ${f.paciente.ordem}` : ""}{f.paciente.prontuario ? ` · prontuário ${f.paciente.prontuario}` : ""}</div>
              </div>
              <Chip tom={f.classe === "pronto" ? "ok" : f.classe === "preparo" ? "alerta" : "neutro"}>
                {f.classe === "pronto" ? "Pronto para operar" : f.classe === "preparo" ? "Em preparo" : "Sem início"}
              </Chip>
            </div>
            {erro && <div className="aviso aviso-erro">{erro}</div>}
            {f.grupos.map((g: any) => (
              <section key={g.grupo} className="grupo-sapc">
                <h4>
                  {g.rotulo}
                  {f.resumo[g.grupo].completo ? <Chip tom="ok">Completo</Chip> : <Chip>{f.resumo[g.grupo].feitos}/{f.resumo[g.grupo].total}</Chip>}
                </h4>
                {g.grupo === "risco" && f.paciente.risco_smsrio && f.paciente.risco_smsrio !== "SEM INFORMAÇÃO" && (
                  <div className="muted dica">No SMSRio: {f.paciente.risco_smsrio}{f.paciente.data_risco_smsrio ? ` em ${data(f.paciente.data_risco_smsrio)}` : ""}</div>
                )}
                {g.itens.length === 0 && <div className="muted">Nenhum exame incluído para este paciente.</div>}
                <ul className="itens-sapc">
                  {g.itens.map((it: any) => (
                    <li key={it.catalogo_id}>
                      <div className="item-linha">
                        <b>{it.nome}</b>
                        <Chip tom={TOM_ESTADO[it.estado]}>{ROTULO_ESTADO[it.estado]}</Chip>
                        <span className="muted item-info">
                          {it.estado === "agendado" && it.data_agendada && `para ${data(it.data_agendada)}`}
                          {it.data_realizacao && `em ${data(it.data_realizacao)} · vale até ${data(it.vence_em)}`}
                          {it.observacao && ` · ${it.observacao}`}
                        </span>
                        {podeMarcar && (
                          <span className="item-acoes">
                            {!["realizado", "vencendo", "nao_se_aplica"].includes(it.estado) && (
                              <button className="botao-mini primario" disabled={salvando} onClick={() => marcarFeito(it)} title="Marca como realizado hoje, com a validade padrão">✓ Realizado</button>
                            )}
                            <button className="botao-mini" onClick={() => setEditando(editando === it.catalogo_id ? null : it.catalogo_id)}>Editar</button>
                            {g.grupo === "exame" && (
                              <button className="botao-mini" disabled={salvando} onClick={() => enviar(`/sapc/paciente/${id}/item/${it.catalogo_id}`, { method: "DELETE" })} title="Tirar este exame do paciente">Remover</button>
                            )}
                          </span>
                        )}
                      </div>
                      {it.atualizado_por && <div className="muted item-autor">Atualizado por {it.atualizado_por} em {dataHora(it.atualizado_em)}</div>}
                      {editando === it.catalogo_id && (
                        <EditorItem item={it} validades={f.validades} salvando={salvando} onCancelar={() => setEditando(null)}
                          onSalvar={(v) => salvar({ catalogo_id: it.catalogo_id, ...v })} />
                      )}
                    </li>
                  ))}
                </ul>
                {g.grupo === "exame" && podeMarcar && f.exames_disponiveis.length > 0 && (
                  <div className="incluir-exame">
                    <select value={novoExame} onChange={(e) => setNovoExame(e.target.value)} aria-label="Exame a incluir">
                      <option value="">Incluir exame…</option>
                      {f.exames_disponiveis.map((x: any) => <option key={x.id} value={x.id}>{x.nome}</option>)}
                    </select>
                    <button className="botao-mini" disabled={!novoExame || salvando}
                      onClick={() => { salvar({ catalogo_id: Number(novoExame), situacao: "pendente" }); setNovoExame(""); }}>Incluir como pendente</button>
                  </div>
                )}
              </section>
            ))}
            {!podeMarcar && <div className="aviso">Seu perfil pode consultar, mas não marcar os itens do SAPC.</div>}
            {f.historico.length > 0 && (
              <>
                <h4>Histórico</h4>
                <ul className="linha-tempo">
                  {f.historico.map((h: any, i: number) => (
                    <li key={i}>
                      <b>{dataHora(h.em)}</b> {h.item}:{" "}
                      {h.acao === "removido" ? "removido" : `${h.de ? ROTULO_ESTADO[h.de] + " → " : ""}${ROTULO_ESTADO[h.para] ?? h.para}`}
                      {h.detalhe && <span className="muted"> ({h.detalhe})</span>}
                      {h.por && <span className="muted"> · {h.por}</span>}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </Estado>
    </Gaveta>
  );
}

function EditorItem({ item, validades, salvando, onSalvar, onCancelar }: {
  item: any; validades: number[]; salvando: boolean; onSalvar: (v: any) => void; onCancelar: () => void;
}) {
  const [situacao, setSituacao] = useState<string>(item.situacao);
  const [realizado, setRealizado] = useState<string>(item.data_realizacao ?? hojeISO());
  const [agendado, setAgendado] = useState<string>(item.data_agendada ?? "");
  const [validade, setValidade] = useState<number>(item.validade_dias ?? 180);
  const [obs, setObs] = useState<string>(item.observacao ?? "");
  return (
    <div className="editor-item">
      <label>Situação
        <select value={situacao} onChange={(e) => setSituacao(e.target.value)}>
          <option value="pendente">Pendente</option>
          <option value="agendado">Agendado</option>
          <option value="realizado">Realizado</option>
          <option value="nao_se_aplica">Não se aplica</option>
        </select>
      </label>
      {situacao === "agendado" && <label>Data agendada<input type="date" value={agendado} onChange={(e) => setAgendado(e.target.value)} /></label>}
      {situacao === "realizado" && (
        <>
          <label>Realizado em<input type="date" value={realizado} max={hojeISO()} onChange={(e) => setRealizado(e.target.value)} /></label>
          <label>Validade
            <select value={validade} onChange={(e) => setValidade(Number(e.target.value))}>
              {validades.map((v) => <option key={v} value={v}>{v} dias</option>)}
            </select>
          </label>
        </>
      )}
      <label className="obs">Observação<input value={obs} maxLength={300} onChange={(e) => setObs(e.target.value)} placeholder="Opcional" /></label>
      <div className="editor-botoes">
        <button className="primario" disabled={salvando || (situacao === "agendado" && !agendado)}
          onClick={() => onSalvar({
            situacao, observacao: obs,
            data_agendada: situacao === "agendado" ? agendado : null,
            data_realizacao: situacao === "realizado" ? realizado : null,
            validade_dias: situacao === "realizado" ? validade : null,
          })}>Salvar</button>
        <button onClick={onCancelar}>Cancelar</button>
      </div>
    </div>
  );
}
