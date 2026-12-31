// Grava só a estrutura das requisições do SMSRio (caminho, nomes de parâmetros e campos, tipo da resposta).
// Nunca grava valores, para não levar dados de pacientes.
const MAX = 400;
const pendentes = new Map();

function chaves(obj, prefixo = "", out = new Set(), nivel = 0) {
  if (nivel > 3 || obj === null || typeof obj !== "object") return out;
  for (const k of Object.keys(obj)) {
    if (/^\d+$/.test(k)) { chaves(obj[k], prefixo, out, nivel + 1); continue; }
    out.add(prefixo + k);
    chaves(obj[k], prefixo + k + ".", out, nivel + 1);
  }
  return out;
}

function corpo(rb) {
  if (!rb) return null;
  if (rb.formData) return { form: Object.keys(rb.formData) };
  if (rb.raw && rb.raw[0] && rb.raw[0].bytes) {
    try {
      const txt = new TextDecoder().decode(rb.raw[0].bytes);
      try { return { json: [...chaves(JSON.parse(txt))] }; }
      catch { return { texto: [...new URLSearchParams(txt).keys()].slice(0, 40) }; }
    } catch { return { bytes: true }; }
  }
  return null;
}

async function gravando() {
  return (await chrome.storage.local.get("gravando")).gravando === true;
}

// Fila única: gravações simultâneas não podem sobrescrever umas às outras.
let fila = Promise.resolve();
function guardar(item) {
  fila = fila.then(async () => {
    const { mapa = [] } = await chrome.storage.local.get("mapa");
    mapa.push(item);
    await chrome.storage.local.set({ mapa: mapa.slice(-MAX) });
  }).catch(() => {});
  return fila;
}

const FILTRO = { urls: ["https://*.smsrio.org/*"] };

chrome.webRequest.onBeforeRequest.addListener((d) => {
  if (["image", "font", "stylesheet", "media"].includes(d.type)) return;
  const u = new URL(d.url);
  // Login, senha, token e reCAPTCHA ficam de fora por completo.
  if (/login|logout|auth|token|senha|password|captcha|sso|oauth/i.test(u.pathname + u.hash)) return;
  pendentes.set(d.requestId, {
    hora: new Date().toISOString().slice(11, 19),
    metodo: d.method,
    tipo: d.type,
    host: u.host,
    caminho: u.pathname.replace(/\/\d{6,}/g, "/{n}"),
    hash: u.hash.split("?")[0],
    parametros: [...u.searchParams.keys()],
    corpo: corpo(d.requestBody),
  });
}, FILTRO, ["requestBody"]);

chrome.webRequest.onHeadersReceived.addListener(async (d) => {
  const item = pendentes.get(d.requestId);
  pendentes.delete(d.requestId);
  if (!item || !(await gravando())) return;
  const h = Object.fromEntries((d.responseHeaders || []).map((x) => [x.name.toLowerCase(), x.value]));
  item.status = d.statusCode;
  item.resposta = (h["content-type"] || "").split(";")[0];
  if (h["content-disposition"]) item.anexo = h["content-disposition"].replace(/filename\*?=.*/i, "filename=…").slice(0, 60) + " " + (h["content-disposition"].match(/\.\w{2,5}/) || [""])[0];
  if (item.tipo === "script" && !/json/.test(item.resposta)) return;
  await guardar(item);
}, FILTRO, ["responseHeaders"]);

chrome.downloads.onCreated.addListener(async (d) => {
  if (!(await gravando())) return;
  let origem = d.url.startsWith("blob:") || d.url.startsWith("data:") ? d.url.split(":")[0] : new URL(d.url).host + new URL(d.url).pathname;
  await guardar({ hora: new Date().toISOString().slice(11, 19), download: origem, extensao: (d.filename || d.finalUrl || "").match(/\.\w{2,5}$/)?.[0] || "", pagina: d.referrer ? new URL(d.referrer).pathname + new URL(d.referrer).hash.split("?")[0] : "" });
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.tipo === "gravacao") {
    gravando().then((g) => g && guardar({ hora: new Date().toISOString().slice(11, 19), ...msg.item }));
  }
});
