// Monta o arquivo a partir das partes e devolve um endereço blob para a API de downloads.
const partes = new Map();
chrome.runtime.onMessage.addListener((msg, _s, responder) => {
  if (!msg || msg.alvo !== "offscreen") return;
  const lista = partes.get(msg.id) || [];
  lista[msg.i] = msg.parte;
  partes.set(msg.id, lista);
  if (lista.filter((x) => x !== undefined).length < msg.n) { responder({}); return; }
  partes.delete(msg.id);
  fetch(lista.join("")).then((r) => r.arrayBuffer()).then((buf) => {
    // Tipo neutro: com o tipo original, o Chrome trocava .xls por .xlsx no nome.
    const url = URL.createObjectURL(new Blob([buf], { type: "application/octet-stream" }));
    setTimeout(() => URL.revokeObjectURL(url), 300000);
    responder({ url });
  }).catch(() => responder({}));
  return true;
});
