"""The rule engine: applies the active rule set to an AI mapping.

Maps to SRS section 4.6.2:

* Stimulus "AI mapping completes"  -> ``RuleEngine.from_registry()`` loads the
  active rule set, ``transform()`` takes the AI mapping.
* Stimulus "a rule applies"        -> every change is appended to
  ``TransformResult.changes`` with the original value, the new value and the
  rule name.

The engine contains no model calls, no randomness, no clock and no network
access. Rules run in the order they appear in the rule set, so the same
mapping and rule set always give the same result.
"""

from __future__ import annotations

import copy
import json
import logging
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable, Optional

from .handlers import HANDLERS
from .paths import expand, format_path, get_at, parse_path, set_at
from .ruleset import RuleSet, RuleSetRegistry

logger = logging.getLogger("rule_based_transformation")

DEFAULT_RULES_DIR = Path(__file__).parent / "rulesets"


@dataclass(frozen=True)
class ChangeLogEntry:
    """One applied rule: what was there, what it became, and which rule did it."""

    field: str
    rule_name: str
    original_value: Any
    new_value: Any

    def to_dict(self) -> dict:
        return {
            "field": self.field,
            "rule_name": self.rule_name,
            "original_value": self.original_value,
            "new_value": self.new_value,
        }


@dataclass(frozen=True)
class WarningEntry:
    """A value a rule could not handle. The value is left exactly as the AI produced it."""

    field: str
    rule_name: str
    message: str

    def to_dict(self) -> dict:
        return {"field": self.field, "rule_name": self.rule_name, "message": self.message}


@dataclass
class TransformResult:
    data: Any
    changes: list[ChangeLogEntry] = field(default_factory=list)
    warnings: list[WarningEntry] = field(default_factory=list)
    rule_set_name: str = ""
    rule_set_version: str = ""

    def log_dict(self) -> dict:
        """The audit trail on its own (what changed, what could not be handled)."""
        return {
            "rule_set": {"name": self.rule_set_name, "version": self.rule_set_version},
            "changes": [c.to_dict() for c in self.changes],
            "warnings": [w.to_dict() for w in self.warnings],
        }

    def to_dict(self) -> dict:
        return {"data": self.data, **self.log_dict()}


def _same(a: Any, b: Any) -> bool:
    # JSON text comparison, so 2 and 2.0 count as different and nested values compare fully.
    return json.dumps(a, sort_keys=True, default=str) == json.dumps(b, sort_keys=True, default=str)


class RuleEngine:
    def __init__(self, rule_set: RuleSet):
        self.rule_set = rule_set

    @classmethod
    def from_registry(cls, directory: str | Path = DEFAULT_RULES_DIR,
                      version: Optional[str] = None) -> "RuleEngine":
        """Load the active rule set (or a specific version) from a rule set directory."""
        return cls(RuleSetRegistry(directory).load(version))

    def transform(self, mapping: Any) -> TransformResult:
        """Apply every enabled rule, in order, to a copy of ``mapping``."""
        data = copy.deepcopy(mapping)
        changes: list[ChangeLogEntry] = []
        warnings: list[WarningEntry] = []

        for rule in self.rule_set.rules:
            if not rule.enabled:
                continue
            handler = HANDLERS[rule.type]
            for path in rule.fields:
                # list() first: handlers replace values, and the walk must not see that.
                for concrete in list(expand(data, parse_path(path))):
                    label = format_path(concrete)
                    original = get_at(data, concrete)
                    try:
                        outcome = handler.apply(original, rule.params)
                    except Exception as exc:  # one bad value must not stop the batch
                        warnings.append(WarningEntry(
                            label, rule.name, f"rule failed: {type(exc).__name__}: {exc}"))
                        continue

                    if outcome.warning:
                        warnings.append(WarningEntry(label, rule.name, outcome.warning))
                    if not _same(original, outcome.value):
                        set_at(data, concrete, outcome.value)
                        entry = ChangeLogEntry(label, rule.name, original, outcome.value)
                        changes.append(entry)
                        logger.info("rule=%s field=%s original=%r new=%r",
                                    entry.rule_name, entry.field,
                                    entry.original_value, entry.new_value)

        return TransformResult(
            data=data,
            changes=changes,
            warnings=warnings,
            rule_set_name=self.rule_set.name,
            rule_set_version=self.rule_set.version,
        )

    def transform_many(self, mappings: Iterable[Any]) -> list[TransformResult]:
        return [self.transform(m) for m in mappings]
