const nf = new Intl.NumberFormat("pt-BR");

export const num = (v?: number | null, dec = 0) =>
  v === null || v === undefined ? "—" : v.toLocaleString("pt-BR", { minimumFractionDigits: dec, maximumFractionDigits: dec });
export const int = (v?: number | null) => (v === null || v === undefined ? "—" : nf.format(v));
export const pct = (v?: number | null, dec = 1) => (v === null || v === undefined ? "—" : `${num(v, dec)}%`);

export function data(v?: string | null) {
  if (!v) return "—";
  const [d] = v.split("T");
  const [a, m, dia] = d.split("-");
  return `${dia}/${m}/${a}`;
}

export function dataHora(v?: string | null) {
  if (!v) return "—";
  const [d, h = ""] = v.split("T");
  return `${data(d)} ${h.slice(0, 5)}`.trim();
}

export function horas(min?: number | null) {
  if (min === null || min === undefined) return "—";
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return `${h}h${String(m).padStart(2, "0")}`;
}

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
export const mes = (v: string) => {
  const [a, m] = v.split("-");
  return `${MESES[Number(m) - 1]}/${a.slice(2)}`;
};

export const hojeISO = () => new Date().toLocaleDateString("sv-SE");
export const inicioMesISO = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1).toLocaleDateString("sv-SE");
};
export const diasAtrasISO = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toLocaleDateString("sv-SE");
};

/** Primeiro dia do mês, n meses contando o atual (1 = este mês). */
export function inicioMesesAtras(n: number) {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth() - (n - 1), 1).toLocaleDateString("sv-SE");
}

/** Último dia do mês anterior. */
export function fimMesAnterior() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 0).toLocaleDateString("sv-SE");
}
