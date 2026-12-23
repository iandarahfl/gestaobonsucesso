// Cliente da API: guarda o token na sessão do navegador e trata erros em português.

const CHAVE = "gestao-hgb-token";

export type Perfil = "superadmin" | "chefia_nir" | "atualizacao" | "analista" | "direcao" | "sapc";

export interface Usuario {
  id: number;
  nome: string;
  email: string;
  perfil: Perfil;
  ativo: boolean;
  ultimo_acesso?: string | null;
}

export const ROTULO_PERFIL: Record<Perfil, string> = {
  superadmin: "Superadmin",
  chefia_nir: "Chefia do NIR",
  atualizacao: "Atualização de dados",
  analista: "Análise de dados",
  direcao: "Direção",
  sapc: "SAPC",
};

export const podeImportar = (p?: Perfil) => !!p && ["superadmin", "chefia_nir", "atualizacao"].includes(p);
export const podeObservar = (p?: Perfil) => podeImportar(p) || p === "sapc";
/** Marca os checks de prontidão e os exames do SAPC ("quem pode mais pode menos"). */
export const podeSapc = (p?: Perfil) => !!p && ["superadmin", "chefia_nir", "sapc"].includes(p);

export function getToken() {
  return sessionStorage.getItem(CHAVE);
}
export function setToken(t: string | null) {
  if (t) sessionStorage.setItem(CHAVE, t);
  else sessionStorage.removeItem(CHAVE);
}

export class ErroApi extends Error {
  constructor(public status: number, mensagem: string) {
    super(mensagem);
  }
}

type Params = Record<string, string | number | boolean | null | undefined | (string | number)[]>;

export function qs(p: Params = {}) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) v.forEach((x) => u.append(k, String(x)));
    else u.append(k, String(v));
  }
  const s = u.toString();
  return s ? `?${s}` : "";
}

export async function api<T = any>(caminho: string, opcoes: RequestInit & { params?: Params } = {}): Promise<T> {
  const { params, ...init } = opcoes;
  const headers = new Headers(init.headers);
  const t = getToken();
  if (t) headers.set("Authorization", `Bearer ${t}`);
  if (init.body && !(init.body instanceof FormData)) headers.set("Content-Type", "application/json");
  const r = await fetch(`/api${caminho}${qs(params)}`, { ...init, headers });
  if (r.status === 401 && caminho !== "/auth/login") {
    setToken(null);
    window.dispatchEvent(new Event("sessao-expirada"));
  }
  if (!r.ok) {
    let msg = `Erro ${r.status}`;
    try {
      const j = await r.json();
      msg = typeof j.detail === "string" ? j.detail : Array.isArray(j.detail) ? j.detail.map((d: any) => d.msg).join("; ") : msg;
    } catch {
      /* resposta sem JSON */
    }
    throw new ErroApi(r.status, msg);
  }
  if (r.status === 204) return undefined as T;
  return r.json();
}
