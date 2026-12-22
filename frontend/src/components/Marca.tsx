import { NOME_HOSPITAL } from "../marca";

/** Símbolo + nome em HTML, para o texto ficar legível em qualquer tamanho. */
export default function Marca({ claro = false }: { claro?: boolean }) {
  return (
    <div className={`marca-bloco ${claro ? "claro" : ""}`} role="img" aria-label={`Gestão HGB · ${NOME_HOSPITAL}`}>
      <img src="/marca/simbolo.svg?v=2" alt="" />
      <div>
        <div className="marca-nome">Gestão <b>HGB</b></div>
        <div className="marca-hospital">{NOME_HOSPITAL}</div>
      </div>
    </div>
  );
}
