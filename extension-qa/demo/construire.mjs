// Fabrique demo/equipe-qa-demo.html : le panneau de l'extension en une seule page,
// avec une boutique fictive et un faux modèle (aucun appel réseau, aucune clé).
// Usage : node demo/construire.mjs

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ici = dirname(fileURLToPath(import.meta.url));
const ext = join(ici, '..');
const lire = (f) => readFileSync(join(ext, f), 'utf8');

// Retire import/export pour concaténer les modules dans un seul script.
const sansModules = (src) => src
  .replace(/^import[\s\S]*?from\s+'[^']+';\s*$/gm, '')
  .replace(/^export (?=(async |function|const|class|let))/gm, '')
  .replace(/^export \{[^}]*\};?\s*$/gm, '');

const MODULES = ['lib/catalogue.js', 'lib/garde-fous.js', 'lib/page-actions.js', 'lib/markdown.js', 'lib/fournisseurs.js',
  'lib/agents.js', 'lib/outils.js', 'lib/campagne.js', 'lib/stockage.js', 'sidepanel.js'];

let code = MODULES.map((f) => `// ===== ${f} =====\n${sansModules(lire(f))}`).join('\n');

// Les téléchargements sont bloqués dans une page hébergée : l'export copie le rapport.
code = code.replace('function telecharger(nom, contenu, type) {',
  "function telecharger(nom, contenu, type) {\n  if (window.__DEMO) { navigator.clipboard.writeText(contenu).then(() => journal('Démo', `${nom} copié dans le presse-papiers.`), () => journal('Démo', 'copie refusée par le navigateur.')); return; }");

// Applications fictives + fonctions d'action de page, chargées dans le cadre.
const actions = `<script>${sansModules(lire('lib/page-actions.js'))}
window.__actions = { instantanePage, decrireRef, cliquerRef, saisirRef, choisirRef, defiler, mesuresPerf, requeteDepuisPage, surligner, auditAccessibilite };<\/script>`;
const pages = Object.fromEntries(['boutique', 'rh', 'banque'].map((a) => [a, readFileSync(join(ici, `${a}.html`), 'utf8') + actions]));
const pagesJson = JSON.stringify(pages).replace(/<\/script/gi, '<\\/script');

const html = lire('sidepanel.html');
const corpsPanneau = html.slice(html.indexOf('<body>') + 6, html.indexOf('<script type="module"'));

const page = `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Équipe QA – démo</title>
<style>
/* VOICE : outil de travail, sobre et précis.
   IDEA : un navigateur avec le panneau latéral de l'extension ouvert sur le site de recette.
   PICTURE : l'application testée à gauche, l'équipe d'agents qui agit dessus à droite.
   COLOUR and TYPE : celles du panneau (bleu d'action, vert recette, rouge production), system-ui.
   LAYOUT : deux colonnes au-dessus de 900 px, empilées en dessous. */
${lire('sidepanel.css')}
html, body { height: 100%; }
body { overflow: hidden; }
.demo { display: grid; grid-template-columns: minmax(0, 1fr) 400px; grid-template-rows: auto minmax(0, 1fr); height: 100vh; }
.demo-titre { grid-column: 1 / -1; display: flex; gap: 12px; align-items: baseline; flex-wrap: wrap; padding: 10px 16px; background: #1f2a44; color: #fff; }
.demo-titre strong { font-size: 15px; }
.demo-titre span { font-size: 12px; opacity: .85; }
.navigateur { display: flex; flex-direction: column; min-height: 0; border-right: 1px solid var(--bord); }
.barre { display: flex; gap: 8px; align-items: center; padding: 8px 10px; border-bottom: 1px solid var(--bord); background: var(--carte); flex-wrap: wrap; }
.adresse { flex: 1; min-width: 180px; padding: 6px 10px; border-radius: 16px; background: var(--fond); font-size: 12px; color: var(--discret); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.badge { font-size: 11px; font-weight: 700; padding: 2px 6px; border-radius: 4px; color: #fff; }
.barre select { width: auto; }
#boutique { flex: 1; border: 0; width: 100%; background: #fbf7f1; }
#panneau { overflow: auto; min-height: 0; background: var(--fond); }
#panneau header { position: sticky; top: 0; }
@media (max-width: 900px) {
  body { overflow: auto; }
  .demo { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto 460px auto; height: auto; }
  .navigateur { border-right: 0; border-bottom: 1px solid var(--bord); }
  #panneau { overflow: visible; }
}
</style>
</head>
<body>
<div class="demo">
  <div class="demo-titre"><strong>Équipe QA, version démo</strong><span>Trois applications fictives et faux modèles Claude, OpenAI et Gemini : aucun appel réel, aucune clé. Chaque action des agents t'est soumise : clique sur Valider pour la laisser faire.</span></div>
  <div class="navigateur">
    <div class="barre">
      <label class="case" style="margin:0">Application
        <select id="choix-app"><option value="rh">RH congés (donnée à fabriquer)</option><option value="banque">Banque (donnée à fabriquer)</option><option value="boutique">Boutique (donnée existante)</option></select>
      </label>
      <span id="adresse" class="adresse">https://recette.horizon-rh.fr/conges/a-valider</span>
      <span id="badge" class="badge" style="background:#2e7d32">OK</span>
      <label class="case" style="margin:0">Site
        <select id="choix-site"><option value="recette">recette</option><option value="prod">production</option></select>
      </label>
    </div>
    <iframe id="boutique" title="Application de recette testée"></iframe>
  </div>
  <div id="panneau">
${corpsPanneau}
  </div>
</div>
<script>
${lire('demo/shim.js')}
window.__PAGES = ${pagesJson};
document.getElementById('boutique').srcdoc = window.__PAGES.rh;
document.getElementById('demande').value = window.__APPS.rh.demande;
const changer = () => {
  const site = document.getElementById('choix-site').value;
  window.__changerSite(document.getElementById('choix-app').value, site);
  const b = document.getElementById('badge');
  b.textContent = site === 'prod' ? 'PROD' : 'OK';
  b.style.background = site === 'prod' ? '#c62828' : '#2e7d32';
};
document.getElementById('choix-site').addEventListener('change', changer);
document.getElementById('choix-app').addEventListener('change', changer);
</script>
<script type="module">
{
${code}
}
</script>
</body>
</html>
`;

writeFileSync(join(ici, 'equipe-qa-demo.html'), page);
console.log(`demo/equipe-qa-demo.html écrit (${Math.round(page.length / 1024)} Ko)`);
