import { useState, type FormEvent } from "react";
import { useAuth } from "../auth";
import { SLOGAN } from "../marca";

export default function Login() {
  const { entrar } = useAuth();
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    setEnviando(true);
    try {
      await entrar(email.trim(), senha);
    } catch (err: any) {
      setErro(err.message);
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="login">
      <div className="login-arte" aria-hidden>
        <div className="login-arte-texto">
          <span>Hospital Geral de Bonsucesso · GHC</span>
          <strong>Gestão HGB</strong>
          <p>{SLOGAN}</p>
        </div>
      </div>
      <form className="login-caixa" onSubmit={enviar}>
        <img src="/marca/logo.svg?v=2" alt="Gestão HGB · Hospital Geral de Bonsucesso" className="login-logo" />
        <h1>Acesso ao painel</h1>
        <p className="sub">Use o e-mail e a senha cadastrados pelo administrador do sistema.</p>
        <label>
          E-mail
          <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          Senha
          <input type="password" autoComplete="current-password" required value={senha} onChange={(e) => setSenha(e.target.value)} />
        </label>
        {erro && <div className="aviso aviso-erro">{erro}</div>}
        <button className="primario" disabled={enviando}>{enviando ? "Entrando…" : "Entrar"}</button>
        <p className="rodape-login">Acesso restrito a profissionais autorizados. Os acessos são registrados.</p>
      </form>
    </div>
  );
}
