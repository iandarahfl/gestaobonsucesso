// Automação do SMSRio: abre cada tela numa aba, faz os mesmos cliques que a pessoa faria
// e deixa o próprio SMSRio gerar o arquivo. Usa o login já aberto no navegador.

const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
const hojeIso = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

let downloadEsperado = null; // { relatorio, resolver }

// Registro técnico (Copiar log no popup). Só passos, tempos, endereços sem parâmetros e erros:
// nunca conteúdo de tela ou de arquivo.
let filaLog = Promise.resolve();
function registrar(texto) {
  const linha = `${new Date().toLocaleTimeString("pt-BR")} ${texto}`;
  filaLog = filaLog.then(async () => {
    const { smsrioLog = [] } = await chrome.storage.local.get("smsrioLog");
    smsrioLog.push(linha);
    await chrome.storage.local.set({ smsrioLog: smsrioLog.slice(-400) });
  }).catch(() => {});
}
self.addEventListener("error", (e) => registrar(`ERRO extensão: ${e.message}`));
self.addEventListener("unhandledrejection", (e) => registrar(`ERRO extensão: ${e.reason && e.reason.message || e.reason}`));
registrar(`extensão iniciada (v${chrome.runtime.getManifest().version})`);

chrome.downloads.onChanged.addListener((d) => {
  if (d.state) registrar(`download ${d.id}: ${d.state.current}`);
  if (d.error) registrar(`download ${d.id}: ERRO ${d.error.current}`);
  if (d.filename) registrar(`download ${d.id}: salvo como ${d.filename.current.split(/[\\/]/).slice(-3).join("/")}`);
});

const doSmsrio = (item) => item.url.startsWith("blob:https://web2.smsrio.org") || item.url.startsWith("data:");

// Se a captura falhar e a página baixar por conta própria, a automação segue mesmo assim.
chrome.downloads.onCreated.addListener((item) => {
  registrar(`download ${item.id} criado: ${item.url.slice(0, 12)}… ${item.byExtensionId === chrome.runtime.id || item.url.startsWith("blob:chrome-extension") ? "(pela extensão)" : "(pela página)"}${downloadEsperado ? "" : " — nenhum relatório esperando"}`);
  const esp = downloadEsperado;
  if (!esp || !doSmsrio(item) || item.byExtensionId === chrome.runtime.id) return;
  downloadEsperado = null;
  esp.resolver(item.id);
});

// Salvamento: o arquivo capturado na página chega em partes, é montado no documento
// offscreen (que pode criar blob) e salvo pela API de downloads com nome e pasta definidos aqui.
// Não usar onDeterminingFilename: com ele o Chrome ignora o nome pedido em downloads.download.
let criandoOffscreen = null;
async function garantirOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  criandoOffscreen = criandoOffscreen || chrome.offscreen.createDocument({ url: "offscreen.html", reasons: ["BLOBS"], justification: "Montar os arquivos baixados do SMSRio" }).catch(() => {});
  await criandoOffscreen;
  criandoOffscreen = null;
}

async function salvarCapturado(msg) {
  const esp = downloadEsperado;
  await garantirOffscreen();
  const r = await chrome.runtime.sendMessage({ alvo: "offscreen", ...msg });
  registrar(`arquivo capturado: parte ${msg.i + 1} de ${msg.n} (${Math.round(msg.parte.length / 1024)} KB)${r && r.url ? " — montado" : ""}`);
  if (!r || !r.url) return; // ainda faltam partes
  if (!esp) { registrar("arquivo capturado, mas nenhum relatório esperando (descartado)"); return; }
  downloadEsperado = null;
  const nome = String(msg.nome || "arquivo.xls").replace(/[^\w.\- ]/g, "_");
  try {
    const id = await chrome.downloads.download({ url: r.url, filename: `smsrio/${hojeIso()}/${esp.relatorio.id}-${nome}`, conflictAction: "overwrite" });
    esp.resolver(id);
  } catch (e) {
    registrar(`ERRO ao salvar: ${e.message}`);
    esp.resolver(null);
  }
}

async function nomeDoArquivo(id) {
  if (id === null) return "arquivo";
  for (let i = 0; i < 20; i++) {
    const [d] = await chrome.downloads.search({ id });
    if (d && d.filename) return d.filename.split(/[\\/]/).pop();
    await dorme(500);
  }
  return "arquivo";
}

