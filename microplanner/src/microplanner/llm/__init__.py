from microplanner.llm.base import LLMError, LLMProvider, LLMRefusalError, load_prompt

__all__ = ["LLMError", "LLMProvider", "LLMRefusalError", "build_llm", "load_prompt"]


def build_llm() -> LLMProvider:
    """Factory used by the app. Tests construct FakeLLM directly."""
    from microplanner.config import get_settings  # noqa: PLC0415  lazy: keep SDK import optional

    settings = get_settings()
    if settings.llm_provider == "claude":
        from microplanner.llm.claude import ClaudeProvider  # noqa: PLC0415

        return ClaudeProvider(model=settings.llm_model, effort=settings.llm_effort)
    from microplanner.llm.fake import FakeLLM  # noqa: PLC0415

    return FakeLLM()
