"""Serveur MCP qui donne à Claude un outil pour interroger un LLM gratuit.

Claude reste le modèle principal ; il peut déléguer des tâches simples
(résumer, traduire, classer, deuxième avis...) à un LLM gratuit via l'outil
`ask_free_llm`.

Fournisseurs pris en charge (tous compatibles avec l'API OpenAI) :
groq, gemini, openrouter, mistral, ollama.
Choisir avec la variable FREE_LLM_PROVIDER (par défaut : groq).
"""

import os

from mcp.server.fastmcp import FastMCP
from openai import OpenAI

# Pour chaque fournisseur : adresse de l'API, variable de la clé, modèle par défaut.
PROVIDERS = {
    "groq": {
        "base_url": "https://api.groq.com/openai/v1",
        "key_env": "GROQ_API_KEY",
        "model": "llama-3.3-70b-versatile",
    },
    "gemini": {
        "base_url": "https://generativelanguage.googleapis.com/v1beta/openai/",
        "key_env": "GEMINI_API_KEY",
        "model": "gemini-2.5-flash",
    },
    "openrouter": {
        "base_url": "https://openrouter.ai/api/v1",
        "key_env": "OPENROUTER_API_KEY",
        "model": "meta-llama/llama-3.3-70b-instruct:free",
    },
    "mistral": {
        "base_url": "https://api.mistral.ai/v1",
        "key_env": "MISTRAL_API_KEY",
        "model": "mistral-small-latest",
    },
    "ollama": {
        "base_url": "http://localhost:11434/v1",
        "key_env": None,  # local : pas de clé nécessaire
        "model": "llama3.2",
    },
}

DEFAULT_PROVIDER = "groq"
TIMEOUT_SECONDS = 60


def _env(name: str, default: str = "") -> str:
    """Lit une variable d'environnement ; vide ou espaces = absente."""
    return (os.environ.get(name) or "").strip() or default


def _provider() -> str:
    """Nom du fournisseur choisi (lu à chaque appel, validé)."""
    name = _env("FREE_LLM_PROVIDER", DEFAULT_PROVIDER).lower()
    if name not in PROVIDERS:
        raise RuntimeError(
            f"FREE_LLM_PROVIDER inconnu : {name!r}. Choix : {', '.join(PROVIDERS)}"
        )
    return name


def _default_model() -> str:
    return _env("FREE_LLM_MODEL", PROVIDERS[_provider()]["model"])


mcp = FastMCP("free-llm")


def _client() -> OpenAI:
    provider = _provider()
    config = PROVIDERS[provider]
    key_env = config["key_env"]
    if key_env is None:
        api_key = "ollama"
    else:
        api_key = _env(key_env)
        if not api_key:
            raise RuntimeError(
                f"Clé manquante : définissez la variable {key_env} "
                f"(fournisseur {provider})."
            )
    return OpenAI(
        base_url=config["base_url"], api_key=api_key, timeout=TIMEOUT_SECONDS
    )


def _safe_provider() -> str:
    try:
        return _provider()
    except RuntimeError:
        return _env("FREE_LLM_PROVIDER")


@mcp.tool()
def ask_free_llm(
    prompt: str,
    system: str = "",
    model: str = "",
    temperature: float = 0.3,
    max_tokens: int = 1024,
) -> str:
    """Envoie une demande à un LLM gratuit et renvoie sa réponse texte.

    À utiliser pour des tâches simples à déléguer : résumé, traduction,
    reformulation, classement, extraction, ou pour obtenir un deuxième avis.

    Args:
        prompt: la demande à envoyer.
        system: consigne système facultative (rôle, style, format).
        model: modèle à utiliser ; vide = modèle par défaut du fournisseur.
        temperature: créativité (0 = précis, 1 = créatif).
        max_tokens: longueur maximale de la réponse.
    """
    if not prompt or not prompt.strip():
        return "Erreur : le prompt est vide."
    max_tokens = max(1, min(int(max_tokens), 8192))
    temperature = max(0.0, min(float(temperature), 2.0))

    messages = []
    if system:
        messages.append({"role": "system", "content": system})
    messages.append({"role": "user", "content": prompt})

    try:
        response = _client().chat.completions.create(
            model=model or _default_model(),
            messages=messages,
            temperature=temperature,
            max_tokens=max_tokens,
        )
    except Exception as exc:  # renvoyer l'erreur à Claude plutôt que planter
        return f"Erreur du fournisseur {_safe_provider()} : {exc}"

    if not response.choices:
        return "Erreur : le fournisseur n'a renvoyé aucune réponse."
    return response.choices[0].message.content or ""


@mcp.tool()
def free_llm_info() -> str:
    """Indique quel fournisseur et quel modèle gratuits sont configurés."""
    try:
        provider = _provider()
    except RuntimeError as exc:
        return f"Erreur : {exc}"
    key_env = PROVIDERS[provider]["key_env"]
    key_state = (
        "non requise"
        if key_env is None
        else f"{key_env} " + ("définie" if _env(key_env) else "MANQUANTE")
    )
    return (
        f"Fournisseur : {provider}\n"
        f"Modèle par défaut : {_default_model()}\n"
        f"Adresse : {PROVIDERS[provider]['base_url']}\n"
        f"Clé : {key_state}"
    )


if __name__ == "__main__":
    mcp.run()
