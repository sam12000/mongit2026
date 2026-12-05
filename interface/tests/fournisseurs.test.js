import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appelerModele, messageAssistant, schemaVersGemini } from '../lib/fournisseurs.js';
import { moinsCher, calculerCout, trouverModele } from '../lib/catalogue.js';

// Faux fetch qui enregistre la requête et renvoie une réponse préparée.
function fauxFetch(reponse, status = 200) {
  const appels = [];
  const fn = async (url, init) => {
    appels.push({ url, init, corps: JSON.parse(init.body) });
    return { ok: status < 400, status, json: async () => reponse, text: async () => JSON.stringify(reponse) };
  };
  fn.appels = appels;
  return fn;
}

const outils = [{ nom: 'cliquer', description: 'Clique', schema: { type: 'object', properties: { ref: { type: 'integer' } }, required: ['ref'], additionalProperties: false } }];
const messages = [
  { role: 'user', contenu: [{ type: 'texte', texte: 'Teste le formulaire' }] },
  { role: 'assistant', contenu: [{ type: 'appel', id: 'a1', nom: 'cliquer', args: { ref: 3 } }] },
  { role: 'user', contenu: [{ type: 'resultat', idAppel: 'a1', nom: 'cliquer', texte: 'Clic fait', image: { mime: 'image/jpeg', base64: 'AAA' } }] },
];

test('Claude : format de requête, appel d\'outil et usage avec cache', async () => {
  const f = fauxFetch({
    content: [{ type: 'text', text: 'Je clique' }, { type: 'tool_use', id: 't9', name: 'cliquer', input: { ref: 5 } }],
    usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 900, cache_creation_input_tokens: 0 },
    stop_reason: 'tool_use',
  });
  const r = await appelerModele({ fournisseur: 'anthropic', modele: 'claude-haiku-5-5', cle: 'k', systeme: 'S', messages, outils, fetchFn: f });
  const { url, init, corps } = f.appels[0];
  assert.equal(url, 'https://api.anthropic.com/v1/messages');
  assert.equal(init.headers['x-api-key'], 'k');
  assert.equal(init.headers['anthropic-dangerous-direct-browser-access'], undefined);
  assert.equal(corps.tools[0].input_schema.type, 'object');
  assert.equal(corps.messages[1].content[0].type, 'tool_use');
  assert.equal(corps.messages[2].content[0].type, 'tool_result');
  assert.equal(corps.messages[2].content[0].content[1].type, 'image');
  assert.deepEqual(r.appels, [{ id: 't9', nom: 'cliquer', args: { ref: 5 } }]);
  assert.deepEqual(r.usage, { entree: 100, sortie: 20, cacheEcriture: 0, cacheLecture: 900 });
  // La réponse d'origine est renvoyée telle quelle au tour suivant.
  const suite = messageAssistant(r);
  assert.equal(suite.brut.fournisseur, 'anthropic');
});

test('OpenAI : messages tool, image dans un message utilisateur, cache déduit', async () => {
  const f = fauxFetch({
    choices: [{ message: { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'cliquer', arguments: '{"ref":2}' } }] }, finish_reason: 'tool_calls' }],
    usage: { prompt_tokens: 1000, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 600 } },
  });
  const r = await appelerModele({ fournisseur: 'openai', modele: 'gpt-5-nano', cle: 'k', systeme: 'S', messages, outils, fetchFn: f });
  const { url, init, corps } = f.appels[0];
  assert.equal(url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(init.headers.authorization, 'Bearer k');
  assert.equal(corps.max_completion_tokens, 1500);
  assert.deepEqual(corps.messages.map((m) => m.role), ['system', 'user', 'assistant', 'tool', 'user']);
  assert.equal(corps.messages[2].tool_calls[0].function.arguments, '{"ref":3}');
  assert.equal(corps.messages[4].content[0].type, 'image_url');
  assert.deepEqual(r.appels, [{ id: 'c1', nom: 'cliquer', args: { ref: 2 } }]);
  assert.deepEqual(r.usage, { entree: 400, sortie: 50, cacheEcriture: 0, cacheLecture: 600 });
});

