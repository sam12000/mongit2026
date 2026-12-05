// Faux LLM et faux navigateur pour tester le moteur sans réseau.

export function fauxLLM({ composants = 2, echecSur = null, sansConclusion = [] } = {}) {
  const appels = [];
  const fn = async ({ fournisseur, modele, messages, outils }) => {
    appels.push({ fournisseur, modele, outils: outils.map((o) => o.nom) });
    const premier = messages[0].contenu[0].texte || '';
    const noms = outils.map((o) => o.nom);
    const usage = { entree: 1000, sortie: 100 };
    const outil = (nom, args) => ({ texte: '', appels: [{ id: `a${appels.length}`, nom, args }], usage, brut: null });
    if (noms.includes('terminer_exploration')) {
      if (messages.length === 1) return outil('lire_page', {});
      return outil('terminer_exploration', { nature: 'web', composants: Array.from({ length: composants }, (_, i) => ({ id: `C0${i + 1}-comp${i + 1}`, nom: `Composant ${i + 1}`, ou: `/page${i + 1}` })), ou_trouver: 'partout' });
    }
    if (premier.includes("Propose l'orchestre")) {
      return { texte: JSON.stringify({ orchestre: [
        { agent: 'testeur-fonctionnel', composants: ['C01-comp1', 'C02-comp2'], verifications: ['nominal', 'erreurs'], mission: 'Vérifier' },
        { agent: 'testeur-limites', composants: ['C01-comp1'], verifications: ['limites'], mission: 'Limites' },
        { agent: 'testeur-mobile', composants: ['C01-comp1'], verifications: ['mobile'], mission: 'Mobile' },
        { agent: 'inconnu', composants: ['C01-comp1'], verifications: ['nominal'] },
      ], preparateur: true, remarques: 'ok' }), appels: [], usage, brut: null };
    }
    if (premier.includes('Découpe ta mission')) {
      // Volontairement incomplet pour le testeur fonctionnel : C02 erreurs manque → trou à combler.
      const taches = premier.includes('Limites')
        ? [{ composant: 'C01-comp1', verification: 'limites', attendu: 'refus propre' }]
        : [{ composant: 'C01-comp1', verification: 'nominal', attendu: 'fonctionne', preparation: true }, { composant: 'C01-comp1', verification: 'erreurs', attendu: 'refus' }, { composant: 'C02-comp2', verification: 'nominal', attendu: 'fonctionne' }];
      return { texte: `\`\`\`json\n${JSON.stringify({ taches })}\n\`\`\``, appels: [], usage, brut: null };
    }
    if (noms.includes('terminer_preparation')) return outil('terminer_preparation', { donnee: 'compte QA-AUTO-1', comment: 'fabriqué', donnees_creees: 'QA-AUTO-1', recette: 'inscription' });
    if (noms.includes('terminer_tache')) {
      const tache = premier.match(/TÂCHE (\S+)/)?.[1];
      if (sansConclusion.includes(tache) && !modele.includes('sonnet')) return { texte: 'je réfléchis', appels: [], usage, brut: null };
      if (messages.length === 1) return outil('cliquer', { ref: 1, raison: 'tester' });
      const echec = echecSur && premier.includes(echecSur);
      return outil('terminer_tache', { resultat: echec ? 'ECHEC' : 'RÉUSSI', attendu: 'ok', donnee_utilisee: 'QA-AUTO-1', details: 'vu', anomalie_gravite: echec ? 'majeure' : 'aucune', anomalie_description: echec ? 'message absent' : '' });
    }
    return { texte: 'Synthèse courte.\n- reco', appels: [], usage, brut: null };
  };
  fn.appels = appels;
  return fn;
}

export function fauxNavigateur() {
  return {
    actions: [],
    async ouvrir(url) { this.actions.push(['ouvrir', url]); return { statut: 200, url }; },
    async lirePage() { return { titre: 'Test', url: 'http://localhost/', texte: 'Bonjour', elements: [{ ref: 1, type: 'button', libelle: 'Valider' }] }; },
    libelle() { return 'Valider'; },
    async cliquer(ref) { this.actions.push(['cliquer', ref]); return { url: 'http://localhost/' }; },
    async saisir() { return { ok: true }; },
    async choisir() { return { ok: true }; },
    async capture() { return { mime: 'image/jpeg', base64: '' }; },
    async auditAccessibilite() { return []; },
    async mesuresPerf() { return {}; },
    url() { return 'http://localhost/'; },
    async fermer() {},
  };
}
