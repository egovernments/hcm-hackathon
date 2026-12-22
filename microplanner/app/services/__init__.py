"""Business logic, one package per pipeline stage. Pure functions: data in, data out.

No network, no LangGraph, no global state. Dependencies (an LLM, a boundary source) arrive as arguments.
"""
