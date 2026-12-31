// Repassa ao service worker o que o gravador da página registrou (só durante a gravação).
window.addEventListener("message", (e) => {
  if (e.source !== window || !e.data || e.data.__hgb !== 1) return;
  chrome.runtime.sendMessage({ tipo: "gravacao", item: e.data.item }).catch(() => {});
});
