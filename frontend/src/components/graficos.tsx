import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export const CORES = ["#0F9D8A", "#0B4F7A", "#E0A030", "#C2453D", "#6C5FC7", "#2F8FD8", "#7A8B99", "#3FB68B"];

const eixo = { fontSize: 12, fill: "#5B7083" };
const fmt = (v: any) => (typeof v === "number" ? v.toLocaleString("pt-BR") : v);

export function GraficoLinha({ dados, x, series, altura = 260, rotuloX }: {
  dados: any[];
  x: string;
  series: { chave: string; nome: string; cor?: string }[];
  altura?: number;
  rotuloX?: (v: any) => string;
}) {
  return (
    <ResponsiveContainer width="100%" height={altura}>
      <LineChart data={dados} margin={{ top: 10, right: 16, bottom: 0, left: -8 }}>
        <CartesianGrid stroke="#E6ECF1" vertical={false} />
        <XAxis dataKey={x} tick={eixo} tickFormatter={rotuloX} tickLine={false} axisLine={false} />
        <YAxis tick={eixo} tickLine={false} axisLine={false} tickFormatter={fmt} />
        <Tooltip formatter={fmt} labelFormatter={rotuloX} />
        {series.length > 1 && <Legend />}
        {series.map((s, i) => (
          <Line key={s.chave} type="monotone" dataKey={s.chave} name={s.nome} stroke={s.cor ?? CORES[i]} strokeWidth={2.5} dot={{ r: 3 }} />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

export function GraficoBarras({ dados, x, series, altura = 260, empilhado, rotuloX, horizontal }: {
  dados: any[];
  x: string;
  series: { chave: string; nome: string; cor?: string }[];
  altura?: number;
  empilhado?: boolean;
  rotuloX?: (v: any) => string;
  horizontal?: boolean;
}) {
  return (
    <ResponsiveContainer width="100%" height={altura}>
      <BarChart data={dados} layout={horizontal ? "vertical" : "horizontal"} margin={{ top: 10, right: 16, bottom: 0, left: horizontal ? 40 : -8 }}>
        <CartesianGrid stroke="#E6ECF1" vertical={!!horizontal} horizontal={!horizontal} />
        {horizontal ? (
          <>
            <XAxis type="number" tick={eixo} tickLine={false} axisLine={false} tickFormatter={fmt} />
            <YAxis type="category" dataKey={x} tick={eixo} width={150} tickLine={false} axisLine={false} />
          </>
        ) : (
          <>
            <XAxis dataKey={x} tick={eixo} tickFormatter={rotuloX} tickLine={false} axisLine={false} />
            <YAxis tick={eixo} tickLine={false} axisLine={false} tickFormatter={fmt} />
          </>
        )}
        <Tooltip formatter={fmt} labelFormatter={rotuloX} />
        {series.length > 1 && <Legend />}
        {series.map((s, i) => (
          <Bar key={s.chave} dataKey={s.chave} name={s.nome} fill={s.cor ?? CORES[i]} stackId={empilhado ? "a" : undefined} radius={empilhado ? 0 : 4} />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

export function GraficoRosca({ dados, altura = 240 }: { dados: { nome: string; valor: number }[]; altura?: number }) {
  return (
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
}

export const objParaLista = (o: Record<string, number> = {}) => Object.entries(o).map(([nome, valor]) => ({ nome, valor }));
