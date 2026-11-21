"""Rule-Based Transformation (SRS 4.6).

Turns AI-suggested listing values into exact Amazon-style values with fixed,
versioned rules. Kept separate from the AI model so that predictable tasks give
the same result every time.

Quick use::

    from rule_based_transformation import transform_mapping

    result = transform_mapping(ai_mapping)      # uses the active rule set
    result.data                                  # transformed listing
    result.changes                               # original value, new value, rule name
    result.warnings                              # values no rule could handle
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Optional

from .engine import (
    DEFAULT_RULES_DIR,
    ChangeLogEntry,
    RuleEngine,
    TransformResult,
    WarningEntry,
)
from .errors import RuleSetError
from .handlers import Outcome, register_handler
from .ruleset import Rule, RuleSet, RuleSetRegistry, load_rule_set_file, parse_rule_set


def transform_mapping(mapping: Any, rules_dir: str | Path = DEFAULT_RULES_DIR,
                      version: Optional[str] = None) -> TransformResult:
    """One-call helper: load the active rule set and transform a single AI mapping."""
    return RuleEngine.from_registry(rules_dir, version).transform(mapping)


__all__ = [
    "ChangeLogEntry",
    "DEFAULT_RULES_DIR",
    "Outcome",
    "Rule",
    "RuleEngine",
    "RuleSet",
    "RuleSetError",
    "RuleSetRegistry",
    "TransformResult",
    "WarningEntry",
    "load_rule_set_file",
    "parse_rule_set",
    "register_handler",
    "transform_mapping",
]
