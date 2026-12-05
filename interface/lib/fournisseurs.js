// Couche fournisseur LLM interchangeable.
// Une seule fonction pour le reste de l'interface : appelerModele().
// Repris de l'ancienne extension, étendu aux API compatibles OpenAI (Mistral, Groq, Ollama).
// Chaque adaptateur traduit le format neutre ci-dessous vers l'API du fournisseur.
//
// Format neutre d'un message :
//   { role: 'user', contenu: [ {type:'texte', texte}, {type:'image', mime, base64},
//                              {type:'resultat', idAppel, nom, texte, image?} ] }
//   { role: 'assistant', contenu: [ {type:'texte', texte}, {type:'appel', id, nom, args} ],
//     brut: { fournisseur, data } }   // réponse d'origine, renvoyée telle quelle au même fournisseur
// Outil : { nom, description, schema }   (schema = JSON Schema)
// Réponse : { texte, appels:[{id,nom,args}], usage:{entree,sortie,cacheEcriture,cacheLecture}, brut, arret }

const ESSAIS_MAX = 2;
const CODES_A_REESSAYER = [429, 500, 502, 503, 529];

async function posterJson(fetchFn, url, entetes, corps, fournisseur) {
  for (let essai = 1; ; essai++) {
    const rep = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...entetes },
      body: JSON.stringify(corps),
    });
    if (rep.ok) return rep.json();
    const texte = (await rep.text()).slice(0, 400);
    if (essai < ESSAIS_MAX && CODES_A_REESSAYER.includes(rep.status)) {
      await new Promise((r) => setTimeout(r, 2000 * essai));
      continue;
    }
    throw new Error(`${fournisseur} a répondu ${rep.status} : ${texte}`);
  }
}

// ---------- Claude (Anthropic) ----------

function versAnthropic(messages) {
  return messages.map((m) => {
    if (m.role === 'assistant') {
      if (m.brut?.fournisseur === 'anthropic') return { role: 'assistant', content: m.brut.data };
      return {
        role: 'assistant',
        content: m.contenu.map((c) => (c.type === 'appel'
          ? { type: 'tool_use', id: c.id, name: c.nom, input: c.args }
          : { type: 'text', text: c.texte })),
      };
    }
    return {
      role: 'user',
      content: m.contenu.map((c) => {
        if (c.type === 'texte') return { type: 'text', text: c.texte };
        if (c.type === 'image') return { type: 'image', source: { type: 'base64', media_type: c.mime, data: c.base64 } };
        const contenu = [{ type: 'text', text: c.texte }];
        if (c.image) contenu.push({ type: 'image', source: { type: 'base64', media_type: c.image.mime, data: c.image.base64 } });
        return { type: 'tool_result', tool_use_id: c.idAppel, content: contenu };
      }),
    };
  });
}

async function appelerAnthropic({ modele, cle, systeme, messages, outils, maxSortie, fetchFn }) {
  const corps = {
    model: modele,
    max_tokens: maxSortie,
    // Le cache rend moins chers les appels suivants qui reprennent les mêmes consignes.
    system: [{ type: 'text', text: systeme, cache_control: { type: 'ephemeral' } }],
    messages: versAnthropic(messages),
  };
  if (outils.length) corps.tools = outils.map((o) => ({ name: o.nom, description: o.description, input_schema: o.schema }));
  const data = await posterJson(fetchFn, 'https://api.anthropic.com/v1/messages', {
    'x-api-key': cle,
    'anthropic-version': '2023-06-01',
  }, corps, 'Claude');
  const u = data.usage || {};
  return {
    texte: data.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n'),
    appels: data.content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, nom: b.name, args: b.input || {} })),
    usage: {
      entree: u.input_tokens || 0,
      sortie: u.output_tokens || 0,
      cacheEcriture: u.cache_creation_input_tokens || 0,
      cacheLecture: u.cache_read_input_tokens || 0,
    },
    brut: { fournisseur: 'anthropic', data: data.content },
    arret: data.stop_reason,
  };
}