function rotulo(p) {
  if (p.clicar) return `clicar em "${p.texto}"`;
  if (p.esperar) return `esperar "${p.texto || p.esperar}"`;
  if (p.sumir) return "esperar a tela carregar";
  if (p.rede) return "esperar os dados";
  if (p.selecionar) return `escolher ${p.opcao}`;
  if (p.conferir) return `conferir ${p.opcao}`;
  if (p.datas) return "preencher as datas";
  if (p.conferirDatas) return "conferir as datas";
  return "passo";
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
    const norm = (t) => (t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toUpperCase();
    const alvo = norm(passo.opcao);
    const todos = [...document.querySelectorAll(passo.selecionar || passo.conferir)];
    const comOpcao = todos.filter((s) => [...s.options].some((o) => norm(o.text) === alvo || norm(o.text).startsWith(alvo + " ")));
    // Prefere a lista de status (a que tem "AGUARDANDO CIRURGIA"); visível de preferência.
    const sel = comOpcao.find((s) => [...s.options].some((o) => norm(o.text).includes("AGUARDANDO")) && visivel(s))
      || comOpcao.find((s) => [...s.options].some((o) => norm(o.text).includes("AGUARDANDO")))
      || comOpcao.find(visivel) || comOpcao[0];
    if (!sel) return { ok: false, listas: todos.slice(0, 8).map((s) => ({ visivel: visivel(s), opcoes: s.options.length, primeiras: [...s.options].slice(0, 3).map((o) => norm(o.text).slice(0, 25)) })) };
    const op = [...sel.options].find((o) => norm(o.text) === alvo) || [...sel.options].find((o) => norm(o.text).startsWith(alvo + " "));
    if (passo.conferir) return sel.value === op.value ? { ok: true } : { erroFatal: `não consegui escolher ${passo.opcao} na lista` };
    sel.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
    setter.call(sel, op.value);
    op.selected = true;
    sel.dispatchEvent(new Event("input", { bubbles: true }));
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true };
  }
  if (passo.clicar) {
    const el = achar(passo.clicar, passo.texto);
    if (!el || el.disabled) return { ok: false };
    el.scrollIntoView({ block: "center" });
    const o = { bubbles: true, cancelable: true, view: window, button: 0 };
    el.dispatchEvent(new PointerEvent("pointerdown", o));
    el.dispatchEvent(new MouseEvent("mousedown", o));
    el.dispatchEvent(new PointerEvent("pointerup", o));
    el.dispatchEvent(new MouseEvent("mouseup", o));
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
    window.__hgbTentDatas = 0;
    const a = definir(cals[0], ini), b = definir(cals[1], fim);
    const textos = cals.map((c) => (c.querySelector("input") || {}).value || "");
    return { ok: true, aviso: a && b ? null : "datas não ajustadas (ficou o período padrão da tela)", textos, esperado: [fmt(ini), fmt(fim)] };
  }
  if (passo.conferirDatas) {
    // Confere o que a tela mostra (depois de o Vue redesenhar). Se o início não mudou,
    // escolhe o dia pelo próprio calendário, como a pessoa faria.
    const cals = [...document.querySelectorAll(passo.conferirDatas)];
    if (cals.length < 2) return { ok: false };
    const fim = new Date(); fim.setHours(0, 0, 0, 0);
    const ini = new Date(fim); ini.setDate(ini.getDate() - (passo.dias - 1));
    const fmt = (d) => d.toLocaleDateString("pt-BR");
    const textos = cals.map((c) => (c.querySelector("input") || {}).value || "");
    if (textos[0] === fmt(ini) && textos[1] === fmt(fim)) return { ok: true, textos };
    window.__hgbTentDatas = (window.__hgbTentDatas || 0) + 1;
    if (window.__hgbTentDatas > 6) return { ok: true, textos, aviso: `datas não ajustadas: a tela ficou com ${textos.join(" a ")}` };
    const escolherPeloCalendario = (cal, d) => {
      let caixa = [...cal.querySelectorAll(".vdp-datepicker__calendar")].find(visivel);
      for (const sel of [".vdp-datepicker__calendar-button", "input"]) {
        if (caixa) break;
        const b = cal.querySelector(sel);
        if (b) b.click();
        caixa = [...cal.querySelectorAll(".vdp-datepicker__calendar")].find(visivel);
      }
      if (!caixa) return false;
      const atual = cal.__vue__ && cal.__vue__.pageDate ? new Date(cal.__vue__.pageDate) : new Date();
      let voltar = (atual.getFullYear() - d.getFullYear()) * 12 + atual.getMonth() - d.getMonth();
      for (; voltar > 0; voltar--) { const p = caixa.querySelector(".prev"); if (p) p.click(); }
      const dia = [...caixa.querySelectorAll("span.cell.day")].find((c) => !c.classList.contains("blank") && !c.classList.contains("disabled") && c.textContent.trim() === String(d.getDate()));
      if (!dia) return false;
      dia.click();
      return true;
    };
    if (textos[0] !== fmt(ini)) escolherPeloCalendario(cals[0], ini);
    else if (textos[1] !== fmt(fim)) escolherPeloCalendario(cals[1], fim);
    return { ok: false, textos, esperado: [fmt(ini), fmt(fim)] };
  }
  return { ok: true };
}

