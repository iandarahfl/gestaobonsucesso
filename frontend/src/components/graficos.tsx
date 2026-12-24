import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { requestDaraAction, summarizeChartSeries, updateDaraChart } from "../daraContext";

export const CORES = ["#3D5950", "#8DB3A3", "#C79A4B", "#B0453A", "#4F6F8F", "#7B6A9E", "#9AA5A1", "#5E8C6A"];

const eixo = { fontSize: 12, fill: "#5E6E69" };
/** Marca o último ponto (mês em andamento) com asterisco no eixo. */
function rotuloParcial(rotuloX: ((v: any) => string) | undefined, dados: any[], x: string, parcial?: boolean) {
  const ultimo = dados.length ? dados[dados.length - 1][x] : undefined;
  return (v: any) => {
    const t = rotuloX ? rotuloX(v) : String(v);
    return parcial && v === ultimo ? `${t}*` : t;
  };
}

const fmt = (v: any) => (typeof v === "number" ? v.toLocaleString("pt-BR") : v);

function dispararExplicacaoGrafico(
  titulo: string,
  tipo: "linha" | "barras" | "rosca",
  dados: any[],
  x: string,
  series: { key: string; name: string; includeTopItems?: boolean }[],
  notas?: string,
) {
  const summary = summarizeChartSeries(titulo, tipo, dados, x, series, notas);
  updateDaraChart(summary);
  requestDaraAction({
    question: `Explique o gráfico "${titulo}" destacando tendência, variações e pontos de atenção.`,
    mode: "explicar_grafico",
    focusedChart: summary,
    openDrawer: true,
  });
}

