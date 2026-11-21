"""Tiny field-path helper.

A field path is a dotted string such as ``item_weight`` or
``item_dimensions.length``. A ``*`` segment matches every item of a list or
every value of a dict, so ``bullet_point.*`` targets each bullet and
``attributes.item_name.*.value`` reaches into Amazon-style
``[{"value": ..., "language_tag": ...}]`` lists.

A path that does not exist in a given product simply matches nothing, so a
rule never fails because the AI left an optional field out.
"""

from __future__ import annotations

from typing import Any, Iterator, Sequence, Union

Token = Union[str, int]
ConcretePath = tuple


def parse_path(path: str) -> list[str]:
    if not isinstance(path, str) or not path.strip():
        raise ValueError(f"Invalid field path: {path!r}")
    tokens = path.split(".")
    if any(t == "" for t in tokens):
        raise ValueError(f"Invalid field path: {path!r}")
    return tokens


def expand(data: Any, tokens: Sequence[str], _prefix: ConcretePath = ()) -> Iterator[ConcretePath]:
    """Yield every concrete path (dict keys and list indexes) matching ``tokens``."""
    if not tokens:
        yield _prefix
        return
    head, rest = tokens[0], tokens[1:]
    if head == "*":
        if isinstance(data, list):
            for index, item in enumerate(data):
                yield from expand(item, rest, _prefix + (index,))
        elif isinstance(data, dict):
            for key, item in data.items():
                yield from expand(item, rest, _prefix + (key,))
    elif isinstance(data, dict):
        if head in data:
            yield from expand(data[head], rest, _prefix + (head,))
    elif isinstance(data, list) and head.isdigit():
        index = int(head)
        if index < len(data):
            yield from expand(data[index], rest, _prefix + (index,))


def get_at(data: Any, concrete: ConcretePath) -> Any:
    for token in concrete:
        data = data[token]
    return data


def set_at(data: Any, concrete: ConcretePath, value: Any) -> None:
    parent = get_at(data, concrete[:-1])
    parent[concrete[-1]] = value


def format_path(concrete: ConcretePath) -> str:
    """Render a concrete path for logs: ``bullet_point[0]``, ``item_dimensions.length``."""
    out = ""
    for token in concrete:
        if isinstance(token, int):
            out += f"[{token}]"
        else:
            out += f".{token}" if out else token
    return out