let ultimoResumo = "";
async function rodarPasso(tabId, passo) {
  ultimoResumo = "";
  const limite = Date.now() + (passo.max || 60) * 1000;
  for (;;) {
    let r;
    try {
      const [res] = await chrome.scripting.executeScript({ target: { tabId }, world: "MAIN", func: passoNaPagina, args: [passo] });
      r = res && res.result;
    } catch (e) { r = { ok: false, erro: e.message }; }
    const resumo = r ? JSON.stringify(r).slice(0, 120) : "sem resposta";
    if (resumo !== ultimoResumo) { registrar(`  ${rotulo(passo)} → ${resumo}`); ultimoResumo = resumo; }
    if (r && r.login) throw new Error("faça login no SMSRio e tente de novo");
    if (r && r.erroFatal) throw new Error(r.erroFatal);
    if (r && r.ok) return r;
    if (Date.now() > limite) throw new Error(`a tela não respondeu (${rotulo(passo)})`);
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
  filaLog = filaLog.then(() => chrome.storage.local.set({ smsrioLog: [] }));
  registrar(`início: ${ids.join(", ")}`);
  const lista = escolhidos.map((r) => ({ id: r.id, nome: r.nome, estado: "fila", msg: "aguardando" }));
  await status(lista);
  const aba = await chrome.tabs.create({ url: "about:blank", active: true });
  try {
    for (let i = 0; i < escolhidos.length; i++) {
      const rel = escolhidos[i];
      registrar(`== ${rel.id}: abrindo ${rel.url.replace(SMSRIO_BASE, "")}`);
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
            chegou = new Promise((resolver) => { downloadEsperado = { relatorio: rel, resolver }; });
          }
          lista[i].msg = `passo ${n + 1} de ${rel.passos.length}: ${rotulo(passo)}`;
          await status(lista);
          const r = await rodarPasso(aba.id, passo);
          if (r.aviso) aviso = r.aviso;
        }
        // Espera o arquivo fazendo uma chamada por segundo: sem isso o navegador
        // desliga a extensão depois de 30 s parada e a espera se perde.
        lista[i].msg = "clicado; esperando o SMSRio gerar o arquivo...";
        await status(lista);
        let idArquivo, pronto = false;
        chegou.then((v) => { idArquivo = v; pronto = true; });
        const limite = Date.now() + rel.espera * 1000;
        while (!pronto) {
          if (Date.now() > limite) throw new Error("clicou em exportar, mas o arquivo não chegou");
          await chrome.storage.local.get("smsrioStatus");
          await dorme(1000);
        }
        const nome = await nomeDoArquivo(idArquivo);
        registrar(`OK ${rel.id}: ${nome}`);
        lista[i] = { ...lista[i], estado: "ok", msg: `baixado (${nome})` + (aviso ? ` — ${aviso}` : "") };
      } catch (e) {
        downloadEsperado = null;
        registrar(`ERRO ${rel.id}: ${e.message}`);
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
  if (msg && msg.tipo === "arquivo-parte") salvarCapturado(msg);
  if (msg && msg.tipo === "log-pagina") registrar(`  página: ${String(msg.texto).slice(0, 200)}`);
});

// Se o navegador reiniciou a extensão no meio, não deixa a lista presa em "andamento".
chrome.storage.local.get("smsrioStatus").then(({ smsrioStatus: l }) => {
  if (!rodando && l && l.some((s) => s.estado === "andamento" || s.estado === "fila"))
    status(l.map((s) => (s.estado === "andamento" || s.estado === "fila" ? { ...s, estado: "erro", msg: "interrompido: rode de novo" } : s)));
});
