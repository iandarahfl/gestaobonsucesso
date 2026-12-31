// Repassa ao service worker o que o gravador da página registrou (só durante a gravação).
window.addEventListener("message", (e) => {
  if (e.source !== window || !e.data || e.data.__hgb !== 1) return;
  chrome.runtime.sendMessage({ tipo: "gravacao", item: e.data.item }).catch(() => {});
});

// Arquivo capturado durante a automação: vai para o service worker salvar.
window.addEventListener("message", (e) => {
  if (e.source !== window || !e.data || e.data.__hgbArquivo !== 1) return;
  // Em partes de 8 MB: uma mensagem só não comporta a fila (~45 MB).
  const d = e.data.dataUrl, TAM = 8 * 1024 * 1024, n = Math.ceil(d.length / TAM) || 1;
  const id = Date.now() + "-" + Math.random().toString(36).slice(2);
  (async () => {
    for (let i = 0; i < n; i++)
      await chrome.runtime.sendMessage({ tipo: "arquivo-parte", id, i, n, nome: e.data.nome, parte: d.slice(i * TAM, (i + 1) * TAM) }).catch(() => {});
  })();
});

window.addEventListener("message", (e) => {
  if (e.source !== window || !e.data || e.data.__hgbLog !== 1) return;
  chrome.runtime.sendMessage({ tipo: "log-pagina", texto: e.data.texto }).catch(() => {});
});
