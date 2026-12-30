const BASE = "http://esusreport.hfb.gov";
const RELATORIO = BASE + "/consulta/internacao/relatorio-internacao/relatorio/13";
const CSV = BASE + "/consulta/index/download-csv/codigo_relatorio/HFB.internacao.relatorio-internacao.13";

const $ = (id) => document.getElementById(id);
const hoje = new Date();
const iso = (d) => d.toISOString().slice(0, 10);
// Padrão: do 1º dia de dois meses atrás até hoje. Assim entram as altas de quem internou antes.
const inicio = new Date(hoje.getFullYear(), hoje.getMonth() - 2, 1);
$("de").value = `${inicio.getFullYear()}-${String(inicio.getMonth() + 1).padStart(2, "0")}-01`;
$("ate").value = iso(new Date(hoje.getTime() - hoje.getTimezoneOffset() * 60000));

function log(texto, classe) {
  const li = document.createElement("li");
  li.textContent = texto;
  if (classe) li.className = classe;
  $("log").appendChild(li);
  li.scrollIntoView();
  return li;
}

// Divide o período em meses: o e-SUS não aguenta o ano inteiro de uma vez.
function meses(de, ate) {
  const out = [];
  let ini = new Date(de + "T00:00:00");
  const fim = new Date(ate + "T00:00:00");
  while (ini <= fim) {
    const ultimo = new Date(ini.getFullYear(), ini.getMonth() + 1, 0);
    out.push([new Date(ini), ultimo < fim ? ultimo : new Date(fim)]);
    ini = new Date(ini.getFullYear(), ini.getMonth() + 1, 1);
  }
  return out;
}
const br = (d) => `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;

// Roda dentro da aba do e-SUS (mesma origem, usa o login que já está aberto).
async function gerarNoSite(relatorio, csv, ini, fim) {
  const pagina = await fetch(relatorio, { credentials: "include" });
  const html = await pagina.text();
  const doc = new DOMParser().parseFromString(html, "text/html");
  const form = doc.getElementById("form_load");
  if (!form) return { erro: "login" };
  const dados = new FormData(form);
  dados.set("dt_ini", ini);
  dados.set("dt_fim", fim);
  const gerado = await fetch(relatorio, { method: "POST", body: dados, credentials: "include" });
  const resposta = await gerado.text();
  if (/Fatal error/i.test(resposta)) return { erro: "memoria" };
  const arq = await fetch(csv, { credentials: "include" });
  const bytes = new Uint8Array(await arq.arrayBuffer());
  const inicio = new TextDecoder("latin1").decode(bytes.slice(0, 200));
  if (/<html|<!doctype/i.test(inicio)) return { erro: "csv" };
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { base64: btoa(bin), tamanho: bytes.length };
}

async function abaDoEsus() {
  const abas = await chrome.tabs.query({ url: BASE + "/*" });
  if (abas.length) return abas[0];
  return null;
}

$("baixar").addEventListener("click", async () => {
  const de = $("de").value, ate = $("ate").value;
  if (!de || !ate || de > ate) { log("Confira as datas.", "erro"); return; }
  $("log").innerHTML = "";
  const aba = await abaDoEsus();
  if (!aba) { log("Abra o e-SUS Report e faça login numa aba do Edge.", "erro"); return; }
  $("baixar").disabled = true;
  const lista = meses(de, ate);
  let ok = 0;
  for (const [ini, fim] of lista) {
    const nome = `${ini.getFullYear()}-${String(ini.getMonth() + 1).padStart(2, "0")}`;
    const li = log(`${nome}: gerando...`);
    try {
      const [{ result: r }] = await chrome.scripting.executeScript({
        target: { tabId: aba.id },
        func: gerarNoSite,
        args: [RELATORIO, CSV, br(ini), br(fim)],
      });
      if (r.erro === "login") { li.textContent = `${nome}: faça login no e-SUS Report e tente de novo.`; li.className = "erro"; break; }
      if (r.erro) { li.textContent = `${nome}: o e-SUS não gerou (${r.erro}).`; li.className = "erro"; continue; }
      await chrome.downloads.download({
        url: "data:text/csv;base64," + r.base64,
        filename: `esus-report/internacao-${nome}.csv`,
        conflictAction: "overwrite",
      });
      li.textContent = `${nome}: baixado (${Math.round(r.tamanho / 1024)} KB)`;
      li.className = "ok";
      ok++;
    } catch (e) {
      li.textContent = `${nome}: erro (${e.message})`;
      li.className = "erro";
    }
  }
  log(`${ok} de ${lista.length} meses baixados.`, ok === lista.length ? "ok" : "erro");
  $("baixar").disabled = false;
});