test('Gemini : schéma converti, signatures renvoyées, jetons de réflexion comptés', async () => {
  const partsModele = [{ functionCall: { name: 'cliquer', args: { ref: 7 } }, thoughtSignature: 'sig' }];
  const f = fauxFetch({
    candidates: [{ content: { role: 'model', parts: partsModele }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 30, thoughtsTokenCount: 70 },
  });
  const r = await appelerModele({ fournisseur: 'gemini', modele: 'gemini-2.5-flash-lite', cle: 'k', systeme: 'S', messages, outils, fetchFn: f });
  const { url, init, corps } = f.appels[0];
  assert.match(url, /models\/gemini-2\.5-flash-lite:generateContent$/);
  assert.equal(init.headers['x-goog-api-key'], 'k');
  const decl = corps.tools[0].functionDeclarations[0];
  assert.equal(decl.parameters.type, 'OBJECT');
  assert.equal(decl.parameters.properties.ref.type, 'INTEGER');
  assert.equal(decl.parameters.additionalProperties, undefined);
  assert.equal(corps.contents[2].parts[0].functionResponse.name, 'cliquer');
  assert.equal(r.appels[0].nom, 'cliquer');
  assert.equal(r.usage.sortie, 100);

  // Au tour suivant, les parties d'origine (avec la signature) repartent telles quelles.
  const f2 = fauxFetch({ candidates: [{ content: { parts: [{ text: 'fini' }] } }], usageMetadata: {} });
  await appelerModele({ fournisseur: 'gemini', modele: 'gemini-2.5-flash-lite', cle: 'k', systeme: 'S', messages: [...messages, messageAssistant(r)], outils, fetchFn: f2 });
  assert.equal(f2.appels[0].corps.contents[3].parts[0].thoughtSignature, 'sig');
});

test('erreur du fournisseur : message clair, sans la clé', async () => {
  const f = fauxFetch({ error: { message: 'invalid x-api-key' } }, 401);
  await assert.rejects(
    appelerModele({ fournisseur: 'anthropic', modele: 'claude-haiku-5-5', cle: 'secrete', systeme: 'S', messages, fetchFn: f }),
    (e) => e.message.includes('401') && !e.message.includes('secrete'),
  );
});

test('sans clé : refus avant tout appel réseau', async () => {
  await assert.rejects(appelerModele({ fournisseur: 'openai', modele: 'gpt-5-nano', cle: '', systeme: 'S', messages: [] }), /Aucune clé/);
});

test('schemaVersGemini garde les énumérations', () => {
  const s = schemaVersGemini({ type: 'object', properties: { sens: { type: 'string', enum: ['haut', 'bas'] } } });
  assert.deepEqual(s.properties.sens, { type: 'STRING', enum: ['haut', 'bas'] });
});

test('le moins cher : choisi parmi les fournisseurs qui ont une clé, dans la bonne gamme', () => {
  assert.equal(moinsCher('eco', ['anthropic', 'openai', 'gemini']).id, 'gpt-5-nano');
  assert.equal(moinsCher('eco', ['anthropic']).id, 'claude-haiku-5-5');
  assert.equal(moinsCher('eco', ['gemini']).id, 'gemini-2.5-flash-lite');
  assert.equal(moinsCher('raisonnement', ['anthropic', 'openai', 'gemini']).id, 'gemini-2.5-flash');
  assert.equal(moinsCher('raisonnement', ['anthropic']).id, 'claude-sonnet-5-5');
  assert.equal(moinsCher('eco', []), null);
  // Un prix modifié dans les réglages change le choix.
  const prixPerso = { 'openai:gpt-5-nano': { entree: 5, sortie: 5 }, 'openai:gpt-6-luna': { entree: 5, sortie: 5 } };
  assert.equal(moinsCher('eco', ['anthropic', 'openai'], { prixPerso }).id, 'claude-haiku-5-5');
});

test('calcul du coût, cache compris', () => {
  const haiku = trouverModele('anthropic', 'claude-haiku-5-5');
  const usd = calculerCout(haiku, { entree: 1_000_000, sortie: 1_000_000, cacheLecture: 1_000_000, cacheEcriture: 0 });
  assert.equal(Math.round(usd * 1000) / 1000, 0.61);
});

test('Mistral, Groq et Ollama passent par le format OpenAI avec leur adresse', async () => {
  const rep = { choices: [{ message: { content: 'ok', tool_calls: [{ id: 't1', function: { name: 'cliquer', arguments: '{"ref":2}' } }] }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 50, completion_tokens: 5 } };
  for (const [fournisseur, debut] of [['mistral', 'https://api.mistral.ai/v1/'], ['groq', 'https://api.groq.com/openai/v1/'], ['ollama', 'http://127.0.0.1:11434/v1/']]) {
    const f = fauxFetch(rep);
    const r = await appelerModele({ fournisseur, modele: 'm', cle: fournisseur === 'ollama' ? '' : 'k', systeme: 's', messages, outils, fetchFn: f });
    const { url, corps, init } = f.appels[0];
    assert.ok(url.startsWith(debut), url);
    assert.equal(corps.max_tokens, 1500);
    assert.equal(corps.max_completion_tokens, undefined);
    assert.equal(!!init.headers.authorization, fournisseur !== 'ollama');
    assert.deepEqual(r.appels[0], { id: 't1', nom: 'cliquer', args: { ref: 2 } });
  }
  await assert.rejects(appelerModele({ fournisseur: 'mistral', modele: 'm', cle: '', systeme: 's', messages, fetchFn: fauxFetch(rep) }), /Aucune clé/);
});

test('modèles locaux : jamais choisis automatiquement sans accord', () => {
  assert.notEqual(moinsCher('eco', ['ollama', 'groq']).fournisseur, 'ollama');
  assert.equal(moinsCher('eco', ['ollama', 'groq'], { localAuto: true }).fournisseur, 'ollama');
});
