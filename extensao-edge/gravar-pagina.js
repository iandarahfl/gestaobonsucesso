// Roda dentro das páginas do SMSRio só para o mapeamento. Registra a estrutura dos passos:
// botões clicados (rótulo curto), campos preenchidos (nome e tipo; valor só se for data)
// e os NOMES dos campos das respostas JSON. Nunca registra valores de pacientes.
(() => {
  if (window.__hgbGravador) return;
  window.__hgbGravador = true;
  // Contador de requisições em andamento: a automação espera a página terminar de carregar os dados.
  const rede = (window.__hgbRede = { pendentes: 0, ultima: Date.now() });
  const comecou = () => { rede.pendentes++; rede.ultima = Date.now(); };
  const terminou = () => { rede.pendentes = Math.max(0, rede.pendentes - 1); rede.ultima = Date.now(); };
  const enviar = (item) => window.postMessage({ __hgb: 1, item: { ...item, pagina: location.pathname + location.hash.split("?")[0] } }, "*");
  const ROTULAVEL = "button,a,label,th,[role=button],[role=tab],[role=menuitem],[role=option],.v-btn,.v-tab,.v-list-item,.btn,.dropdown-item";
  const seguro = (t) => (t || "").replace(/\s+/g, " ").trim().slice(0, 40).replace(/\d{5,}/g, "#");

  function caminho(el) {
    const partes = [];
    for (let e = el, i = 0; e && e.nodeType === 1 && i < 4; e = e.parentElement, i++) {
      let p = e.tagName.toLowerCase();
      if (e.id) { p += "#" + e.id; partes.unshift(p); break; }
      const cls = [...e.classList].filter((c) => !/^(v-|theme--|elevation|ma-|pa-|mt-|mb-|ml-|mr-|px-|py-)/.test(c) || /^v-(btn|tab|select|text-field|menu|list-item|date)/.test(c)).slice(0, 3);
      if (cls.length) p += "." + cls.join(".");
      partes.unshift(p);
    }
    return partes.join(" > ");
  }

  function descrever(el) {
    const d = { tag: el.tagName.toLowerCase(), caminho: caminho(el) };
    for (const a of ["id", "name", "type", "placeholder", "aria-label", "title", "role"]) {
      const v = el.getAttribute(a);
      if (v) d[a] = seguro(v);
    }
    const rot = el.closest(ROTULAVEL);
    if (rot) d.texto = seguro(rot.innerText || rot.value);
    const lbl = el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (lbl) d.rotulo = seguro(lbl.innerText);
    const campo = el.closest(".v-input, .form-group, .q-field");
    if (campo && !d.rotulo) { const l = campo.querySelector("label"); if (l) d.rotulo = seguro(l.innerText); }
    return d;
  }

  document.addEventListener("click", (e) => {
    const el = e.target.closest(ROTULAVEL + ",input,select,textarea") || e.target;
    if (el.closest("td") && !el.closest(ROTULAVEL)) return; // célula de tabela: pode ter dado de paciente
    enviar({ evento: "clique", ...descrever(el) });
  }, true);

  document.addEventListener("change", (e) => {
    const el = e.target;
    if (!el.matches || !el.matches("input,select,textarea")) return;
    if (el.type === "password") return;
    const v = String(el.value || "");
    const data = /^\d{2}\/\d{2}\/\d{4}$|^\d{4}-\d{2}-\d{2}$|^\d{2}\/\d{4}$/.test(v);
    const d = { evento: "campo", ...descrever(el), valor: data ? v : `(${v.length} caracteres)` };
    if (el.tagName === "SELECT") d.opcoes = [...el.options].slice(0, 15).map((o) => seguro(o.text));
    enviar(d);
  }, true);

  function chaves(obj, prefixo = "", out = new Set(), nivel = 0) {
    if (nivel > 4 || obj === null || typeof obj !== "object") return out;
    if (Array.isArray(obj)) { if (obj.length) chaves(obj[0], prefixo + "[].", out, nivel + 1); return out; }
    for (const k of Object.keys(obj).slice(0, 80)) {
      if (/^\d+$/.test(k)) continue;
      out.add(prefixo + k);
      chaves(obj[k], prefixo + k + ".", out, nivel + 1);
    }
    return out;
  }
  function estrutura(texto) {
    try { const j = JSON.parse(texto); return { campos: [...chaves(j)].slice(0, 120), lista: Array.isArray(j) ? j.length : undefined }; }
    catch { return null; }
  }
  function corpo(b) {
    if (!b) return null;
    if (typeof b === "string") {
      const p = new URLSearchParams(b);
      const out = {};
      for (const [k, v] of p) { const e = estrutura(v); out[k] = e ? e.campos : `(${v.length} caracteres)`; }
      return Object.keys(out).length ? out : estrutura(b);
    }
    if (b instanceof FormData) {
      const out = {};
      for (const [k, v] of b) { const e = typeof v === "string" ? estrutura(v) : null; out[k] = e ? e.campos : "(valor)"; }
      return out;
    }
    return "(corpo)";
  }
  const urlCurta = (u) => { const x = new URL(u, location.href); return { host: x.host, caminho: x.pathname.replace(/\/\d{6,}/g, "/{n}"), parametros: [...x.searchParams.keys()] }; };

  const abrir = XMLHttpRequest.prototype.open, mandar = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__hgb = { metodo: m, ...urlCurta(u) }; return abrir.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function (b) {
    const info = this.__hgb;
    comecou();
    this.addEventListener("loadend", terminou);
    if (info) {
      info.corpo = corpo(b);
      this.addEventListener("load", () => {
        let t = "";
        try { t = this.responseType === "" || this.responseType === "text" ? this.responseText : (this.responseType === "json" ? JSON.stringify(this.response) : ""); } catch {}
        enviar({ evento: "resposta", ...info, status: this.status, resposta: estrutura(t) || `(${t.length} caracteres, não é JSON)` });
      });
    }
    return mandar.apply(this, arguments);
  };
  const buscar = window.fetch;
  window.fetch = async function (u, o = {}) {
    comecou();
    let r;
    try { r = await buscar.apply(this, arguments); } finally { terminou(); }
    try {
      const info = { metodo: o.method || "GET", ...urlCurta(typeof u === "string" ? u : u.url), corpo: corpo(o.body) };
      r.clone().text().then((t) => enviar({ evento: "resposta", ...info, status: r.status, resposta: estrutura(t) || `(${t.length} caracteres, não é JSON)` }));
    } catch {}
    return r;
  };
  // Guarda o Blob de cada endereço criado: a página costuma revogar o endereço logo depois do clique,
  // e aí não dá mais para lê-lo pelo endereço.
  const blobs = new Map();
  const criarUrl = URL.createObjectURL;
  URL.createObjectURL = function (b) {
    const url = criarUrl.apply(this, arguments);
    try { if (b instanceof Blob) { blobs.set(url, b); enviar({ evento: "arquivo", tipo: b.type, tamanho: b.size }); setTimeout(() => blobs.delete(url), 600000); } } catch {}
    return url;
  };
  // Durante a automação (window.__hgbCaptura), o arquivo que a página monta é entregue direto à extensão,
  // que salva pela API de downloads. Assim o navegador não segura o download por "vários arquivos automáticos".
  const LIMITE_CAPTURA = 150 * 1024 * 1024;
  const ehArquivo = (a) => a && a.hasAttribute && a.hasAttribute("download") && /^(blob|data):/.test(a.href || "");
  const logar = (texto) => window.postMessage({ __hgbLog: 1, texto }, "*");
  async function capturar(a) {
    logar(`captura iniciada: ${a.href.slice(0, 10)}… nome ${a.download || "(sem nome)"}`);
    try {
      const blob = blobs.get(a.href) || await (await fetch(a.href)).blob();
      if (blob.size > LIMITE_CAPTURA) { logar("arquivo grande demais para captura"); return false; }
      const dataUrl = await new Promise((ok, erro) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = erro; r.readAsDataURL(blob); });
      window.postMessage({ __hgbArquivo: 1, nome: a.download || "arquivo.xls", dataUrl }, "*");
      logar(`captura enviada: ${Math.round(blob.size / 1024)} KB`);
      return true;
    } catch (e) { logar(`ERRO na captura: ${e.message}`); return false; }
  }
  const clicarA = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (ehArquivo(this))
      enviar({ evento: "download", nome: seguro(this.download).replace(/[^\w.\- ]/g, "_"), tipoHref: this.href.split(":")[0] });
    if (window.__hgbCaptura && ehArquivo(this)) {
      const a = this, args = arguments;
      capturar(a).then((ok) => { if (!ok) clicarA.apply(a, args); });
      return;
    }
    return clicarA.apply(this, arguments);
  };
  window.addEventListener("click", (e) => {
    const a = e.target && e.target.closest && e.target.closest("a");
    if (!window.__hgbCaptura || !ehArquivo(a) || a.__hgbLiberado) return;
    e.preventDefault();
    capturar(a).then((ok) => { if (!ok) { a.__hgbLiberado = true; clicarA.call(a); } });
  }, true);
})();
