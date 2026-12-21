import { useEffect, useState } from "react";
import { api, qs } from "./api";

/** Busca dados da API e refaz a busca quando os parâmetros mudam. */
export function useApi<T>(caminho: string | null, params: Record<string, any> = {}) {
  const chave = caminho ? caminho + qs(params) : null;
  const [dados, setDados] = useState<T | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [versao, setVersao] = useState(0);

  useEffect(() => {
    if (!caminho) return;
    let vivo = true;
    setCarregando(true);
    setErro(null);
    api<T>(caminho, { params })
      .then((d) => vivo && setDados(d))
      .catch((e) => vivo && setErro(e.message))
      .finally(() => vivo && setCarregando(false));
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave, versao]);

  return { dados, erro, carregando, recarregar: () => setVersao((v) => v + 1) };
}
