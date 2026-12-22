import { NavLink, Outlet } from "react-router-dom";
import { ROTULO_PERFIL, podeImportar } from "../api";
import { useAuth } from "../auth";

const ICONES: Record<string, string> = {
  inicio: "M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  fila: "M4 6h16M4 12h16M4 18h10",
  centro: "M4 21V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v16M9 9h6M12 6v6M9 21v-4h6v4",
  leitos: "M3 18V7M3 14h18v4M21 14v-2a3 3 0 0 0-3-3h-7v5M7 11.5a1.5 1.5 0 1 0 0-.01",
  importacoes: "M12 3v12M7 10l5 5 5-5M4 21h16",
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
  const itens: [string, string, string][] = [
    ["/", "inicio", "Início"],
    ["/fila", "fila", "Fila Cirúrgica"],
    ["/centro-cirurgico", "centro", "Centro Cirúrgico"],
    ["/leitos", "leitos", "Gestão de Leitos"],
  ];
  const admin: [string, string, string][] = [];
  if (podeImportar(usuario?.perfil)) admin.push(["/importacoes", "importacoes", "Importações"]);
  if (usuario?.perfil === "superadmin") admin.push(["/usuarios", "usuarios", "Usuários"]);
  return (
    <div className="app">
      <aside className="lateral">
        <div className="marca">
          <img src="/marca/logo-claro.svg?v=2" alt="Gestão HGB · Hospital Geral de Bonsucesso" />
        </div>
        <nav>
          <div className="grupo">Assistencial</div>
          {itens.map(([to, ic, r]) => (
            <NavLink key={to} to={to} end={to === "/"}>
              <Icone nome={ic} /> {r}
            </NavLink>
          ))}
          {admin.length > 0 && <div className="grupo">Administração</div>}
          {admin.map(([to, ic, r]) => (
            <NavLink key={to} to={to}>
              <Icone nome={ic} /> {r}
            </NavLink>
          ))}
        </nav>
        <div className="quem">
          <div className="quem-nome">{usuario?.nome}</div>
          <div className="quem-perfil">{usuario && ROTULO_PERFIL[usuario.perfil]}</div>
          <button onClick={sair}>Sair</button>
        </div>
      </aside>
      <main className="conteudo">
        <Outlet />
      </main>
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
