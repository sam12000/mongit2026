// Fonctions injectées dans l'onglet de recette avec chrome.scripting.executeScript.
// Chacune doit rester autonome : aucune variable extérieure, car elle est sérialisée.

// Instantané compact de la page : peu de jetons, mais assez pour agir.
export function instantanePage(maxElements) {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const propre = (t, n = 80) => (t || '').replace(/\s+/g, ' ').trim().slice(0, n);
  // Texte de l'étiquette sans celui des champs qu'elle contient (options d'une liste, valeur saisie…).
  const texteEtiquette = (label) => {
    const copie = label.cloneNode(true);
    copie.querySelectorAll('select, input, textarea, button').forEach((c) => c.remove());
    return copie.textContent;
  };
  const libelleDe = (el) => {
    if (el.labels && el.labels[0]) return propre(texteEtiquette(el.labels[0]));
    return propre(el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.innerText
      || el.getAttribute('title') || el.getAttribute('name') || el.value || el.getAttribute('alt'));
  };
  document.querySelectorAll('[data-qa-ref]').forEach((el) => el.removeAttribute('data-qa-ref'));

  const selecteur = 'a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=link], [role=tab], [role=checkbox], [role=menuitem], [contenteditable=true], summary';
  const lignes = [];
  let n = 0;
  for (const el of document.querySelectorAll(selecteur)) {
    if (n >= maxElements) break;
    if (!visible(el) || el.disabled) continue;
    n += 1;
    el.setAttribute('data-qa-ref', String(n));
    const tag = el.tagName.toLowerCase();
    const testid = el.getAttribute('data-testid') ? ` testid=${el.getAttribute('data-testid')}` : '';
    let ligne;
    if (tag === 'a') ligne = `lien « ${libelleDe(el)} » → ${propre(el.getAttribute('href'), 60)}`;
    else if (tag === 'select') {
      const opts = [...el.options].slice(0, 12).map((o) => propre(o.text, 30)).join(' | ');
      ligne = `liste « ${libelleDe(el)} » = ${propre(el.options[el.selectedIndex]?.text, 30)} [${opts}]`;
    } else if (tag === 'input' || tag === 'textarea') {
      const type = el.type || 'text';
      const valeur = type === 'password' ? (el.value ? '••••' : '') : propre(el.value, 40);
      const coche = ['checkbox', 'radio'].includes(type) ? (el.checked ? ' coché' : ' non coché') : '';
      ligne = `champ ${type} « ${libelleDe(el)} »${valeur ? ` = ${valeur}` : ''}${coche}`;
    } else ligne = `bouton « ${libelleDe(el)} »`;
    lignes.push(`[${n}] ${ligne}${testid}`);
  }

  const titres = [...document.querySelectorAll('h1, h2, h3')].filter(visible).slice(0, 15)
    .map((h) => `${h.tagName} ${propre(h.innerText, 70)}`);
  const alertes = [...document.querySelectorAll('[role=alert], .error, .alert, .notice, .message')]
    .filter(visible).slice(0, 5).map((a) => propre(a.innerText, 120)).filter(Boolean);
  const texte = propre((document.querySelector('main') || document.body).innerText, 1500);

  return [
    `URL : ${location.href}`,
    `Titre : ${document.title}`,
    titres.length ? `Titres :\n${titres.join('\n')}` : '',
    alertes.length ? `Messages affichés :\n${alertes.join('\n')}` : '',
    `Éléments utilisables (${n}${n >= maxElements ? ', liste tronquée' : ''}) :\n${lignes.join('\n')}`,
    `Texte visible (début) :\n${texte}`,
  ].filter(Boolean).join('\n\n');
}

