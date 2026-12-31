// Automação do SMSRio: abre cada tela numa aba, faz os mesmos cliques que a pessoa faria
// e deixa o próprio SMSRio gerar o arquivo. Usa o login já aberto no navegador.

const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
const hojeIso = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

let downloadEsperado = null; // { relatorio, resolver }

const doSmsrio = (item) => item.url.startsWith("blob:https://web2.smsrio.org") || item.url.startsWith("data:");
let renomear = null; // relatório cujo arquivo deve ir para a pasta smsrio

// Avisa a automação assim que o SMSRio começa a baixar o arquivo.
chrome.downloads.onCreated.addListener((item) => {
  const esp = downloadEsperado;
  if (!esp || !doSmsrio(item)) return;
  downloadEsperado = null;
  esp.resolver(item.id);
});

// Coloca o arquivo em Downloads\smsrio\AAAA-MM-DD, com o relatório no começo do nome.
chrome.downloads.onDeterminingFilename.addListener((item, sugerir) => {
  if (renomear && doSmsrio(item) && item.byExtensionId !== chrome.runtime.id) {
    const nome = (item.filename || "arquivo.xls").split(/[\\/]/).pop();
    sugerir({ filename: `smsrio/${hojeIso()}/${renomear.id}-${nome}`, conflictAction: "overwrite" });
    return;
  }
  sugerir();
});

async function nomeDoArquivo(id) {
  if (id === null) return "arquivo";
  for (let i = 0; i < 20; i++) {
    const [d] = await chrome.downloads.search({ id });
    if (d && d.filename) return d.filename.split(/[\\/]/).pop();
    await dorme(500);
  }
  return "arquivo";
}

async function status(lista) {
  await chrome.storage.local.set({ smsrioStatus: lista });
}

// Executado dentro da página (mundo da página, para enxergar o calendário Vue).
function passoNaPagina(passo) {
  const visivel = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
  const achar = (sel, texto) => [...document.querySelectorAll(sel)].find((el) => visivel(el) &&
    (!texto || (el.innerText || el.value || "").toLowerCase().includes(texto.toLowerCase())));
  if (/login|acesso-portal\/?$|autenticacao/i.test(location.pathname) || [...document.querySelectorAll("input[type=password]")].some(visivel))
    return { login: true };
  if (passo.esperar) return { ok: !!achar(passo.esperar, passo.texto) };
  if (passo.sumir) return { ok: ![...document.querySelectorAll(passo.sumir)].some(visivel) };
  if (passo.rede) {
    const r = window.__hgbRede;
    const carregando = [...document.querySelectorAll("div.loading, .spinner")].some(visivel);
    return { ok: !!r && r.pendentes === 0 && Date.now() - r.ultima > 1500 && !carregando };
  }
  if (passo.selecionar || passo.conferir) {
    const sel = [...document.querySelectorAll(passo.selecionar || passo.conferir)].find((s) =>
      visivel(s) && [...s.options].some((o) => o.text.trim().toUpperCase() === passo.opcao));
    if (!sel) return { ok: false };
    const op = [...sel.options].find((o) => o.text.trim().toUpperCase() === passo.opcao);
    if (passo.conferir) return sel.value === op.value ? { ok: true } : { erroFatal: `não consegui escolher ${passo.opcao} na lista` };
    sel.value = op.value;
    op.selected = true;
    sel.dispatchEvent(new Event("input", { bubbles: true }));
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true };
  }
  if (passo.clicar) {
    const el = achar(passo.clicar, passo.texto);
    if (!el || el.disabled) return { ok: false };
    el.click();
    return { ok: true };
  }
  if (passo.datas) {
    const cals = [...document.querySelectorAll(passo.datas)];
    if (cals.length < 2) return { ok: false };
    const fim = new Date(); fim.setHours(0, 0, 0, 0);
    const ini = new Date(fim); ini.setDate(ini.getDate() - (passo.dias - 1));
    const fmt = (d) => d.toLocaleDateString("pt-BR");
    const definir = (el, d) => {
      const vm = el.__vue__;
      if (!vm) return false;
      if (typeof vm.selectDate === "function") vm.selectDate({ timestamp: d.getTime() });
      else if (typeof vm.setDate === "function") { vm.setDate(d.getTime()); vm.$emit("input", d); vm.$emit("selected", d); }
      else { vm.$emit("input", d); vm.$emit("selected", d); }
      if (typeof vm.close === "function") vm.close(true);
      return true;
    };
    const a = definir(cals[0], ini), b = definir(cals[1], fim);
    const textos = cals.map((c) => (c.querySelector("input") || {}).value || "");
    return { ok: true, aviso: a && b ? null : "datas não ajustadas (ficou o período padrão da tela)", textos, esperado: [fmt(ini), fmt(fim)] };
  }
  return { ok: true };
}

