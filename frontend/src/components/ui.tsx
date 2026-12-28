import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export function Kpi({
  rotulo,
  valor,
  detalhe,
  tom = "padrao",
  variacao,
  inverter,
  dica,
  acao,
  info,
  extra,
}: {
  acao?: { texto?: string; onClick: () => void };
  info?: string;
  extra?: ReactNode;
  rotulo: string;
  valor: ReactNode;
  detalhe?: ReactNode;
  tom?: "padrao" | "destaque" | "alerta" | "perigo" | "ok" | "info" | "hero";
  variacao?: number | null;
  inverter?: boolean;
  dica?: string;
}) {
  const bom = variacao !== null && variacao !== undefined && (inverter ? variacao < 0 : variacao > 0);
  return (
    <div className={`kpi kpi-${tom}`} title={dica}>
      <div className="kpi-rotulo">{rotulo}{info && <Info texto={info} />}</div>
      <div className="kpi-valor">{valor}</div>
      {detalhe && <div className="kpi-detalhe">{detalhe}</div>}
      {extra}
      {acao && <button type="button" className="kpi-acao" onClick={acao.onClick}>{acao.texto ?? "Visualizar casos"} ↗</button>}
      {variacao !== null && variacao !== undefined && (
        <div className={`kpi-var ${bom ? "var-bom" : "var-ruim"}`}>
          {variacao > 0 ? "▲" : variacao < 0 ? "▼" : "■"} {Math.abs(variacao).toLocaleString("pt-BR")}% vs. período anterior
        </div>
      )}
    </div>
  );
}

export function Card({ titulo, subtitulo, acoes, children, className = "", info, ampliavel }: {
  titulo?: ReactNode;
  subtitulo?: ReactNode;
  acoes?: ReactNode;
  /** Conteúdo; como função, recebe `grande` = true quando o card está ampliado. */
  children: ReactNode | ((grande: boolean) => ReactNode);
  className?: string;
  info?: string;
  ampliavel?: boolean;
}) {
  const [ampliado, setAmpliado] = useState(false);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setAmpliado(false);
    if (ampliado) document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [ampliado]);
  const conteudo = (grande: boolean) => (typeof children === "function" ? children(grande) : children);
  const cab = (grande: boolean) =>
    (titulo || acoes || ampliavel) && (
      <header className="card-cab">
        <div>
          {titulo && <h2>{titulo}{info && <Info texto={info} />}</h2>}
          {subtitulo && <p className="sub">{subtitulo}</p>}
        </div>
        <div className="card-acoes">
          {acoes}
          {ampliavel && (grande
            ? <button className="icone" onClick={() => setAmpliado(false)} aria-label="Fechar">✕</button>
            : <button className="icone botao-ampliar" onClick={() => setAmpliado(true)} aria-label="Ampliar gráfico" title="Ampliar">⤢</button>)}
        </div>
      </header>
    );
  return (
    <section className={`card ${className}`}>
      {cab(false)}
      {conteudo(false)}
      {ampliado && (
        <div className="modal-fundo" onMouseDown={(e) => e.target === e.currentTarget && setAmpliado(false)}>
          <section className="card modal-card" role="dialog" aria-modal="true">
            {cab(true)}
            {conteudo(true)}
          </section>
        </div>
      )}
    </section>
  );
}

/** Ícone "i" com a explicação do indicador ao passar o mouse ou focar.
 *  O balão vai para o fim da página (portal, posição fixa) para não ficar cortado
 *  dentro de tabelas com rolagem ou cartões com overflow. */
export function Info({ texto }: { texto: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; acima: boolean } | null>(null);
  const abrir = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const largura = Math.min(260, window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.left + r.width / 2 - largura / 2, window.innerWidth - largura - 8));
    const acima = r.bottom + 120 > window.innerHeight && r.top > 140;
    setPos({ left, top: acima ? r.top - 8 : r.bottom + 8, acima });
  };
  const fechar = () => setPos(null);
  useEffect(() => {
    if (!pos) return;
    window.addEventListener("scroll", fechar, true);
    window.addEventListener("resize", fechar);
    return () => { window.removeEventListener("scroll", fechar, true); window.removeEventListener("resize", fechar); };
  }, [pos]);
  return (
    <span className="info" tabIndex={0} aria-label={texto} ref={ref}
      onMouseEnter={abrir} onMouseLeave={fechar} onFocus={abrir} onBlur={fechar} onClick={(e) => e.stopPropagation()}>
      i
      {pos && createPortal(
        <span className="info-balao info-balao-fixo" role="tooltip"
          style={{ left: pos.left, top: pos.top, width: Math.min(260, window.innerWidth - 16), transform: pos.acima ? "translateY(-100%)" : undefined }}>
          {texto}
        </span>,
        document.body,
      )}
    </span>
  );
}