export function decrireRef(ref) {
  const el = document.querySelector(`[data-qa-ref="${ref}"]`);
  if (!el) return null;
  let etiquette = '';
  if (el.labels && el.labels[0]) {
    const copie = el.labels[0].cloneNode(true);
    copie.querySelectorAll('select, input, textarea, button').forEach((c) => c.remove());
    etiquette = copie.textContent;
  }
  const champ = ['input', 'select', 'textarea'].includes(el.tagName.toLowerCase());
  const t = (el.getAttribute('aria-label') || etiquette || (champ ? el.getAttribute('placeholder') || el.getAttribute('name') : el.innerText || el.value)
    || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
  const envoi = el.form && el.form.querySelector('[type=submit], button:not([type=button])');
  const libelleEnvoi = envoi ? (envoi.innerText || envoi.value || '').replace(/\s+/g, ' ').trim().slice(0, 120) : '';
  return { tag: el.tagName.toLowerCase(), type: el.type || '', libelle: t.slice(0, 120), libelleEnvoi };
}

export function cliquerRef(ref) {
  const el = document.querySelector(`[data-qa-ref="${ref}"]`);
  if (!el) return { ok: false, message: `Élément ${ref} introuvable : relis la page.` };
  el.scrollIntoView({ block: 'center' });
  el.click();
  return { ok: true, message: `Clic sur l'élément ${ref}.` };
}

export function saisirRef(ref, texte, valider) {
  const el = document.querySelector(`[data-qa-ref="${ref}"]`);
  if (!el) return { ok: false, message: `Élément ${ref} introuvable : relis la page.` };
  el.scrollIntoView({ block: 'center' });
  el.focus();
  if (el.isContentEditable) {
    el.textContent = texte;
  } else if (el.type === 'checkbox' || el.type === 'radio') {
    el.click();
  } else {
    // Passe par le setter natif pour que React, Vue, etc. voient la valeur.
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, texte);
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  if (valider) {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    if (el.form) el.form.requestSubmit ? el.form.requestSubmit() : el.form.submit();
  }
  return { ok: true, message: `Saisie dans l'élément ${ref}.` };
}

export function choisirRef(ref, valeur) {
  const el = document.querySelector(`[data-qa-ref="${ref}"]`);
  if (!el || el.tagName !== 'SELECT') return { ok: false, message: `Liste ${ref} introuvable.` };
  const opt = [...el.options].find((o) => o.text.trim() === valeur || o.value === valeur)
    || [...el.options].find((o) => o.text.toLowerCase().includes(String(valeur).toLowerCase()));
  if (!opt) return { ok: false, message: `Option « ${valeur} » absente.` };
  el.value = opt.value;
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return { ok: true, message: `Option « ${opt.text.trim()} » choisie.` };
}

export function defiler(sens) {
  window.scrollBy(0, sens === 'haut' ? -window.innerHeight * 0.8 : window.innerHeight * 0.8);
  return { ok: true, message: `Défilement vers le ${sens}.` };
}

export async function mesuresPerf() {
  const nav = performance.getEntriesByType('navigation')[0];
  const lcp = await new Promise((resolve) => {
    let valeur = null;
    try {
      const obs = new PerformanceObserver((l) => { const e = l.getEntries().at(-1); if (e) valeur = e.startTime; });
      obs.observe({ type: 'largest-contentful-paint', buffered: true });
      setTimeout(() => { obs.disconnect(); resolve(valeur); }, 300);
    } catch { resolve(null); }
  });
  const ressources = performance.getEntriesByType('resource');
  const lentes = [...ressources].sort((a, b) => b.duration - a.duration).slice(0, 5)
    .map((r) => `${Math.round(r.duration)} ms ${r.name.slice(0, 100)}`);
  const ms = (v) => (v == null ? 'n.c.' : `${Math.round(v)} ms`);
  return [
    `Page : ${location.href}`,
    nav ? `Premier octet (TTFB) : ${ms(nav.responseStart - nav.startTime)}` : '',
    nav ? `DOM prêt : ${ms(nav.domContentLoadedEventEnd - nav.startTime)}` : '',
    nav ? `Chargement complet : ${ms(nav.loadEventEnd - nav.startTime)}` : '',
    `Plus grand affichage (LCP) : ${ms(lcp)}`,
    `Ressources : ${ressources.length}, ${Math.round(ressources.reduce((s, r) => s + (r.transferSize || 0), 0) / 1024)} Ko transférés`,
    `Plus lentes :\n${lentes.join('\n')}`,
  ].filter(Boolean).join('\n');
}

// Requête faite depuis la page, avec la session du client de test connecté.
export async function requeteDepuisPage(methode, url, corps, entetes) {
  try {
    const rep = await fetch(url, {
      method: methode,
      headers: corps ? { 'content-type': 'application/json', ...(entetes || {}) } : (entetes || {}),
      body: corps ? (typeof corps === 'string' ? corps : JSON.stringify(corps)) : undefined,
      credentials: 'include',
    });
    const texte = await rep.text();
    const utiles = ['content-type', 'cache-control', 'location'];
    const h = utiles.map((k) => (rep.headers.get(k) ? `${k}: ${rep.headers.get(k)}` : '')).filter(Boolean).join('\n');
    return `HTTP ${rep.status} ${rep.statusText}\n${h}\n\n${texte.slice(0, 3000)}${texte.length > 3000 ? '\n[réponse tronquée]' : ''}`;
  } catch (e) {
    return `Échec de la requête : ${e.message}`;
  }
}

// Surligne l'élément visé pendant que la personne valide l'action.
export function surligner(ref) {
  document.querySelectorAll('[data-qa-surligne]').forEach((e) => { e.style.outline = e.dataset.qaSurligne; e.removeAttribute('data-qa-surligne'); });
  if (ref == null) return true;
  const el = document.querySelector(`[data-qa-ref="${ref}"]`);
  if (!el) return false;
  el.dataset.qaSurligne = el.style.outline || '';
  el.style.outline = '3px solid #ff6d00';
  el.style.outlineOffset = '2px';
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  return true;
}

// Contrôles d'accessibilité automatiques simples (inspirés des critères RGAA / WCAG).
export function auditAccessibilite() {
  const propre = (t) => (t || '').replace(/\s+/g, ' ').trim();
  const probs = [];
  if (!document.documentElement.lang) probs.push('Page sans attribut lang (WCAG 3.1.1).');
  if (!propre(document.title)) probs.push('Page sans titre (WCAG 2.4.2).');
  document.querySelectorAll('img').forEach((img) => {
    if (!img.hasAttribute('alt')) probs.push(`Image sans attribut alt : ${img.getAttribute('src')?.slice(0, 60)} (WCAG 1.1.1).`);
  });
  document.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]), select, textarea').forEach((el) => {
    const nom = (el.labels && el.labels.length) || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.getAttribute('title');
    if (!nom) probs.push(`Champ sans libellé : ${el.outerHTML.slice(0, 80)} (WCAG 1.3.1, 4.1.2).`);
  });
  document.querySelectorAll('button, a[href], [role=button]').forEach((el) => {
    const nom = propre(el.innerText) || el.getAttribute('aria-label') || el.getAttribute('title') || el.querySelector('img[alt]')?.alt;
    if (!nom) probs.push(`${el.tagName.toLowerCase()} sans nom accessible : ${el.outerHTML.slice(0, 80)} (WCAG 4.1.2).`);
  });
  let precedent = 0;
  document.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach((h) => {
    const n = Number(h.tagName[1]);
    if (precedent && n > precedent + 1) probs.push(`Saut de niveau de titre : h${precedent} puis h${n} « ${propre(h.innerText).slice(0, 40)} » (RGAA 9.1).`);
    precedent = n;
  });
  if (!document.querySelector('h1')) probs.push('Aucun titre de niveau 1 (RGAA 9.1).');
  // Contraste approximatif sur les textes visibles.
  const rgb = (c) => (c.match(/[\d.]+/g) || []).map(Number);
  const lum = ([r, g, b]) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const fond = (el) => {
    for (let e = el; e; e = e.parentElement) {
      const c = rgb(getComputedStyle(e).backgroundColor);
      if (c.length >= 3 && (c.length < 4 || c[3] > 0.5)) return c;
    }
    return [255, 255, 255];
  };
  let vus = 0;
  for (const el of document.querySelectorAll('p, span, a, button, label, li, td, h1, h2, h3, small')) {
    if (vus >= 60 || !propre(el.innerText) || el.children.length > 2) continue;
    vus += 1;
    const s = getComputedStyle(el);
    const l1 = lum(rgb(s.color)); const l2 = lum(fond(el));
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    const grand = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.6 && Number(s.fontWeight) >= 700);
    if (ratio < (grand ? 3 : 4.5)) probs.push(`Contraste ${ratio.toFixed(1)}:1 insuffisant pour « ${propre(el.innerText).slice(0, 40)} » (WCAG 1.4.3).`);
  }
  return `Page : ${location.href}\n${probs.length ? `${probs.length} problème(s) détecté(s) :\n- ${probs.slice(0, 40).join('\n- ')}` : 'Aucun problème détecté par les contrôles automatiques.'}`;
}
