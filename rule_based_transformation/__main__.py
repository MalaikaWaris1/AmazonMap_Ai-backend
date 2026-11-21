"""Command line entry point.

    python -m rule_based_transformation mapping.json -o out.json --log changes.json

The input may be one product (a JSON object) or a batch (a JSON list).
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from .engine import DEFAULT_RULES_DIR, RuleEngine
from .errors import RuleSetError


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="rule_based_transformation",
        description="Apply the active rule set to an AI mapping.",
    )
    parser.add_argument("input", help="AI mapping JSON file (one product or a list of products)")
    parser.add_argument("-o", "--output", help="write the transformed JSON here (default: stdout)")
    parser.add_argument("--log", help="write the change log and warnings here as JSON")
    parser.add_argument("--rules-dir", default=str(DEFAULT_RULES_DIR), help="rule set directory")
    parser.add_argument("--rule-set-version", help="use this version instead of the active one")
    args = parser.parse_args(argv)

    try:
        engine = RuleEngine.from_registry(args.rules_dir, args.rule_set_version)
        mapping = json.loads(Path(args.input).read_text(encoding="utf-8"))
    except (RuleSetError, OSError, json.JSONDecodeError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    if isinstance(mapping, list):
        results = engine.transform_many(mapping)
        output = [r.data for r in results]
        log = [{"index": i, **r.log_dict()} for i, r in enumerate(results)]
    else:
        result = engine.transform(mapping)
        output, log = result.data, result.log_dict()
        results = [result]

    text = json.dumps(output, indent=2, ensure_ascii=False)
    if args.output:
        Path(args.output).write_text(text + "\n", encoding="utf-8")
    else:
        print(text)
    if args.log:
        Path(args.log).write_text(json.dumps(log, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    changes = sum(len(r.changes) for r in results)
    warnings = sum(len(r.warnings) for r in results)
    print(
        f"rule set {engine.rule_set.name} v{engine.rule_set.version}: "
        f"{changes} change(s), {warnings} warning(s)",
        file=sys.stderr,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
