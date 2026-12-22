import { useEffect, useRef, useState, type ReactNode } from "react";

export function Kpi({
  rotulo,
  valor,
  detalhe,
  tom = "padrao",
  variacao,
  inverter,
  dica,
  acao,
}: {
  acao?: { texto?: string; onClick: () => void };
  rotulo: string;
  valor: ReactNode;
  detalhe?: ReactNode;
  tom?: "padrao" | "destaque" | "alerta" | "perigo" | "ok" | "info";
  variacao?: number | null;
  inverter?: boolean;
  dica?: string;
}) {
  const bom = variacao !== null && variacao !== undefined && (inverter ? variacao < 0 : variacao > 0);
  return (
    <div className={`kpi kpi-${tom}`} title={dica}>
      <div className="kpi-rotulo">{rotulo}</div>
      <div className="kpi-valor">{valor}</div>
      {detalhe && <div className="kpi-detalhe">{detalhe}</div>}
      {acao && <button type="button" className="kpi-acao" onClick={acao.onClick}>{acao.texto ?? "Visualizar casos"} ↗</button>}
      {variacao !== null && variacao !== undefined && (
        <div className={`kpi-var ${bom ? "var-bom" : "var-ruim"}`}>
          {variacao > 0 ? "▲" : variacao < 0 ? "▼" : "■"} {Math.abs(variacao).toLocaleString("pt-BR")}% vs. período anterior
        </div>
      )}
    </div>
  );
}

