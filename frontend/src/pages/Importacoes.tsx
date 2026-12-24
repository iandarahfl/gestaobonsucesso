import { useMemo, useRef, useState } from "react";
import { api } from "../api";
import { Cabecalho } from "../components/Layout";
import { Card, Chip, Estado } from "../components/ui";
import { DaraSnapshot, requestDaraAction, summarizeChartSeries, useRegisterDaraSnapshot } from "../daraContext";
import { data, dataHora, int } from "../fmt";
import { useApi } from "../hooks";
import { ChecklistHoje, FONTES, GuiaImportacao } from "./GuiaImportacao";


export default function Importacoes() {
  const lista = useApi<any[]>("/importacoes");
  const ultimas = useApi<Record<string, any>>("/importacoes/ultimas");
  const tipos = useApi<{ tipo: string; descricao: string }[]>("/importacoes/tipos");
  const [enviando, setEnviando] = useState<string | null>(null);
  const [resultado, setResultado] = useState<{ ok: boolean; texto: string }[]>([]);
  const entrada = useRef<HTMLInputElement>(null);
  const desc = Object.fromEntries((tipos.dados ?? []).map((t) => [t.tipo, t.descricao]));

  const daraSnapshot = useMemo<DaraSnapshot | null>(() => {
    if (!ultimas.dados) return null;
    const obrigatorios = FONTES.filter((f) => f.frequencia !== "Consulta");
    const hojeStr = new Date().toDateString();
    let emDia = 0;
    let desatualizados = 0;
    let nuncaImportados = 0;
    for (const fonte of obrigatorios) {
      const info = ultimas.dados[fonte.tipo];
      const quando = info?.concluido_em;
      if (!quando) {
        nuncaImportados++;
      } else {
        const dias = Math.floor((Date.now() - new Date(quando).getTime()) / 86400000);
        const ok = fonte.frequencia === "Semanal" ? dias < 7 : new Date(quando).toDateString() === hojeStr;
        if (ok) emDia++;
        else desatualizados++;
      }
    }
    const pendentesTotal = desatualizados + nuncaImportados;
    return {
      route: "/importacoes",
      screenTitle: "Importações de Dados",
      filters: {},
      kpis: [
        { label: "Relatórios monitorados", value: obrigatorios.length },
        { label: "Relatórios em dia", value: emDia, status: "ok" },
        { label: "Relatórios pendentes ou desatualizados", value: pendentesTotal, status: pendentesTotal > 0 ? "alerta" : "ok" },
        { label: "Relatórios desatualizados", value: desatualizados, status: desatualizados > 0 ? "alerta" : "ok" },
        { label: "Relatórios nunca importados", value: nuncaImportados, status: nuncaImportados > 0 ? "perigo" : "ok" },
      ],
      seriesSummary: [
        summarizeChartSeries(
          "Situação do checklist de importações",
          "barras",
          [
            { situacao: "Em dia", quantidade: emDia },
            { situacao: "Desatualizados", quantidade: desatualizados },
            { situacao: "Nunca importados", quantidade: nuncaImportados },
          ],
          "situacao",
          [{ key: "quantidade", name: "Relatórios" }],
        ),
      ],
      updatedAt: new Date().toISOString(),
    };
  }, [ultimas.dados]);

  useRegisterDaraSnapshot(daraSnapshot);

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
    ultimas.recarregar();
    if (entrada.current) entrada.current.value = "";
  }

  return (
    <>
      <Cabecalho
        titulo="Importações"
        sub="Envie os relatórios exportados do SMSRio e do e-SUS Report. O guia abaixo mostra o que exportar, com qual período e quando."
        acoes={
          <button
            type="button"
            className="dara-atalho sem-imprimir"
            onClick={() =>
              requestDaraAction({
                question: "Quais relatórios estão pendentes ou desatualizados hoje e qual a rotina recomendada de importação?",
                mode: "duvida",
                openDrawer: true,
              })
            }
          >
            Tirar dúvida com Dara
          </button>
        }
      />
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
        <ChecklistHoje ultimas={ultimas.dados} />
      </div>
      <GuiaImportacao />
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