/** Minigráfico de linha (SVG) para o indicador em destaque. */
export function Sparkline({ valores, largura = 120, altura = 34 }: { valores: number[]; largura?: number; altura?: number }) {
  if (valores.length < 2) return null;
  const min = Math.min(...valores), max = Math.max(...valores), amp = max - min || 1;
  const pts = valores.map((v, i) => `${(i / (valores.length - 1)) * (largura - 4) + 2},${altura - 3 - ((v - min) / amp) * (altura - 6)}`);
  return (
    <svg className="sparkline" width={largura} height={altura} viewBox={`0 0 ${largura} ${altura}`} preserveAspectRatio="none" aria-hidden>
      <polyline points={pts.join(" ")} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      <circle cx={pts[pts.length - 1].split(",")[0]} cy={pts[pts.length - 1].split(",")[1]} r="3" fill="currentColor" />
    </svg>
  );
}

/** Barra dividida em duas partes (ex.: cirurgia × melhora, homens × mulheres). */
export function BarraDividida({ a, b, classe = "" }: { a: { rotulo: string; valor: number }; b: { rotulo: string; valor: number }; classe?: string }) {
  const t = a.valor + b.valor || 1;
  const pa = Math.round((100 * a.valor) / t);
  return (
    <div className={`barra-dividida ${classe}`}>
      <div className="bd-trilho"><span className="bd-a" style={{ width: `${(100 * a.valor) / t}%` }} /><span className="bd-b" /></div>
      <div className="bd-rotulos">
        <span>{a.rotulo} {a.valor.toLocaleString("pt-BR")} · {pa}%</span>
        <span>{b.rotulo} {b.valor.toLocaleString("pt-BR")} · {100 - pa}%</span>
      </div>
    </div>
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
          {ops.length > 8 && <input className="multi-busca" type="search" autoFocus placeholder="Buscar…" value={busca} onChange={(e) => setBusca(e.target.value)} />}
          <div className="multi-lista">
            {vis.map((o) => (
              <label key={o.valor} className="multi-item">
                <input
                  type="checkbox"
                  checked={valor.includes(o.valor)}
                  onChange={(e) => onChange(e.target.checked ? [...valor, o.valor] : valor.filter((x) => x !== o.valor))}
                />
                <span className="multi-texto">{o.rotulo}</span>
              </label>
            ))}
            {vis.length === 0 && <div className="muted">Nenhuma opção</div>}
          </div>
          <div className="multi-rodape">
            <span className="muted">{valor.length ? `${valor.length} de ${ops.length}` : `${ops.length} opções`}</span>
            {valor.length > 0 && (
              <button type="button" className="link" onClick={() => onChange([])}>
                Limpar seleção
              </button>
            )}
          </div>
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

type ItemBarra = { rotulo: string; valor: number; detalhe?: string; sufixo?: string; tom?: string; extra?: ReactNode; onClick?: () => void };

export function Barras({ itens, max, classe }: { itens: ItemBarra[]; max?: number; classe?: string }) {
  const m = max ?? Math.max(1, ...itens.map((i) => i.valor));
  return (
    <div className={`barras ${classe ?? ""}`}>
      {itens.map((i) => (
        <div key={i.rotulo} className={`barra-linha ${i.onClick ? "clicavel" : ""}`} onClick={i.onClick}>
          <span className="barra-rotulo" title={i.rotulo}>{i.rotulo}{i.detalhe && <small>{i.detalhe}</small>}</span>
          <span className="barra-trilho"><span className={`barra-preench ${i.tom ? `tom-${i.tom}` : ""}`} style={{ width: `${(100 * i.valor) / m}%` }} /></span>
          <span className="barra-valor">{i.valor.toLocaleString("pt-BR")}{i.sufixo}{i.extra}</span>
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

export const abreviaEsp = (e: string) => (e ?? "").replace(/^CIRURGIA (DE |DA |DO )?/, "CIR. ");

/** Cabeçalho de coluna que ordena a lista ao clicar. */
export function Th({ campo, ordem, onClick, info, children }: { campo: string; ordem: { campo: string; desc: boolean }; onClick: (c: string) => void; info?: string; children: ReactNode }) {
  const ativa = ordem.campo === campo;
  return (
    <th className={`ordenavel ${ativa ? "ativa" : ""}`} onClick={() => onClick(campo)} aria-sort={ativa ? (ordem.desc ? "descending" : "ascending") : "none"}>
      {children}{info && <Info texto={info} />}<span className="seta">{ativa ? (ordem.desc ? "▼" : "▲") : "↕"}</span>
    </th>
  );
}

