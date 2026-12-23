import { useState, type FormEvent } from "react";
import { api, ROTULO_PERFIL, type Perfil, type Usuario } from "../api";
import { useAuth } from "../auth";
import { Cabecalho } from "../components/Layout";
import { Card, Chip, Estado } from "../components/ui";
import { dataHora } from "../fmt";
import { useApi } from "../hooks";

const DESC_PERFIL: Record<Perfil, string> = {
  superadmin: "Acesso total, inclusive gestão de usuários.",
  chefia_nir: "Vê tudo, importa relatórios e registra observações.",
  atualizacao: "Importa relatórios e registra observações.",
  analista: "Consulta os painéis e exporta listas.",
  direcao: "Acompanha os indicadores, sem identificação de pacientes.",
  sapc: "Equipe do SAPC: marca risco cirúrgico, exames e consultas dos pacientes em fila e registra observações.",
};

export default function Usuarios() {
  const { usuario: eu } = useAuth();
  const lista = useApi<Usuario[]>("/usuarios");
  const [novo, setNovo] = useState({ nome: "", email: "", perfil: "analista" as Perfil, senha: "" });
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);

  async function criar(e: FormEvent) {
    e.preventDefault();
    try {
      await api("/usuarios", { method: "POST", body: JSON.stringify(novo) });
      setMsg({ ok: true, texto: `Usuário ${novo.email} criado. Envie a senha inicial por um canal seguro.` });
      setNovo({ nome: "", email: "", perfil: "analista", senha: "" });
      lista.recarregar();
    } catch (err: any) {
      setMsg({ ok: false, texto: err.message });
    }
  }

  async function alterar(u: Usuario, dados: Partial<Usuario> & { senha?: string }) {
    try {
      await api(`/usuarios/${u.id}`, { method: "PATCH", body: JSON.stringify(dados) });
      lista.recarregar();
    } catch (err: any) {
      setMsg({ ok: false, texto: err.message });
    }
  }

  function redefinir(u: Usuario) {
    const senha = window.prompt(`Nova senha para ${u.email} (mínimo 8 caracteres):`);
    if (senha) alterar(u, { senha });
  }

  return (
    <>
      <Cabecalho titulo="Usuários" sub="Cadastro de acessos e perfis. Toda alteração fica registrada na auditoria." />
      <div className="grade-2">
        <Card titulo="Novo usuário">
          <form className="form" onSubmit={criar}>
            <label>Nome<input required value={novo.nome} onChange={(e) => setNovo({ ...novo, nome: e.target.value })} /></label>
            <label>E-mail<input required type="email" value={novo.email} onChange={(e) => setNovo({ ...novo, email: e.target.value })} /></label>
            <label>Perfil
              <select value={novo.perfil} onChange={(e) => setNovo({ ...novo, perfil: e.target.value as Perfil })}>
                {Object.entries(ROTULO_PERFIL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <small className="muted">{DESC_PERFIL[novo.perfil]}</small>
            </label>
            <label>Senha inicial<input required minLength={8} type="password" autoComplete="new-password" value={novo.senha} onChange={(e) => setNovo({ ...novo, senha: e.target.value })} /></label>
            <button className="primario">Criar usuário</button>
          </form>
          {msg && <div className={`aviso ${msg.ok ? "aviso-ok" : "aviso-erro"}`}>{msg.texto}</div>}
        </Card>
        <Card titulo="Perfis de acesso">
          <ul className="perfis">
            {Object.entries(DESC_PERFIL).map(([k, v]) => <li key={k}><b>{ROTULO_PERFIL[k as Perfil]}</b>: {v}</li>)}
          </ul>
        </Card>
      </div>
      <Card titulo="Usuários cadastrados">
        <Estado carregando={lista.carregando} erro={lista.erro}>
          <table className="tabela">
            <thead><tr><th>Nome</th><th>E-mail</th><th>Perfil</th><th>Último acesso</th><th>Situação</th><th></th></tr></thead>
            <tbody>
              {(lista.dados ?? []).map((u) => (
                <tr key={u.id}>
                  <td><b>{u.nome}</b></td><td>{u.email}</td>
                  <td>
                    <select value={u.perfil} disabled={u.id === eu?.id} onChange={(e) => alterar(u, { perfil: e.target.value as Perfil })}>
                      {Object.entries(ROTULO_PERFIL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </td>
                  <td>{dataHora(u.ultimo_acesso)}</td>
                  <td><Chip tom={u.ativo ? "ok" : "neutro"}>{u.ativo ? "Ativo" : "Inativo"}</Chip></td>
                  <td className="acoes-linha">
                    <button onClick={() => redefinir(u)}>Redefinir senha</button>
                    {u.id !== eu?.id && <button onClick={() => alterar(u, { ativo: !u.ativo })}>{u.ativo ? "Desativar" : "Reativar"}</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Estado>
      </Card>
    </>
  );
}