// ---------- OpenAI (Chat Completions, aussi compatible avec d'autres API) ----------

function versOpenAI(systeme, messages) {
  const sortie = [{ role: 'system', content: systeme }];
  for (const m of messages) {
    if (m.role === 'assistant') {
      const texte = m.contenu.filter((c) => c.type === 'texte').map((c) => c.texte).join('\n');
      const appels = m.contenu.filter((c) => c.type === 'appel');
      const msg = { role: 'assistant', content: texte || null };
      if (appels.length) {
        msg.tool_calls = appels.map((c) => ({ id: c.id, type: 'function', function: { name: c.nom, arguments: JSON.stringify(c.args) } }));
      }
      sortie.push(msg);
      continue;
    }
    const images = [];
    const parties = [];
    for (const c of m.contenu) {
      if (c.type === 'resultat') {
        sortie.push({ role: 'tool', tool_call_id: c.idAppel, content: c.texte });
        if (c.image) images.push(c.image);
      } else if (c.type === 'texte') {
        parties.push({ type: 'text', text: c.texte });
      } else if (c.type === 'image') {
        images.push(c);
      }
    }
    // Un message « tool » ne porte que du texte : les captures suivent dans un message utilisateur.
    for (const img of images) parties.push({ type: 'image_url', image_url: { url: `data:${img.mime};base64,${img.base64}` } });
    if (parties.length) sortie.push({ role: 'user', content: parties });
  }
  return sortie;
}

async function appelerOpenAI({ modele, cle, systeme, messages, outils, maxSortie, fetchFn, baseUrl, nom = 'OpenAI', champMax = 'max_completion_tokens' }) {
  const corps = { model: modele, messages: versOpenAI(systeme, messages), [champMax]: maxSortie };
  if (outils.length) {
    corps.tools = outils.map((o) => ({ type: 'function', function: { name: o.nom, description: o.description, parameters: o.schema } }));
  }
  const url = `${(baseUrl || 'https://api.openai.com/v1').replace(/\/$/, '')}/chat/completions`;
  const data = await posterJson(fetchFn, url, cle ? { authorization: `Bearer ${cle}` } : {}, corps, nom);
  const msg = data.choices?.[0]?.message || {};
  const u = data.usage || {};
  const enCache = u.prompt_tokens_details?.cached_tokens || 0;
  return {
    texte: msg.content || '',
    appels: (msg.tool_calls || []).map((t) => ({ id: t.id, nom: t.function.name, args: lireJson(t.function.arguments) })),
    usage: { entree: (u.prompt_tokens || 0) - enCache, sortie: u.completion_tokens || 0, cacheEcriture: 0, cacheLecture: enCache },
    brut: { fournisseur: 'openai', data: msg },
    arret: data.choices?.[0]?.finish_reason,
  };
}

function lireJson(texte) {
  try { return JSON.parse(texte || '{}'); } catch { return {}; }
}

// ---------- Gemini (Google) ----------

// Gemini attend des types en majuscules et refuse certains mots-clés du JSON Schema.
export function schemaVersGemini(schema) {
  if (Array.isArray(schema)) return schema.map(schemaVersGemini);
  if (!schema || typeof schema !== 'object') return schema;
  const sortie = {};
  for (const [cle, valeur] of Object.entries(schema)) {
    if (cle === 'additionalProperties' || cle === '$schema') continue;
    if (cle === 'type' && typeof valeur === 'string') sortie.type = valeur.toUpperCase();
    else if (cle === 'properties') sortie.properties = Object.fromEntries(Object.entries(valeur).map(([k, v]) => [k, schemaVersGemini(v)]));
    else sortie[cle] = schemaVersGemini(valeur);
  }
  return sortie;
}

