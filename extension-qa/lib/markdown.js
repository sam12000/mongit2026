// Petit rendu Markdown → HTML pour le rapport (titres, listes, tableaux, gras, code).
// Tout le texte est échappé d'abord : le rapport peut contenir du texte venu du site testé.

const echapper = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function enLigne(t) {
  return echapper(t)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}

export function markdownVersHtml(md) {
  const lignes = md.replace(/\r/g, '').split('\n');
  const html = [];
  let liste = null;
  const fermerListe = () => { if (liste) { html.push(`</${liste}>`); liste = null; } };

  for (let i = 0; i < lignes.length; i++) {
    const l = lignes[i];
    if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|[\s:|-]+\|\s*$/.test(lignes[i + 1] || '')) {
      fermerListe();
      const cellules = (x) => x.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      html.push('<table><thead><tr>', ...cellules(l).map((c) => `<th>${enLigne(c)}</th>`), '</tr></thead><tbody>');
      i += 2;
      while (i < lignes.length && /^\s*\|.*\|\s*$/.test(lignes[i])) {
        html.push('<tr>', ...cellules(lignes[i]).map((c) => `<td>${enLigne(c)}</td>`), '</tr>');
        i += 1;
      }
      i -= 1;
      html.push('</tbody></table>');
      continue;
    }
    const titre = l.match(/^(#{1,4})\s+(.*)$/);
    if (titre) { fermerListe(); html.push(`<h${titre[1].length}>${enLigne(titre[2])}</h${titre[1].length}>`); continue; }
    const puce = l.match(/^\s*[-*]\s+(.*)$/);
    const num = l.match(/^\s*\d+[.)]\s+(.*)$/);
    if (puce || num) {
      const type = puce ? 'ul' : 'ol';
      if (liste !== type) { fermerListe(); html.push(`<${type}>`); liste = type; }
      html.push(`<li>${enLigne((puce || num)[1])}</li>`);
      continue;
    }
    fermerListe();
    if (l.trim()) html.push(`<p>${enLigne(l)}</p>`);
  }
  fermerListe();
  return html.join('');
}
