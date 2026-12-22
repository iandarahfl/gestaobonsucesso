import { useRef, useState } from "react";
import { api } from "../api";
import { Cabecalho } from "../components/Layout";
import { Card, Chip, Estado } from "../components/ui";
import { data, dataHora, int } from "../fmt";
import { useApi } from "../hooks";

// Relatórios da rotina e onde exportá-los (links informados pelo NIR; abrem em outra aba).
const ROTINA: [string, string, string, string?][] = [
  ["Fila cirúrgica", "SMSRio · planilha completa da fila", "fila", "https://web2.smsrio.org/hospitalar/eletivas/#/consulta"],
  ["Salas cirúrgicas", "SMSRio · extração do período (últimos 30 dias)", "cirurgias", "https://web2.smsrio.org/hospitalar/salasCirurgicas/#/extracao-dados-periodo"],
  ["Leitos hospitalares", "SMSRio · relação de leitos, sempre no mesmo horário", "leitos_hospitalar", "https://web2.smsrio.org/hospitalar/censo/#/"],
  ["Leitos da emergência", "SMSRio · relação de leitos da emergência", "leitos_emergencia", "https://web2.smsrio.org/hospitalar/censoEmergencia/#/"],
  ["Movimentação", "SMSRio · histórico de movimentação (últimos 7 dias)", "movimentacao"],
  ["Internações", "e-SUS Report · relatório de internação (janela ampla)", "internacoes"],
];

export default function Importacoes() {
  const lista = useApi<any[]>("/importacoes");
  const tipos = useApi<{ tipo: string; descricao: string }[]>("/importacoes/tipos");
  const [enviando, setEnviando] = useState<string | null>(null);
  const [resultado, setResultado] = useState<{ ok: boolean; texto: string }[]>([]);
  const entrada = useRef<HTMLInputElement>(null);
  const desc = Object.fromEntries((tipos.dados ?? []).map((t) => [t.tipo, t.descricao]));

  async function enviar(arquivos: FileList | null) {
    if (!arquivos?.length) return;
    const msgs: { ok: boolean; texto: string }[] = [];
    for (const arq of Array.from(arquivos)) {
      setEnviando(arq.name);
      const fd = new FormData();
      fd.append("arquivo", arq);
      try {
        const r = await api<any>("/importacoes", { method: "POST", body: fd });
        msgs.push({ ok: true, texto: `${arq.name}: ${desc[r.tipo] ?? r.tipo} · ${int(r.inseridas)} novos, ${int(r.atualizadas)} atualizados${r.removidas ? `, ${int(r.removidas)} substituídos` : ""}.${r.mensagem ? " " + r.mensagem : ""}` });
      } catch (e: any) {
        msgs.push({ ok: false, texto: `${arq.name}: ${e.message}` });
      }
    }
    setEnviando(null);
    setResultado(msgs);
    lista.recarregar();
    if (entrada.current) entrada.current.value = "";
  }

  return (
    <>
      <Cabecalho titulo="Importações" sub="Envie os relatórios exportados do SMSRio e do e-SUS Report. O tipo de cada arquivo é reconhecido automaticamente." />
      <div className="grade-2">
        <Card titulo="Enviar relatórios">
          <label className={`soltar ${enviando ? "ocupado" : ""}`}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); enviar(e.dataTransfer.files); }}>
            <input ref={entrada} type="file" multiple accept=".xls,.xlsx,.csv,.htm,.html" onChange={(e) => enviar(e.target.files)} disabled={!!enviando} />
            <b>{enviando ? `Processando ${enviando}…` : "Arraste os arquivos aqui ou clique para escolher"}</b>
            <span className="muted">.xls (Excel ou HTML), .xlsx ou .csv · vários arquivos de uma vez</span>
          </label>
          {resultado.map((r, i) => <div key={i} className={`aviso ${r.ok ? "aviso-ok" : "aviso-erro"}`}>{r.texto}</div>)}
        </Card>
        <Card titulo="Rotina diária sugerida">
          <ol className="rotina">
            {ROTINA.map(([t, d, , link]) => (
              <li key={t}>
                <b>{t}</b>
                {link && <a className="link-fonte" href={link} target="_blank" rel="noopener noreferrer" title={link}>Abrir no SMSRio ↗</a>}
                <br /><span className="muted">{d}</span>
              </li>
            ))}
          </ol>
        </Card>
      </div>
      <Card titulo="Histórico de importações">
        <Estado carregando={lista.carregando} erro={lista.erro}>
          <div className="tabela-rolagem">
            <table className="tabela">
              <thead><tr><th>Quando</th><th>Relatório</th><th>Arquivo</th><th>Período</th><th>Lidas</th><th>Novas</th><th>Atualiz.</th><th>Substituídas</th><th>Por</th><th>Situação</th></tr></thead>
              <tbody>
                {(lista.dados ?? []).map((i) => (
                  <tr key={i.id}>
                    <td>{dataHora(i.iniciado_em)}</td><td>{desc[i.tipo] ?? i.tipo}</td><td className="trunc" title={i.arquivo_nome}>{i.arquivo_nome}</td>
                    <td>{i.periodo_inicio ? `${data(i.periodo_inicio)} a ${data(i.periodo_fim)}` : "—"}</td>
                    <td>{int(i.linhas_lidas)}</td><td>{int(i.inseridas)}</td><td>{int(i.atualizadas)}</td><td>{int(i.removidas)}</td>
                    <td>{i.usuario_nome ?? "—"}</td>
                    <td><Chip tom={i.status === "concluida" ? "ok" : i.status === "erro" ? "perigo" : "alerta"}>{i.status}</Chip></td>
                  </tr>
                ))}
                {lista.dados?.length === 0 && <tr><td colSpan={10} className="vazio">Nenhuma importação ainda.</td></tr>}
              </tbody>
            </table>
          </div>
        </Estado>
      </Card>
    </>
  );
}
