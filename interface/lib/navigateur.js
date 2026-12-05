// Pilote un vrai navigateur avec Playwright (installé par « npm install » dans interface/).
// Utilise Google Chrome s'il est installé, sinon le Chromium de Playwright.
// Sans Playwright, un mode « lecture seule » lit les pages par simple requête HTTP.

const MAX_TEXTE = 6000;

// Script exécuté dans la page : numérote les éléments interactifs visibles.
function scriptLecture() {
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const nomDe = (el) => (el.getAttribute('aria-label') || el.labels?.[0]?.innerText || el.getAttribute('placeholder')
    || el.innerText || el.value || el.getAttribute('name') || el.getAttribute('title') || el.id || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  const elements = [];
  let n = 0;
  document.querySelectorAll('a[href],button,input,select,textarea,[role=button],[role=link],[role=tab],[role=checkbox],[contenteditable=true]').forEach((el) => {
    if (!vis(el) || el.disabled) return;
    n += 1;
    el.setAttribute('data-qa-ref', String(n));
    const type = el.tagName === 'INPUT' ? `input:${el.type}` : (el.getAttribute('role') || el.tagName.toLowerCase());
    const info = { ref: n, type, libelle: nomDe(el) };
    if (el.tagName === 'SELECT') info.options = [...el.options].map((o) => o.text.trim()).slice(0, 15);
    if (el.tagName === 'A') info.href = el.getAttribute('href');
    if (el.required) info.obligatoire = true;
    elements.push(info);
  });
  return { titre: document.title, url: location.href, texte: document.body?.innerText || '', elements };
}

function scriptAccessibilite() {
  const pb = [];
  const ajoute = (critere, element, probleme) => pb.push({ critere, element, probleme });
  if (!document.documentElement.lang) ajoute('WCAG 3.1.1', 'html', 'Langue de la page absente');
  if (!document.title.trim()) ajoute('WCAG 2.4.2', 'title', 'Titre de page vide');
  document.querySelectorAll('img').forEach((img) => { if (!img.hasAttribute('alt')) ajoute('WCAG 1.1.1', img.outerHTML.slice(0, 80), 'Image sans alternative'); });
  document.querySelectorAll('input:not([type=hidden]),select,textarea').forEach((el) => {
    const nom = el.labels?.length || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.getAttribute('title');
    if (!nom) ajoute('WCAG 1.3.1 / 4.1.2', el.outerHTML.slice(0, 80), 'Champ sans étiquette');
  });
  document.querySelectorAll('button,a[href],[role=button]').forEach((el) => {
    const nom = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || el.querySelector('img[alt]')?.alt || '').trim();
    if (!nom) ajoute('WCAG 4.1.2', el.outerHTML.slice(0, 80), 'Bouton ou lien sans nom accessible');
  });
  let precedent = 0;
  document.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((h) => {
    const niv = Number(h.tagName[1]);
    if (precedent && niv > precedent + 1) ajoute('WCAG 1.3.1', h.outerHTML.slice(0, 80), `Saut de niveau de titre (h${precedent} → h${niv})`);
    precedent = niv;
  });
  if (!document.querySelector('h1')) ajoute('WCAG 1.3.1', 'page', 'Aucun titre h1');
  return pb;
}

function scriptPerf() {
  const nav = performance.getEntriesByType('navigation')[0];
  if (!nav) return {};
  return {
    ttfb_ms: Math.round(nav.responseStart - nav.requestStart),
    dom_pret_ms: Math.round(nav.domContentLoadedEventEnd - nav.startTime),
    chargement_ms: Math.round(nav.loadEventEnd - nav.startTime),
    poids_ko: Math.round((nav.transferSize || 0) / 1024),
    ressources: performance.getEntriesByType('resource').length,
  };
}

export class NavigateurPlaywright {
  constructor({ visible = true } = {}) {
    this.visible = visible;
    this.elements = [];
  }

  async demarrer() {
    if (this.page) return;
    const { chromium } = await import('playwright');
    try {
      this.navigateur = await chromium.launch({ channel: 'chrome', headless: !this.visible });
    } catch {
      this.navigateur = await chromium.launch({ headless: !this.visible });
    }
    this.contexte = await this.navigateur.newContext({ locale: 'fr-FR' });
    this.page = await this.contexte.newPage();
  }

  async ouvrir(url) {
    await this.demarrer();
    const rep = await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await this.page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
    return { statut: rep?.status() ?? null, url: this.page.url() };
  }

  async lirePage() {
    await this.demarrer();
    const r = await this.page.evaluate(scriptLecture);
    this.elements = r.elements;
    return { ...r, texte: r.texte.slice(0, MAX_TEXTE) };
  }

  libelle(ref) {
    return this.elements.find((e) => e.ref === Number(ref))?.libelle || '';
  }

  loc(ref) {
    return this.page.locator(`[data-qa-ref="${Number(ref)}"]`).first();
  }

  async apresAction() {
    await this.page.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => {});
    await this.page.waitForTimeout(300);
  }

  async cliquer(ref) { await this.loc(ref).click({ timeout: 10000 }); await this.apresAction(); return { url: this.page.url() }; }

  async saisir(ref, texte) { await this.loc(ref).fill(String(texte), { timeout: 10000 }); return { ok: true }; }

  async choisir(ref, valeur) { await this.loc(ref).selectOption({ label: String(valeur) }, { timeout: 10000 }); await this.apresAction(); return { ok: true }; }

  async capture() {
    const tampon = await this.page.screenshot({ type: 'jpeg', quality: 60 });
    return { mime: 'image/jpeg', base64: tampon.toString('base64') };
  }

  async auditAccessibilite() { return this.page.evaluate(scriptAccessibilite); }

  async mesuresPerf() { return this.page.evaluate(scriptPerf); }

  url() { return this.page?.url() || ''; }

  async fermer() { await this.navigateur?.close().catch(() => {}); this.page = null; }
}

// Repli sans Playwright : lecture seule.
export class NavigateurLecture {
  constructor({ fetchFn = globalThis.fetch } = {}) { this.fetchFn = fetchFn; this.courante = ''; this.html = ''; }

  async ouvrir(url) {
    const rep = await this.fetchFn(url, { redirect: 'follow' });
    this.html = await rep.text();
    this.courante = rep.url || url;
    return { statut: rep.status, url: this.courante };
  }

  async lirePage() {
    const titre = (this.html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').trim();
    const liens = [...this.html.matchAll(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)].slice(0, 60)
      .map((m, i) => ({ ref: i + 1, type: 'a', href: m[1], libelle: m[2].replace(/<[^>]+>/g, '').trim().slice(0, 80) }));
    const texte = this.html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return { titre, url: this.courante, texte: texte.slice(0, MAX_TEXTE), elements: liens, remarque: 'Mode lecture seule : Playwright non installé, aucun clic possible.' };
  }

  libelle() { return ''; }

  async indisponible() { throw new Error('Playwright non installé : lance « npm install » dans le dossier interface pour agir sur les pages.'); }

  cliquer() { return this.indisponible(); }
  saisir() { return this.indisponible(); }
  choisir() { return this.indisponible(); }
  capture() { return this.indisponible(); }
  auditAccessibilite() { return this.indisponible(); }
  mesuresPerf() { return this.indisponible(); }
  url() { return this.courante; }
  async fermer() {}
}

export async function creerNavigateur(options = {}) {
  try {
    await import('playwright');
    return new NavigateurPlaywright(options);
  } catch {
    return new NavigateurLecture(options);
  }
}
