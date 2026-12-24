import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { ROTULO_PERFIL, podeImportar } from "../api";
import { useAuth } from "../auth";
import DaraAgent from "./DaraAgent";
import Marca from "./Marca";

const ICONES: Record<string, string> = {
  inicio: "M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  fila: "M4 6h16M4 12h16M4 18h10",
  sapc: "M9 4h6a1 1 0 0 1 1 1v1H8V5a1 1 0 0 1 1-1zM8 5H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2M9 13l2 2 4-4",
  centro: "M4 21V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v16M9 9h6M12 6v6M9 21v-4h6v4",
  leitos: "M3 18V7M3 14h18v4M21 14v-2a3 3 0 0 0-3-3h-7v5M7 11.5a1.5 1.5 0 1 0 0-.01",
  importacoes: "M12 3v12M7 10l5 5 5-5M4 21h16",
  menu: "M4 6h16M4 12h16M4 18h16",
  fechar: "M6 6l12 12M18 6L6 18",
  recolher: "M15 6l-6 6 6 6",
  expandir: "M9 6l6 6-6 6",
  sair: "M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 16l-4-4 4-4M6 12h10",
  usuarios: "M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M21 19v-1a4 4 0 0 0-3-3.9M16 3.1a3.5 3.5 0 0 1 0 6.8",
};

function Icone({ nome }: { nome: string }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={ICONES[nome]} />
    </svg>
  );
}

export default function Layout() {
  const { usuario, sair } = useAuth();
  const local = useLocation();
  const [recolhido, setRecolhido] = useState(() => localStorage.getItem("gestao-hgb-menu") === "recolhido");
  const [aberto, setAberto] = useState(false);
  useEffect(() => localStorage.setItem("gestao-hgb-menu", recolhido ? "recolhido" : "aberto"), [recolhido]);
  useEffect(() => setAberto(false), [local.pathname]);
  useEffect(() => {
    if (!aberto) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setAberto(false);
    document.addEventListener("keydown", esc);
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", esc); document.body.style.overflow = ""; };
  }, [aberto]);
  const itens: [string, string, string][] = [
    ["/", "inicio", "Início"],
    ["/fila", "fila", "Fila Cirúrgica"],
    ["/sapc", "sapc", "SAPC"],
    ["/centro-cirurgico", "centro", "Centro Cirúrgico"],
    ["/leitos", "leitos", "Gestão de Leitos"],
  ];
  const admin: [string, string, string][] = [];
  if (podeImportar(usuario?.perfil)) admin.push(["/importacoes", "importacoes", "Importações"]);
  if (usuario?.perfil === "superadmin") admin.push(["/usuarios", "usuarios", "Usuários"]);
  return (
    <div className={`app ${recolhido ? "menu-recolhido" : ""} ${aberto ? "menu-aberto" : ""}`}>
      <header className="barra-movel">
        <button className="botao-menu" onClick={() => setAberto(true)} aria-label="Abrir menu" aria-expanded={aberto}>
          <Icone nome="menu" />
        </button>
        <Marca claro />
      </header>
      <div className="veu-menu" onClick={() => setAberto(false)} aria-hidden />
      <aside className="lateral" id="menu-lateral">
        <div className="marca">
          <Marca claro />
          <button className="botao-menu fechar-menu" onClick={() => setAberto(false)} aria-label="Fechar menu">
            <Icone nome="fechar" />
          </button>
        </div>
        <nav>
          <div className="grupo">Assistencial</div>
          {itens.map(([to, ic, r]) => (
            <NavLink key={to} to={to} end={to === "/"} title={recolhido ? r : undefined}>
              <Icone nome={ic} /> <span className="rotulo">{r}</span>
            </NavLink>
          ))}
          {admin.length > 0 && <div className="grupo">Administração</div>}
          {admin.map(([to, ic, r]) => (
            <NavLink key={to} to={to} title={recolhido ? r : undefined}>
              <Icone nome={ic} /> <span className="rotulo">{r}</span>
            </NavLink>
          ))}
        </nav>
        <div className="quem">
          <div className="quem-nome">{usuario?.nome}</div>
          <div className="quem-perfil">{usuario && ROTULO_PERFIL[usuario.perfil]}</div>
          <button onClick={sair} title="Sair">
            <Icone nome="sair" /> <span className="rotulo">Sair</span>
          </button>
        </div>
        <button className="alternar-menu" onClick={() => setRecolhido(!recolhido)} title={recolhido ? "Expandir menu" : "Recolher menu"}>
          <Icone nome={recolhido ? "expandir" : "recolher"} /> <span className="rotulo">Recolher menu</span>
        </button>
      </aside>
      <main className="conteudo">
        <Outlet />
      </main>
      <DaraAgent />
    </div>
  );
}

export function Cabecalho({ titulo, sub, acoes }: { titulo: string; sub?: React.ReactNode; acoes?: React.ReactNode }) {
  return (
    <header className="cabecalho">
      <div>
        <h1>{titulo}</h1>
        {sub && <p className="sub">{sub}</p>}
      </div>
      {acoes && <div className="cabecalho-acoes">{acoes}</div>}
    </header>
  );
}
