"""Tests de base pour free_llm_mcp.py (aucun appel réseau)."""

import importlib
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

import free_llm_mcp


def load(monkeypatch, provider=None, model=None):
    """Recharge le module avec des variables d'environnement données."""
    for name in ("FREE_LLM_PROVIDER", "FREE_LLM_MODEL"):
        monkeypatch.delenv(name, raising=False)
    if provider:
        monkeypatch.setenv("FREE_LLM_PROVIDER", provider)
    if model:
        monkeypatch.setenv("FREE_LLM_MODEL", model)
    return importlib.reload(free_llm_mcp)


@pytest.fixture(autouse=True)
def restore_module():
    yield
    importlib.reload(free_llm_mcp)


def fake_response(text):
    return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=text))])


def test_providers_have_required_keys():
    for name, cfg in free_llm_mcp.PROVIDERS.items():
        assert cfg["base_url"].startswith("http"), name
        assert cfg["model"], name
        assert "key_env" in cfg, name


def test_default_provider_is_groq(monkeypatch):
    mod = load(monkeypatch)
    assert mod.PROVIDER == "groq"
    assert mod.DEFAULT_MODEL == mod.PROVIDERS["groq"]["model"]


def test_unknown_provider_exits(monkeypatch):
    with pytest.raises(SystemExit) as exc:
        load(monkeypatch, provider="inconnu")
    assert "inconnu" in str(exc.value)


def test_model_override(monkeypatch):
    mod = load(monkeypatch, provider="mistral", model="mon-modele")
    assert mod.DEFAULT_MODEL == "mon-modele"


def test_client_requires_api_key(monkeypatch):
    mod = load(monkeypatch, provider="groq")
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    with pytest.raises(RuntimeError, match="GROQ_API_KEY"):
        mod._client()


def test_client_ollama_needs_no_key(monkeypatch):
    mod = load(monkeypatch, provider="ollama")
    assert mod._client().api_key == "ollama"


def test_ask_free_llm_builds_messages(monkeypatch):
    mod = load(monkeypatch, provider="groq")
    client = MagicMock()
    client.chat.completions.create.return_value = fake_response("bonjour")
    monkeypatch.setattr(mod, "_client", lambda: client)

    result = mod.ask_free_llm("salut", system="sois bref")

    assert result == "bonjour"
    kwargs = client.chat.completions.create.call_args.kwargs
    assert kwargs["model"] == mod.DEFAULT_MODEL
    assert kwargs["messages"] == [
        {"role": "system", "content": "sois bref"},
        {"role": "user", "content": "salut"},
    ]


def test_ask_free_llm_without_system_and_custom_model(monkeypatch):
    mod = load(monkeypatch, provider="groq")
    client = MagicMock()
    client.chat.completions.create.return_value = fake_response(None)
    monkeypatch.setattr(mod, "_client", lambda: client)

    assert mod.ask_free_llm("salut", model="autre") == ""
    kwargs = client.chat.completions.create.call_args.kwargs
    assert kwargs["model"] == "autre"
    assert kwargs["messages"] == [{"role": "user", "content": "salut"}]


def test_ask_free_llm_returns_error_text(monkeypatch):
    mod = load(monkeypatch, provider="groq")
    client = MagicMock()
    client.chat.completions.create.side_effect = RuntimeError("quota dépassé")
    monkeypatch.setattr(mod, "_client", lambda: client)

    result = mod.ask_free_llm("salut")
    assert "Erreur du fournisseur groq" in result
    assert "quota dépassé" in result


def test_free_llm_info(monkeypatch):
    mod = load(monkeypatch, provider="ollama")
    info = mod.free_llm_info()
    assert "ollama" in info
    assert mod.DEFAULT_MODEL in info
    assert "localhost:11434" in info
