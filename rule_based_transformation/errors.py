"""Exceptions raised by the rule-based transformation module."""


class RuleSetError(ValueError):
    """A rule set file is missing, malformed or internally inconsistent.

    Rule sets are validated when they are loaded, so a bad rule fails loudly
    before any product is processed instead of halfway through a batch.
    """
