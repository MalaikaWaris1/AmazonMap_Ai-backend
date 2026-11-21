"""Versioned rule sets and the registry that picks the active one.

On disk a rule set directory looks like this::

    rulesets/
        manifest.json          {"active_version": "1.0.0"}
        ruleset_1.0.0.json
        ruleset_1.1.0.json

Rule files are never edited in place once released: a change becomes a new
version, and ``manifest.json`` decides which version the engine uses. Rolling
back means changing one line in the manifest.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional

from .errors import RuleSetError
from .handlers import HANDLERS
from .paths import parse_path


@dataclass(frozen=True)
class Rule:
    name: str
    type: str
    fields: tuple[str, ...]
    params: dict
    enabled: bool = True
    description: str = ""


@dataclass(frozen=True)
class RuleSet:
    name: str
    version: str
    rules: tuple[Rule, ...]
    description: str = ""


def parse_rule_set(raw: Any, source: str = "rule set") -> RuleSet:
    """Validate a decoded rule set document and turn it into a ``RuleSet``."""
    if not isinstance(raw, dict):
        raise RuleSetError(f"{source}: top level must be a JSON object")
    version = raw.get("version")
    if not isinstance(version, str) or not version.strip():
        raise RuleSetError(f"{source}: 'version' is required and must be a string")
    rules_raw = raw.get("rules")
    if not isinstance(rules_raw, list) or not rules_raw:
        raise RuleSetError(f"{source}: 'rules' must be a non-empty list")

    rules: list[Rule] = []
    seen: set[str] = set()
    for position, entry in enumerate(rules_raw):
        if not isinstance(entry, dict):
            raise RuleSetError(f"{source}: rules[{position}] must be an object")
        name = entry.get("name")
        if not isinstance(name, str) or not name.strip():
            raise RuleSetError(f"{source}: rules[{position}] needs a 'name'")
        if name in seen:
            raise RuleSetError(f"{source}: duplicate rule name {name!r}")
        seen.add(name)

        rule_type = entry.get("type")
        if rule_type not in HANDLERS:
            raise RuleSetError(
                f"{source}: rule {name!r} has unknown type {rule_type!r} "
                f"(known: {sorted(HANDLERS)})"
            )

        fields = entry.get("fields")
        if not isinstance(fields, list) or not fields:
            raise RuleSetError(f"{source}: rule {name!r} needs a non-empty 'fields' list")
        for path in fields:
            try:
                parse_path(path)
            except ValueError as exc:
                raise RuleSetError(f"{source}: rule {name!r}: {exc}") from exc

        enabled = entry.get("enabled", True)
        if not isinstance(enabled, bool):
            raise RuleSetError(f"{source}: rule {name!r}: 'enabled' must be true or false")

        params = entry.get("params", {})
        if not isinstance(params, dict):
            raise RuleSetError(f"{source}: rule {name!r}: 'params' must be an object")
        checked = HANDLERS[rule_type].validate(name, params)

        rules.append(Rule(
            name=name,
            type=rule_type,
            fields=tuple(fields),
            params=checked,
            enabled=enabled,
            description=str(entry.get("description", "")),
        ))

    return RuleSet(
        name=str(raw.get("name", "rule-set")),
        version=version,
        rules=tuple(rules),
        description=str(raw.get("description", "")),
    )


def load_rule_set_file(path: str | Path) -> RuleSet:
    path = Path(path)
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise RuleSetError(f"rule set file not found: {path}") from exc
    except json.JSONDecodeError as exc:
        raise RuleSetError(f"{path.name}: not valid JSON ({exc})") from exc
    return parse_rule_set(raw, source=path.name)


def _version_key(version: str) -> tuple[int, ...]:
    return tuple(int(n) for n in re.findall(r"\d+", version))


class RuleSetRegistry:
    """Finds rule set versions in a directory and knows which one is active."""

    MANIFEST = "manifest.json"

    def __init__(self, directory: str | Path):
        self.directory = Path(directory)

    def active_version(self) -> str:
        manifest = self.directory / self.MANIFEST
        try:
            data = json.loads(manifest.read_text(encoding="utf-8"))
        except FileNotFoundError as exc:
            raise RuleSetError(f"no {self.MANIFEST} in {self.directory}") from exc
        except json.JSONDecodeError as exc:
            raise RuleSetError(f"{self.MANIFEST}: not valid JSON ({exc})") from exc
        version = data.get("active_version") if isinstance(data, dict) else None
        if not isinstance(version, str) or not version:
            raise RuleSetError(f"{self.MANIFEST}: 'active_version' is required")
        return version

    def available_versions(self) -> list[str]:
        versions = [
            p.stem[len("ruleset_"):] for p in self.directory.glob("ruleset_*.json")
        ]
        return sorted(versions, key=_version_key)

    def load(self, version: Optional[str] = None) -> RuleSet:
        """Load ``version``, or the active version from the manifest when omitted."""
        version = version or self.active_version()
        rule_set = load_rule_set_file(self.directory / f"ruleset_{version}.json")
        if rule_set.version != version:
            raise RuleSetError(
                f"ruleset_{version}.json declares version {rule_set.version!r}; "
                "the file name and the version inside must match"
            )
        return rule_set
