// Repassa ao service worker o que o gravador da página registrou (só durante a gravação).
window.addEventListener("message", (e) => {
  if (e.source !== window || !e.data || e.data.__hgb !== 1) return;
  chrome.runtime.sendMessage({ tipo: "gravacao", item: e.data.item }).catch(() => {});
});

// Arquivo capturado durante a automação: vai para o service worker salvar.
window.addEventListener("message", (e) => {
  if (e.source !== window || !e.data || e.data.__hgbArquivo !== 1) return;
  chrome.runtime.sendMessage({ tipo: "arquivo", nome: e.data.nome, dataUrl: e.data.dataUrl }).catch(() => {});
});
