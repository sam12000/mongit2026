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
  const libelleDe = (el) => {
    if (el.labels && el.labels[0]) return propre(el.labels[0].innerText);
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
  const t = (el.getAttribute('aria-label') || el.innerText || el.value || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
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