export function GraficoLinha({ dados, x, series, altura = 260, rotuloX, rotulos, parcialUltimo, dominioY, faixaY, daraTitulo, daraNotas, explicavel }: {
  dominioY?: [any, any];
  faixaY?: { de: number; ate: number; rotulo?: string };
  rotulos?: boolean;
  parcialUltimo?: boolean;
  dados: any[];
  x: string;
  series: { chave: string; nome: string; cor?: string }[];
  altura?: number;
  rotuloX?: (v: any) => string;
  daraTitulo?: string;
  daraNotas?: string;
  explicavel?: boolean;
}) {
  const mostrarExplicar = Boolean(daraTitulo || explicavel);
  const titulo = daraTitulo ?? "Gráfico de evolução";
  const grafico = (
    <ResponsiveContainer width="100%" height={altura}>
      <LineChart data={dados} margin={{ top: rotulos ? 24 : 10, right: 16, bottom: 0, left: -8 }}>
        <CartesianGrid stroke="#E5EBE8" vertical={false} />
        {parcialUltimo && dados.length > 0 && <ReferenceArea x1={dados[dados.length - 1][x]} x2={dados[dados.length - 1][x]} fill="#C79A4B" fillOpacity={0.08} />}
        <XAxis dataKey={x} tick={eixo} tickFormatter={rotuloParcial(rotuloX, dados, x, parcialUltimo)} tickLine={false} axisLine={false} padding={{ left: 16, right: 16 }} />
        <YAxis tick={eixo} tickLine={false} axisLine={false} tickFormatter={fmt} domain={dominioY} allowDecimals={false} />
        {faixaY && <ReferenceArea y1={faixaY.de} y2={faixaY.ate} fill="#5E8C6A" fillOpacity={0.12} ifOverflow="extendDomain"
          label={faixaY.rotulo ? { value: faixaY.rotulo, position: "insideTopRight", fontSize: 11, fill: "#5E8C6A" } : undefined} />}
        <Tooltip formatter={fmt} labelFormatter={rotuloX} />
        {series.length > 1 && <Legend />}
        {series.map((s, i) => (
          <Line key={s.chave} type="monotone" dataKey={s.chave} name={s.nome} stroke={s.cor ?? CORES[i]} strokeWidth={2.5} dot={{ r: 3 }}>
            {rotulos && <LabelList dataKey={s.chave} position="top" formatter={fmt} style={{ fontSize: 11, fill: "#1F2D29", fontWeight: 600 }} />}
          </Line>
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
  if (!mostrarExplicar) return grafico;
  return (
    <div className="dara-grafico-wrap">
      {dados.length > 0 && (
        <button
          type="button"
          className="dara-explicar-btn sem-imprimir"
          onClick={() => dispararExplicacaoGrafico(titulo, "linha", dados, x, series.map((s) => ({ key: s.chave, name: s.nome })), daraNotas)}
        >
          Explicar gráfico
        </button>
      )}
      {grafico}
    </div>
  );
}

export function GraficoBarras({ dados, x, series, altura = 260, empilhado, rotuloX, horizontal, rotulos, parcialUltimo, daraTitulo, daraNotas, explicavel }: {
  rotulos?: boolean;
  parcialUltimo?: boolean;
  dados: any[];
  x: string;
  series: { chave: string; nome: string; cor?: string }[];
  altura?: number;
  empilhado?: boolean;
  rotuloX?: (v: any) => string;
  horizontal?: boolean;
  daraTitulo?: string;
  daraNotas?: string;
  explicavel?: boolean;
}) {
  const mostrarExplicar = Boolean(daraTitulo || explicavel);
  const titulo = daraTitulo ?? "Gráfico de barras";
  const grafico = (
    <ResponsiveContainer width="100%" height={altura}>
      <BarChart data={dados} layout={horizontal ? "vertical" : "horizontal"} margin={{ top: rotulos ? 24 : 10, right: rotulos && horizontal ? 48 : 16, bottom: 0, left: horizontal ? 40 : -8 }}>
        <CartesianGrid stroke="#E5EBE8" vertical={!!horizontal} horizontal={!horizontal} />
        {horizontal ? (
          <>
            <XAxis type="number" tick={eixo} tickLine={false} axisLine={false} tickFormatter={fmt} />
            <YAxis type="category" dataKey={x} tick={eixo} width={150} tickLine={false} axisLine={false} />
          </>
        ) : (
          <>
            {parcialUltimo && dados.length > 0 && <ReferenceArea x1={dados[dados.length - 1][x]} x2={dados[dados.length - 1][x]} fill="#C79A4B" fillOpacity={0.1} />}
            <XAxis dataKey={x} tick={eixo} tickFormatter={rotuloParcial(rotuloX, dados, x, parcialUltimo)} tickLine={false} axisLine={false} />
            <YAxis tick={eixo} tickLine={false} axisLine={false} tickFormatter={fmt} />
          </>
        )}
        <Tooltip formatter={fmt} labelFormatter={rotuloX} />
        {series.length > 1 && <Legend />}
        {series.map((s, i) => (
          <Bar key={s.chave} dataKey={s.chave} name={s.nome} fill={s.cor ?? CORES[i]} stackId={empilhado ? "a" : undefined} radius={empilhado ? 0 : 4} maxBarSize={56}>
            {rotulos && (empilhado && i < series.length - 1
              ? <LabelList dataKey={s.chave} position="insideTop" formatter={fmt} style={{ fontSize: 11, fill: "#fff", fontWeight: 600 }} />
              : <LabelList dataKey={s.chave} position={horizontal ? "right" : "top"} formatter={fmt} style={{ fontSize: 11, fill: "#1F2D29", fontWeight: 600 }} />)}
          </Bar>
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
  if (!mostrarExplicar) return grafico;
  return (
    <div className="dara-grafico-wrap">
      {dados.length > 0 && (
        <button
          type="button"
          className="dara-explicar-btn sem-imprimir"
          onClick={() => dispararExplicacaoGrafico(titulo, "barras", dados, x, series.map((s) => ({ key: s.chave, name: s.nome })), daraNotas)}
        >
          Explicar gráfico
        </button>
      )}
      {grafico}
    </div>
  );
}

export function GraficoRosca({ dados, altura = 240, daraTitulo, daraNotas, explicavel }: {
  dados: { nome: string; valor: number }[];
  altura?: number;
  daraTitulo?: string;
  daraNotas?: string;
  explicavel?: boolean;
}) {
  const mostrarExplicar = Boolean(daraTitulo || explicavel);
  const titulo = daraTitulo ?? "Gráfico de distribuição";
  const grafico = (
    <ResponsiveContainer width="100%" height={altura}>
      <PieChart>
        <Pie data={dados} dataKey="valor" nameKey="nome" innerRadius="55%" outerRadius="85%" paddingAngle={2}>
          {dados.map((_, i) => (
            <Cell key={i} fill={CORES[i % CORES.length]} />
          ))}
        </Pie>
        <Tooltip formatter={fmt} />
        <Legend layout="vertical" align="right" verticalAlign="middle" iconType="circle" />
      </PieChart>
    </ResponsiveContainer>
  );
  if (!mostrarExplicar) return grafico;
  return (
    <div className="dara-grafico-wrap">
      {dados.length > 0 && (
        <button
          type="button"
          className="dara-explicar-btn sem-imprimir"
          onClick={() => dispararExplicacaoGrafico(titulo, "rosca", dados, "nome", [{ key: "valor", name: "Quantidade", includeTopItems: true }], daraNotas)}
        >
          Explicar gráfico
        </button>
      )}
      {grafico}
    </div>
  );
}

export const objParaLista = (o: Record<string, number> = {}) => Object.entries(o).map(([nome, valor]) => ({ nome, valor }));
