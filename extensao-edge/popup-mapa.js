const gravar = document.getElementById("gravar");
const qtd = document.getElementById("qtd");
const msg = document.getElementById("msg");

async function atualizar() {
  const { gravando = false, mapa = [] } = await chrome.storage.local.get(["gravando", "mapa"]);
  gravar.textContent = gravando ? "Parar de gravar" : "Gravar";
  gravar.classList.toggle("gravando", gravando);
  qtd.textContent = mapa.length;
}

gravar.addEventListener("click", async () => {
  const { gravando = false } = await chrome.storage.local.get("gravando");
  if (!gravando) await chrome.storage.local.set({ mapa: [] });
  await chrome.storage.local.set({ gravando: !gravando });
  msg.textContent = gravando ? "Gravação parada." : "Gravando. Pode exportar no SMSRio.";
  atualizar();
});

document.getElementById("copiar").addEventListener("click", async () => {
  const { mapa = [] } = await chrome.storage.local.get("mapa");
  const texto = "MAPA SMSRIO\n" + mapa.map((m) => JSON.stringify(m)).join("\n");
  await navigator.clipboard.writeText(texto);
  msg.textContent = `${mapa.length} registros copiados. Cole na conversa com o Claude.`;
});

atualizar();
