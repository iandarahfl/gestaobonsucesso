const listaEl = document.getElementById("smsrio-lista");
const botao = document.getElementById("smsrio-baixar");
const logEl = document.getElementById("smsrio-log");

chrome.storage.local.get("smsrioMarcados").then(({ smsrioMarcados }) => {
  const marcados = smsrioMarcados || RELATORIOS_SMSRIO.map((r) => r.id);
  for (const r of RELATORIOS_SMSRIO) {
    const l = document.createElement("label");
    l.className = "marcar";
    const c = document.createElement("input");
    c.type = "checkbox"; c.value = r.id; c.checked = marcados.includes(r.id);
    c.addEventListener("change", salvar);
    l.append(c, document.createTextNode(r.nome));
    listaEl.appendChild(l);
  }
});

function escolhidos() { return [...listaEl.querySelectorAll("input:checked")].map((c) => c.value); }
function salvar() { chrome.storage.local.set({ smsrioMarcados: escolhidos() }); }

function mostrar(lista) {
  logEl.textContent = "";
  for (const s of lista || []) {
    const li = document.createElement("li");
    li.className = s.estado;
    li.textContent = `${s.nome}: ${s.msg}`;
    logEl.appendChild(li);
  }
  botao.disabled = (lista || []).some((s) => s.estado === "andamento" || s.estado === "fila");
}

botao.addEventListener("click", async () => {
  const ids = escolhidos();
  if (!ids.length) return;
  botao.disabled = true;
  await chrome.runtime.sendMessage({ tipo: "smsrio-baixar", ids });
});

chrome.storage.local.get("smsrioStatus").then(({ smsrioStatus }) => mostrar(smsrioStatus));
chrome.storage.onChanged.addListener((m) => { if (m.smsrioStatus) mostrar(m.smsrioStatus.newValue); });

document.getElementById("copiar-log").addEventListener("click", async () => {
  const { smsrioLog = [] } = await chrome.storage.local.get("smsrioLog");
  const v = chrome.runtime.getManifest().version;
  await navigator.clipboard.writeText(`LOG EXTENSÃO GESTÃO HGB v${v} (${navigator.userAgent.match(/(Edg|Chrome)\/[\d.]+/g)?.join(" ")})\n` + smsrioLog.join("\n"));
  document.getElementById("msg-log").textContent = `${smsrioLog.length} linhas copiadas. Cole na conversa com o Claude.`;
});
