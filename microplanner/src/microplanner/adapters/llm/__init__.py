from microplanner.adapters.llm.base import LLMError, LLMProvider, LLMRefusalError, load_prompt

__all__ = ["LLMError", "LLMProvider", "LLMRefusalError", "build_llm", "load_prompt"]


def build_llm() -> LLMProvider:
    """Factory used by the app. Tests construct FakeLLM directly."""
    from microplanner.core.config import get_settings  # noqa: PLC0415  lazy: keep SDK import optional

    settings = get_settings()
    if settings.llm_provider == "claude":
        from microplanner.adapters.llm.claude import ClaudeProvider  # noqa: PLC0415

        key = settings.anthropic_api_key.get_secret_value() if settings.anthropic_api_key else None
        return ClaudeProvider(model=settings.llm_model, effort=settings.llm_effort, api_key=key)
    from microplanner.adapters.llm.fake import FakeLLM  # noqa: PLC0415

    return FakeLLM()