function versGemini(messages) {
  return messages.map((m) => {
    if (m.role === 'assistant') {
      // On renvoie les parties d'origine : les modèles Gemini récents exigent leurs signatures de pensée.
      if (m.brut?.fournisseur === 'gemini') return { role: 'model', parts: m.brut.data };
      return {
        role: 'model',
        parts: m.contenu.map((c) => (c.type === 'appel' ? { functionCall: { name: c.nom, args: c.args } } : { text: c.texte })),
      };
    }
    const parts = [];
    for (const c of m.contenu) {
      if (c.type === 'texte') parts.push({ text: c.texte });
      else if (c.type === 'image') parts.push({ inlineData: { mimeType: c.mime, data: c.base64 } });
      else {
        parts.push({ functionResponse: { name: c.nom, response: { resultat: c.texte } } });
        if (c.image) parts.push({ inlineData: { mimeType: c.image.mime, data: c.image.base64 } });
      }
    }
    return { role: 'user', parts };
  });
}

async function appelerGemini({ modele, cle, systeme, messages, outils, maxSortie, fetchFn }) {
  const corps = {
    systemInstruction: { parts: [{ text: systeme }] },
    contents: versGemini(messages),
    generationConfig: { maxOutputTokens: maxSortie },
  };
  if (outils.length) {
    corps.tools = [{ functionDeclarations: outils.map((o) => ({ name: o.nom, description: o.description, parameters: schemaVersGemini(o.schema) })) }];
  }
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modele)}:generateContent`;
  const data = await posterJson(fetchFn, url, { 'x-goog-api-key': cle }, corps, 'Gemini');
  const cand = data.candidates?.[0];
  const parts = cand?.content?.parts || [];
  const u = data.usageMetadata || {};
  const enCache = u.cachedContentTokenCount || 0;
  return {
    texte: parts.filter((p) => p.text && !p.thought).map((p) => p.text).join('\n'),
    appels: parts.filter((p) => p.functionCall).map((p, i) => ({
      id: p.functionCall.id || `appel-${Date.now()}-${i}`,
      nom: p.functionCall.name,
      args: p.functionCall.args || {},
    })),
    usage: {
      entree: (u.promptTokenCount || 0) - enCache,
      // Les jetons de réflexion sont facturés comme de la sortie.
      sortie: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0),
      cacheEcriture: 0,
      cacheLecture: enCache,
    },
    brut: { fournisseur: 'gemini', data: parts },
    arret: cand?.finishReason,
  };
}

// ---------- Point d'entrée unique ----------

// Fournisseurs qui parlent le format OpenAI (Chat Completions).
export const COMPATIBLES_OPENAI = {
  mistral: { nom: 'Mistral', baseUrl: 'https://api.mistral.ai/v1' },
  groq: { nom: 'Groq', baseUrl: 'https://api.groq.com/openai/v1' },
  ollama: { nom: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', sansCle: true },
};

const ADAPTATEURS = {
  anthropic: appelerAnthropic,
  openai: appelerOpenAI,
  gemini: appelerGemini,
  ...Object.fromEntries(Object.entries(COMPATIBLES_OPENAI).map(([id, f]) => [id, (args) => appelerOpenAI({
    ...args, nom: f.nom, baseUrl: args.baseUrl || f.baseUrl, champMax: 'max_tokens',
  })])),
};

export async function appelerModele({
  fournisseur, modele, cle, systeme, messages, outils = [], maxSortie = 1500,
  fetchFn = globalThis.fetch.bind(globalThis), baseUrl,
}) {
  const adaptateur = ADAPTATEURS[fournisseur];
  if (!adaptateur) throw new Error(`Fournisseur inconnu : ${fournisseur}`);
  if (!cle && !COMPATIBLES_OPENAI[fournisseur]?.sansCle) throw new Error(`Aucune clé API enregistrée pour ${fournisseur}.`);
  return adaptateur({ modele, cle, systeme, messages, outils, maxSortie, fetchFn, baseUrl });
}

// Remet la réponse au format neutre pour l'historique de la conversation.
export function messageAssistant(reponse) {
  const contenu = [];
  if (reponse.texte) contenu.push({ type: 'texte', texte: reponse.texte });
  for (const a of reponse.appels) contenu.push({ type: 'appel', id: a.id, nom: a.nom, args: a.args });
  return { role: 'assistant', contenu, brut: reponse.brut };
}