export function Card({ titulo, subtitulo, acoes, children, className = "" }: {
  titulo?: ReactNode;
  subtitulo?: ReactNode;
  acoes?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      {(titulo || acoes) && (
        <header className="card-cab">
          <div>
            {titulo && <h2>{titulo}</h2>}
            {subtitulo && <p className="sub">{subtitulo}</p>}
          </div>
          {acoes && <div className="card-acoes">{acoes}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Abas<T extends string>({ abas, ativa, onChange }: { abas: [T, string][]; ativa: T; onChange: (a: T) => void }) {
  return (
    <nav className="abas" role="tablist">
      {abas.map(([id, rotulo]) => (
        <button key={id} role="tab" aria-selected={ativa === id} className={ativa === id ? "ativa" : ""} onClick={() => onChange(id)}>
          {rotulo}
        </button>
      ))}
    </nav>
  );
}

export function Estado({ carregando, erro, vazio, children }: { carregando?: boolean; erro?: string | null; vazio?: boolean; children?: ReactNode }) {
  if (erro) return <div className="aviso aviso-erro">{erro}</div>;
  if (carregando && !children) return <div className="carregando">Carregando…</div>;
  if (vazio) return <div className="aviso">Nenhum dado importado ainda. Use a tela <b>Importações</b> para enviar os relatórios.</div>;
  return <>{children}</>;
}

export function Multi({ rotulo, opcoes, valor, onChange }: {
  rotulo: string;
  opcoes: (string | { valor: string; rotulo: string })[];
  valor: string[];
  onChange: (v: string[]) => void;
}) {
  const [aberto, setAberto] = useState(false);
  const [busca, setBusca] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const fechar = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setAberto(false);
    document.addEventListener("mousedown", fechar);
    return () => document.removeEventListener("mousedown", fechar);
  }, []);
  const ops = opcoes.map((o) => (typeof o === "string" ? { valor: o, rotulo: o } : o));
  const vis = ops.filter((o) => o.rotulo.toLowerCase().includes(busca.toLowerCase()));
  const resumo = valor.length === 0 ? "Todos" : valor.length === 1 ? ops.find((o) => o.valor === valor[0])?.rotulo ?? valor[0] : `${valor.length} selecionados`;
  return (
    <div className="campo multi" ref={ref}>
      <label>{rotulo}</label>
      <button type="button" className="multi-botao" onClick={() => setAberto(!aberto)} aria-expanded={aberto}>
        <span>{resumo}</span>
        <span aria-hidden>▾</span>
      </button>
      {aberto && (
        <div className="multi-painel">
          {ops.length > 8 && <input autoFocus placeholder="Buscar…" value={busca} onChange={(e) => setBusca(e.target.value)} />}
          <div className="multi-lista">
            {vis.map((o) => (
              <label key={o.valor} className="multi-item">
                <input
                  type="checkbox"
                  checked={valor.includes(o.valor)}
                  onChange={(e) => onChange(e.target.checked ? [...valor, o.valor] : valor.filter((x) => x !== o.valor))}
                />
                {o.rotulo}
              </label>
            ))}
            {vis.length === 0 && <div className="muted">Nenhuma opção</div>}
          </div>
          {valor.length > 0 && (
            <button type="button" className="link" onClick={() => onChange([])}>
              Limpar seleção
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function Campo({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="campo">
      <label>{rotulo}</label>
      {children}
    </div>
  );
}

export function Paginador({ pagina, paginas, total, onChange }: { pagina: number; paginas: number; total: number; onChange: (p: number) => void }) {
  return (
    <div className="paginador">
      <span className="muted">
        {total.toLocaleString("pt-BR")} registros · página {pagina} de {paginas}
      </span>
      <div>
        <button disabled={pagina <= 1} onClick={() => onChange(pagina - 1)}>← Anterior</button>
        <button disabled={pagina >= paginas} onClick={() => onChange(pagina + 1)}>Próxima →</button>
      </div>
    </div>
  );
}

export function Gaveta({ aberta, titulo, onFechar, children }: { aberta: boolean; titulo: ReactNode; onFechar: () => void; children: ReactNode }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onFechar();
    if (aberta) document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [aberta, onFechar]);
  if (!aberta) return null;
  return (
    <div className="gaveta-fundo" onMouseDown={(e) => e.target === e.currentTarget && onFechar()}>
      <aside className="gaveta" role="dialog" aria-modal="true">
        <header>
          <h2>{titulo}</h2>
          <button className="icone" onClick={onFechar} aria-label="Fechar">✕</button>
        </header>
        <div className="gaveta-corpo">{children}</div>
      </aside>
    </div>
  );
}

export function Chip({ children, tom = "neutro" }: { children: ReactNode; tom?: string }) {
  return <span className={`chip chip-${tom}`}>{children}</span>;
}

export function Barras({ itens, max }: { itens: { rotulo: string; valor: number; extra?: ReactNode; onClick?: () => void }[]; max?: number }) {
  const m = max ?? Math.max(1, ...itens.map((i) => i.valor));
  return (
    <div className="barras">
      {itens.map((i) => (
        <div key={i.rotulo} className={`barra-linha ${i.onClick ? "clicavel" : ""}`} onClick={i.onClick}>
          <span className="barra-rotulo" title={i.rotulo}>{i.rotulo}</span>
          <span className="barra-trilho"><span className="barra-preench" style={{ width: `${(100 * i.valor) / m}%` }} /></span>
          <span className="barra-valor">{i.valor.toLocaleString("pt-BR")}{i.extra}</span>
        </div>
      ))}
    </div>
  );
}

export function Detalhe({ itens }: { itens: [string, ReactNode][] }) {
  return (
    <dl className="detalhes">
      {itens.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function baixarCsv(nome: string, linhas: Record<string, any>[]) {
  if (!linhas.length) return;
  const cols = Object.keys(linhas[0]);
  const esc = (v: any) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.join(";"), ...linhas.map((l) => cols.map((c) => esc(l[c])).join(";"))].join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  a.click();
  URL.revokeObjectURL(url);
}

/** Barras de faixas de espera com cor de gravidade e percentual. */
export function FaixasEspera({ faixas, onClick }: {
  faixas: { faixa: string; total: number; tom: string; min: number; max: number | null }[];
  onClick?: (f: { min: number; max: number | null }) => void;
}) {
  const total = faixas.reduce((a, f) => a + f.total, 0) || 1;
  const maior = Math.max(1, ...faixas.map((f) => f.total));
  return (
    <div className="faixas">
      {faixas.map((f) => (
        <div key={f.faixa} className={`faixa-linha ${onClick ? "clicavel" : ""}`} onClick={() => onClick?.(f)} title={onClick ? "Ver pacientes desta faixa" : undefined}>
          <span className="faixa-rotulo">{f.faixa}</span>
          <span className="barra-trilho"><span className={`barra-preench tom-${f.tom}`} style={{ width: `${(100 * f.total) / maior}%` }} /></span>
          <span className="faixa-valor"><b>{f.total.toLocaleString("pt-BR")}</b> <span className="muted">({Math.round((100 * f.total) / total)}%)</span></span>
        </div>
      ))}
    </div>
  );
}
