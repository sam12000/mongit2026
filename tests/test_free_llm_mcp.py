import json
import pathlib
import sys
from types import SimpleNamespace

import pytest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import free_llm_mcp as m  # noqa: E402

ENV_VARS = ["FREE_LLM_PROVIDER", "FREE_LLM_MODEL"] + [
    c["key_env"] for c in m.PROVIDERS.values() if c["key_env"]
]


@pytest.fixture(autouse=True)
def clean_env(monkeypatch):
    for name in ENV_VARS:
        monkeypatch.delenv(name, raising=False)


class FakeClient:
    """Faux client OpenAI qui mémorise l'appel reçu."""

    def __init__(self, content="réponse", choices=None):
        self.calls = []
        msg = SimpleNamespace(content=content)
        self._choices = [SimpleNamespace(message=msg)] if choices is None else choices
        self.chat = SimpleNamespace(
            completions=SimpleNamespace(create=self._create)
        )

    def _create(self, **kwargs):
        self.calls.append(kwargs)
        return SimpleNamespace(choices=self._choices)


def test_default_provider_is_groq():
    assert m._provider() == "groq"
    assert m._default_model() == m.PROVIDERS["groq"]["model"]


def test_provider_is_case_insensitive_and_empty_means_default(monkeypatch):
    monkeypatch.setenv("FREE_LLM_PROVIDER", "  GEMINI ")
    assert m._provider() == "gemini"
    monkeypatch.setenv("FREE_LLM_PROVIDER", "")
    assert m._provider() == "groq"


def test_unknown_provider_raises(monkeypatch):
    monkeypatch.setenv("FREE_LLM_PROVIDER", "nope")
    with pytest.raises(RuntimeError, match="inconnu"):
        m._provider()


def test_model_override(monkeypatch):
    monkeypatch.setenv("FREE_LLM_MODEL", "mon-modele")
    assert m._default_model() == "mon-modele"
    monkeypatch.setenv("FREE_LLM_MODEL", "")
    assert m._default_model() == m.PROVIDERS["groq"]["model"]


def test_missing_key_raises():
    with pytest.raises(RuntimeError, match="GROQ_API_KEY"):
        m._client()


def test_ollama_needs_no_key(monkeypatch):
    monkeypatch.setenv("FREE_LLM_PROVIDER", "ollama")
    assert m._client().base_url.host == "localhost"


def test_ask_returns_error_text_when_key_missing():
    out = m.ask_free_llm("bonjour")
    assert "GROQ_API_KEY" in out


def test_ask_sends_system_and_prompt(monkeypatch):
    fake = FakeClient("salut")
    monkeypatch.setattr(m, "_client", lambda: fake)
    assert m.ask_free_llm("bonjour", system="sois bref") == "salut"
    call = fake.calls[0]
    assert call["messages"] == [
        {"role": "system", "content": "sois bref"},
        {"role": "user", "content": "bonjour"},
    ]
    assert call["model"] == m.PROVIDERS["groq"]["model"]


def test_ask_clamps_parameters(monkeypatch):
    fake = FakeClient()
    monkeypatch.setattr(m, "_client", lambda: fake)
    m.ask_free_llm("x", temperature=9, max_tokens=10**9)
    assert fake.calls[0]["temperature"] == 2.0
    assert fake.calls[0]["max_tokens"] == 8192


def test_ask_rejects_empty_prompt():
    assert m.ask_free_llm("   ").startswith("Erreur")


def test_ask_handles_empty_choices_and_none_content(monkeypatch):
    monkeypatch.setattr(m, "_client", lambda: FakeClient(choices=[]))
    assert m.ask_free_llm("x").startswith("Erreur")
    monkeypatch.setattr(m, "_client", lambda: FakeClient(content=None))
    assert m.ask_free_llm("x") == ""


def test_ask_returns_provider_error(monkeypatch):
    def boom():
        raise ConnectionError("réseau coupé")

    monkeypatch.setattr(m, "_client", boom)
    out = m.ask_free_llm("x")
    assert "groq" in out and "réseau coupé" in out


def test_info_never_prints_the_key(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "gsk_super_secret")
    out = m.free_llm_info()
    assert "gsk_super_secret" not in out
    assert "GROQ_API_KEY définie" in out


def test_info_reports_bad_provider(monkeypatch):
    monkeypatch.setenv("FREE_LLM_PROVIDER", "nope")
    assert m.free_llm_info().startswith("Erreur")


def test_mcp_json_declares_every_env_var():
    cfg = json.loads((ROOT / ".mcp.json").read_text())
    env = cfg["mcpServers"]["free-llm"]["env"]
    for name in ENV_VARS:
        assert name in env, name
    assert all(v.startswith("${") for v in env.values()), "pas de clé en dur"


def test_env_example_has_no_secret_and_gitignore_protects_env():
    for line in (ROOT / ".env.example").read_text().splitlines():
        if "=" in line and not line.startswith("#"):
            assert line.split("=", 1)[1] in ("", "groq"), line
    ignore = (ROOT / ".gitignore").read_text().splitlines()
    assert ".env" in ignore