async function rodarPasso(tabId, passo) {
  const limite = Date.now() + (passo.max || 60) * 1000;
  for (;;) {
    let r;
    try {
      const [res] = await chrome.scripting.executeScript({ target: { tabId }, world: "MAIN", func: passoNaPagina, args: [passo] });
      r = res && res.result;
    } catch (e) { r = { ok: false, erro: e.message }; }
    if (r && r.login) throw new Error("faça login no SMSRio e tente de novo");
    if (r && r.erroFatal) throw new Error(r.erroFatal);
    if (r && r.ok) return r;
    if (Date.now() > limite) throw new Error(`a tela não respondeu (${passo.texto || passo.esperar || passo.sumir || "carregando"})`);
    await dorme(1000);
  }
}

async function abrir(tabId, url) {
  await chrome.tabs.update(tabId, { url });
  const limite = Date.now() + 60000;
  await dorme(800);
  for (;;) {
    const t = await chrome.tabs.get(tabId);
    if (t.status === "complete") return t;
    if (Date.now() > limite) throw new Error("a página não carregou");
    await dorme(500);
  }
}

let rodando = false;

async function baixarSmsrio(ids) {
  if (rodando) return;
  rodando = true;
  const escolhidos = RELATORIOS_SMSRIO.filter((r) => ids.includes(r.id));
  const lista = escolhidos.map((r) => ({ id: r.id, nome: r.nome, estado: "fila", msg: "aguardando" }));
  await status(lista);
  const aba = await chrome.tabs.create({ url: "about:blank", active: true });
  try {
    for (let i = 0; i < escolhidos.length; i++) {
      const rel = escolhidos[i];
      lista[i] = { ...lista[i], estado: "andamento", msg: "abrindo a tela..." };
      await status(lista);
      try {
        const t = await abrir(aba.id, rel.url);
        if (!t.url.startsWith(SMSRIO_BASE + rel.url.slice(SMSRIO_BASE.length).split("#")[0]))
          throw new Error("faça login no SMSRio e tente de novo");
        // Liga a captura do arquivo na página.
        await chrome.scripting.executeScript({ target: { tabId: aba.id }, world: "MAIN", func: () => { window.__hgbCaptura = true; } }).catch(() => {});
        let aviso = null;
        let chegou = null;
        for (const [n, passo] of rel.passos.entries()) {
          const ultimo = n === rel.passos.length - 1;
          if (ultimo) {
            chegou = new Promise((resolver, rejeitar) => {
              downloadEsperado = { relatorio: rel, resolver };
              renomear = rel;
              setTimeout(() => rejeitar(new Error("o arquivo não chegou a tempo")), rel.espera * 1000);
            });
            chegou.catch(() => {});
            lista[i].msg = "gerando o arquivo...";
            await status(lista);
          }
          const r = await rodarPasso(aba.id, passo);
          if (r.aviso) aviso = r.aviso;
        }
        const nome = await nomeDoArquivo(await chegou);
        lista[i] = { ...lista[i], estado: "ok", msg: `baixado (${nome})` + (aviso ? ` — ${aviso}` : "") };
      } catch (e) {
        downloadEsperado = null;
        lista[i] = { ...lista[i], estado: "erro", msg: e.message };
        if (/login/.test(e.message)) {
          for (let j = i + 1; j < lista.length; j++) lista[j] = { ...lista[j], estado: "erro", msg: "não tentado" };
          await status(lista);
          break;
        }
      }
      await status(lista);
    }
  } finally {
    rodando = false;
    chrome.tabs.remove(aba.id).catch(() => {});
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, responder) => {
  if (msg && msg.tipo === "smsrio-baixar") { baixarSmsrio(msg.ids); responder({ ok: true }); }
  if (msg && msg.tipo === "arquivo") {
    const esp = downloadEsperado;
    if (!esp) return;
    downloadEsperado = null;
    const nome = String(msg.nome || "arquivo.xls").replace(/[^\w.\- ]/g, "_");
    chrome.downloads.download({ url: msg.dataUrl, filename: `smsrio/${hojeIso()}/${esp.relatorio.id}-${nome}`, conflictAction: "overwrite" })
      .then((id) => esp.resolver(id))
      .catch(() => esp.resolver(null));
  }
});
