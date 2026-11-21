"""Rule handlers: the fixed, deterministic conversions the engine can apply.

Every rule type is a pair of functions:

    validate(rule_name, params) -> params   # runs once, when the rule set loads
    apply(value, params)        -> Outcome  # runs per field value

``apply`` never raises for bad AI output. If a value cannot be handled it is
returned unchanged together with a warning, so one odd value cannot break a
whole product.

All arithmetic uses ``Decimal`` with explicit half-up rounding, so the same
input gives the same output on every machine.
"""

from __future__ import annotations

import html
import re
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any, Callable, NamedTuple, Optional

from .errors import RuleSetError


@dataclass(frozen=True)
class Outcome:
    value: Any
    warning: Optional[str] = None


class Handler(NamedTuple):
    validate: Callable[[str, dict], dict]
    apply: Callable[[Any, dict], Outcome]


# --------------------------------------------------------------------------
# Shared helpers
# --------------------------------------------------------------------------

def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _quantize(value: Decimal, places: int) -> Decimal:
    return value.quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP)


def _number_out(value: Decimal) -> int | float:
    """Integral results become ints (2, not 2.0) so output stays stable and idempotent."""
    return int(value) if value == value.to_integral_value() else float(value)


def parse_decimal(text: str) -> Optional[Decimal]:
    """Parse a number written in either 1,299.50 or 1.299,50 style.

    - both separators present: the right-most one is the decimal separator
    - only commas: several commas, or a single comma followed by exactly three
      digits, means thousands ("1,299"); otherwise it is a decimal comma ("2,5")
    - only dots: several dots means thousands; a single dot is a decimal point
    """
    s = text.strip().rstrip(".,")
    if not re.fullmatch(r"\d[\d.,]*", s):
        return None
    has_dot, has_comma = "." in s, "," in s
    if has_dot and has_comma:
        decimal_sep = "." if s.rfind(".") > s.rfind(",") else ","
        thousands_sep = "," if decimal_sep == "." else "."
        s = s.replace(thousands_sep, "").replace(decimal_sep, ".")
    elif has_comma:
        parts = s.split(",")
        if len(parts) > 2 or len(parts[-1]) == 3:
            s = "".join(parts)
        else:
            s = ".".join(parts)
    elif has_dot and s.count(".") > 1:
        s = s.replace(".", "")
    try:
        return Decimal(s)
    except InvalidOperation:
        return None


def _to_decimal(raw: Any) -> Optional[Decimal]:
    if _is_number(raw):
        return Decimal(str(raw))
    if isinstance(raw, str):
        return parse_decimal(raw)
    return None


# --------------------------------------------------------------------------
# unit_conversion
# --------------------------------------------------------------------------

# canonical unit -> (factor to the category's base unit, accepted spellings)
_UNIT_TABLE: dict[str, dict[str, tuple[str, list[str]]]] = {
    "weight": {  # base unit: grams
        "milligrams": ("0.001", ["mg", "milligram", "milligrams"]),
        "grams": ("1", ["g", "gm", "gms", "gr", "gram", "grams"]),
        "kilograms": ("1000", ["kg", "kgs", "kilo", "kilos", "kilogram", "kilograms"]),
        "ounces": ("28.349523125", ["oz", "ozs", "ounce", "ounces"]),
        "pounds": ("453.59237", ["lb", "lbs", "pound", "pounds"]),
    },
    "length": {  # base unit: millimeters
        "millimeters": ("1", ["mm", "millimeter", "millimeters", "millimetre", "millimetres"]),
        "centimeters": ("10", ["cm", "centimeter", "centimeters", "centimetre", "centimetres"]),
        "meters": ("1000", ["m", "meter", "meters", "metre", "metres"]),
        "inches": ("25.4", ["in", "inch", "inches", '"']),
        "feet": ("304.8", ["ft", "foot", "feet", "'"]),
        "yards": ("914.4", ["yd", "yds", "yard", "yards"]),
    },
    "volume": {  # base unit: milliliters (US customary for fluid ounces and gallons)
        "milliliters": ("1", ["ml", "milliliter", "milliliters", "millilitre", "millilitres"]),
        "liters": ("1000", ["l", "ltr", "liter", "liters", "litre", "litres"]),
        "fluid_ounces": ("29.5735295625", ["fl oz", "floz", "fluid ounce", "fluid ounces", "oz"]),
        "gallons": ("3785.411784", ["gal", "gallon", "gallons"]),
    },
}


def _unit_key(text: str) -> str:
    t = text.strip().lower()
    if t in ('"', "'"):
        return t
    t = t.replace("_", " ")
    t = re.sub(r"[^a-z ]", "", t)
    return re.sub(r"\s+", " ", t).strip()


_FACTORS: dict[str, dict[str, Decimal]] = {}
_ALIASES: dict[str, dict[str, str]] = {}
for _category, _units in _UNIT_TABLE.items():
    _FACTORS[_category] = {}
    _ALIASES[_category] = {}
    for _canonical, (_factor, _spellings) in _units.items():
        _FACTORS[_category][_canonical] = Decimal(_factor)
        _ALIASES[_category][_unit_key(_canonical)] = _canonical
        for _spelling in _spellings:
            _ALIASES[_category][_unit_key(_spelling)] = _canonical


def resolve_unit(category: str, text: str) -> Optional[str]:
    """Map any accepted spelling ("lbs", "Pound", "fl. oz") to the canonical Amazon unit name."""
    return _ALIASES[category].get(_unit_key(text))


_VALUE_UNIT_RE = re.compile(r"^\s*(\d[\d.,]*)\s*([^\d\s].*?)\s*$")


def _validate_unit_conversion(name: str, params: dict) -> dict:
    category = params.get("category")
    if category not in _UNIT_TABLE:
        raise RuleSetError(f"rule {name!r}: 'category' must be one of {sorted(_UNIT_TABLE)}")
    target = resolve_unit(category, str(params.get("target_unit", "")))
    if target is None:
        raise RuleSetError(
            f"rule {name!r}: 'target_unit' must be one of {sorted(_FACTORS[category])} "
            f"for category {category!r}"
        )
    precision = params.get("precision", 2)
    if not isinstance(precision, int) or isinstance(precision, bool) or not 0 <= precision <= 6:
        raise RuleSetError(f"rule {name!r}: 'precision' must be an integer from 0 to 6")
    assume = params.get("assume_unit")
    if assume is not None:
        assume = resolve_unit(category, str(assume))
        if assume is None:
            raise RuleSetError(f"rule {name!r}: 'assume_unit' is not a known {category} unit")
    return {"category": category, "target_unit": target, "precision": precision, "assume_unit": assume}


def _apply_unit_conversion(value: Any, params: dict) -> Outcome:
    category, target, places = params["category"], params["target_unit"], params["precision"]

    if value is None:
        return Outcome(value)
    if isinstance(value, dict):
        base = dict(value)
        raw_number, raw_unit = value.get("value"), value.get("unit")
    elif isinstance(value, str):
        match = _VALUE_UNIT_RE.match(value)
        if not match:
            return Outcome(value, f"cannot read a value and unit from {value!r}")
        base, raw_number, raw_unit = {}, match.group(1), match.group(2)
    elif _is_number(value):
        base, raw_number, raw_unit = {}, value, None
    else:
        return Outcome(value, f"unsupported type {type(value).__name__}")

    if raw_unit is None:
        raw_unit = params["assume_unit"]
        if raw_unit is None:
            return Outcome(value, "no unit given and the rule has no assume_unit")
    if not isinstance(raw_unit, str):
        return Outcome(value, f"unit must be text, got {type(raw_unit).__name__}")

    number = _to_decimal(raw_number)
    if number is None:
        return Outcome(value, f"cannot read a number from {raw_number!r}")
    if number < 0:
        return Outcome(value, f"negative {category} {number} is not valid")

    source = resolve_unit(category, raw_unit)
    if source is None:
        return Outcome(value, f"unknown {category} unit {raw_unit!r}")

    converted = number * _FACTORS[category][source] / _FACTORS[category][target]
    converted = _quantize(converted, places)
    warning = None
    if converted == 0 and number != 0:
        warning = f"{number} {source} rounds to 0 {target}; raise 'precision' for this rule"

    result = {**base, "value": _number_out(converted), "unit": target}
    return Outcome(result, warning)


# --------------------------------------------------------------------------
# allowed_values
# --------------------------------------------------------------------------

def _match_key(text: str) -> str:
    return re.sub(r"[\s_\-]+", " ", text.strip().casefold())


def _validate_allowed_values(name: str, params: dict) -> dict:
    allowed = params.get("allowed")
    if not isinstance(allowed, list) or not allowed or not all(isinstance(a, str) for a in allowed):
        raise RuleSetError(f"rule {name!r}: 'allowed' must be a non-empty list of strings")

    synonyms = params.get("synonyms", {})
    if not isinstance(synonyms, dict):
        raise RuleSetError(f"rule {name!r}: 'synonyms' must map an allowed value to a list of spellings")

    lookup: dict[str, str] = {}

    def register(spelling: str, canonical: str) -> None:
        key = _match_key(spelling)
        if lookup.get(key, canonical) != canonical:
            raise RuleSetError(
                f"rule {name!r}: {spelling!r} maps to both {lookup[key]!r} and {canonical!r}"
            )
        lookup[key] = canonical

    for value in allowed:
        register(value, value)
    for canonical, spellings in synonyms.items():
        if canonical not in allowed:
            raise RuleSetError(f"rule {name!r}: synonym target {canonical!r} is not in 'allowed'")
        if not isinstance(spellings, list) or not all(isinstance(s, str) for s in spellings):
            raise RuleSetError(f"rule {name!r}: synonyms for {canonical!r} must be a list of strings")
        for spelling in spellings:
            register(spelling, canonical)

    on_unmatched = params.get("on_unmatched", "keep")
    if on_unmatched not in ("keep", "default"):
        raise RuleSetError(f"rule {name!r}: 'on_unmatched' must be 'keep' or 'default'")
    default = params.get("default")
    if on_unmatched == "default" and default not in allowed:
        raise RuleSetError(f"rule {name!r}: 'default' must be one of the allowed values")

    return {"lookup": lookup, "on_unmatched": on_unmatched, "default": default}


def _plain_number(value: int | float) -> str:
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def _apply_allowed_values(value: Any, params: dict) -> Outcome:
    if value is None:
        return Outcome(value)
    if _is_number(value):
        text = _plain_number(value)
    elif isinstance(value, str):
        text = value
    else:
        return Outcome(value, f"unsupported type {type(value).__name__}")

    match = params["lookup"].get(_match_key(text))
    if match is not None:
        return Outcome(match)
    if params["on_unmatched"] == "default":
        return Outcome(
            params["default"],
            f"{value!r} is not an allowed value; replaced with default {params['default']!r}",
        )
    return Outcome(value, f"{value!r} is not an allowed value")


# --------------------------------------------------------------------------
# price_format
# --------------------------------------------------------------------------

_CURRENCY_SYMBOLS = {"$": "USD", "£": "GBP", "€": "EUR", "₹": "INR"}
_CODE_RE = re.compile(r"[A-Za-z]{3}")


def _validate_price_format(name: str, params: dict) -> dict:
    precision = params.get("precision", 2)
    if not isinstance(precision, int) or isinstance(precision, bool) or not 0 <= precision <= 4:
        raise RuleSetError(f"rule {name!r}: 'precision' must be an integer from 0 to 4")

    def code(raw: Any, label: str) -> str:
        if not isinstance(raw, str) or not _CODE_RE.fullmatch(raw):
            raise RuleSetError(f"rule {name!r}: {label} must be a 3-letter currency code, got {raw!r}")
        return raw.upper()

    default_currency = params.get("default_currency")
    if default_currency is not None:
        default_currency = code(default_currency, "'default_currency'")

    allowed = params.get("allowed_currencies")
    if allowed is not None:
        if not isinstance(allowed, list) or not allowed:
            raise RuleSetError(f"rule {name!r}: 'allowed_currencies' must be a non-empty list")
        allowed = [code(a, "'allowed_currencies' entry") for a in allowed]

    aliases = params.get("currency_aliases", {})
    if not isinstance(aliases, dict):
        raise RuleSetError(f"rule {name!r}: 'currency_aliases' must map a symbol or word to a code")
    aliases = {str(k).strip().lower(): code(v, f"alias {k!r}") for k, v in aliases.items()}

    return {
        "precision": precision,
        "default_currency": default_currency,
        "allowed_currencies": allowed,
        "currency_aliases": aliases,
    }


def _currency_from_text(text: str, aliases: dict) -> tuple[Optional[str], Optional[str]]:
    """Return (code, problem) for the non-numeric part of a price string."""
    text = text.strip(" .:+-")
    if not text:
        return None, None
    hit = aliases.get(text.lower()) or _CURRENCY_SYMBOLS.get(text)
    if hit:
        return hit, None
    if _CODE_RE.fullmatch(text):
        return text.upper(), None
    return None, f"unrecognised currency text {text!r}"


def _apply_price_format(value: Any, params: dict) -> Outcome:
    aliases = params["currency_aliases"]

    if value is None:
        return Outcome(value)
    if isinstance(value, dict):
        base, structured, raw = dict(value), True, value.get("value")
        raw_currency = value.get("currency")
    else:
        base, structured, raw, raw_currency = {}, False, value, None

    currency: Optional[str] = None
    if raw_currency is not None:
        if not isinstance(raw_currency, str):
            return Outcome(value, f"currency must be text, got {type(raw_currency).__name__}")
        currency, problem = _currency_from_text(raw_currency, aliases)
        if problem:
            return Outcome(value, problem)

    if isinstance(raw, str):
        match = re.search(r"\d[\d.,]*", raw)
        if not match:
            return Outcome(value, f"cannot read a price from {raw!r}")
        number = parse_decimal(match.group(0))
        if number is None:
            return Outcome(value, f"cannot read a price from {raw!r}")
        if "-" in raw[: match.start()]:
            return Outcome(value, f"negative price {raw!r} is not valid")
        found, problem = _currency_from_text(raw[: match.start()] + " " + raw[match.end():], aliases)
        if problem:
            return Outcome(value, problem)
        currency = currency or found
    elif _is_number(raw):
        number = Decimal(str(raw))
        if number < 0:
            return Outcome(value, f"negative price {raw!r} is not valid")
    else:
        return Outcome(value, "no usable price value")

    currency = currency or params["default_currency"]
    amount = _number_out(_quantize(number, params["precision"]))

    warning = None
    allowed = params["allowed_currencies"]
    if currency and allowed and currency not in allowed:
        warning = f"currency {currency} is not in the allowed list {allowed}"

    if structured or currency:
        result = {**base, "value": amount}
        if currency:
            result["currency"] = currency
        return Outcome(result, warning)
    return Outcome(amount, warning)


# --------------------------------------------------------------------------
# field_format  (ordered list of small text operations)
# --------------------------------------------------------------------------

_SMALL_WORDS = frozenset({"a", "an", "and", "as", "at", "but", "by", "for", "in", "nor", "of", "on", "or", "the", "to"})
_TAG_RE = re.compile(r"</?[A-Za-z][^>]*>")
_BLOCK_TAG_RE = re.compile(r"</?(?:br|p|li|ul|ol|div|h[1-6])\b[^>]*>", re.IGNORECASE)
_EDGE_PUNCT = ".,;:!?()[]{}\"'"


def _op_trim(s: str, op: dict) -> str:
    return s.strip()


def _op_collapse_whitespace(s: str, op: dict) -> str:
    return re.sub(r"\s+", " ", s)


def _op_upper(s: str, op: dict) -> str:
    return s.upper()


def _op_lower(s: str, op: dict) -> str:
    return s.lower()


def _op_strip_html(s: str, op: dict) -> str:
    s = _BLOCK_TAG_RE.sub(" ", s)
    s = _TAG_RE.sub("", s)
    return html.unescape(s)


def _op_remove_chars(s: str, op: dict) -> str:
    return s.translate({ord(c): None for c in op["chars"]})


def _op_regex_replace(s: str, op: dict) -> str:
    return op["_re"].sub(op["replacement"], s)


def _op_max_length(s: str, op: dict) -> str:
    limit = op["length"]
    if len(s) <= limit:
        return s
    cut = s[:limit]
    if op["at_word_boundary"] and s[limit] != " " and " " in cut:
        cut = cut[: cut.rfind(" ")]
    return cut.rstrip(" ,;:-/")


def _title_part(part: str, force_cap: bool, preserve: dict[str, str]) -> str:
    first_alpha = re.search(r"[A-Za-z]", part)
    if not first_alpha:
        return part
    core = part.strip(_EDGE_PUNCT)
    if core.casefold() in preserve:
        return part.replace(core, preserve[core.casefold()], 1)
    if any(ch.isdigit() for ch in part):
        return part  # 4K, 500ml, 3-pack
    letters = [ch for ch in part if ch.isalpha()]
    if any(ch.isupper() for ch in letters[1:]) and not all(ch.isupper() for ch in letters):
        return part  # iPhone, McDonald
    lowered = part.lower()
    if not force_cap and core.casefold() in _SMALL_WORDS:
        return lowered
    i = first_alpha.start()
    return lowered[:i] + lowered[i].upper() + lowered[i + 1:]


def _op_title_case(s: str, op: dict) -> str:
    preserve = op["_preserve"]
    words = s.split(" ")
    out = []
    for position, word in enumerate(words):
        parts = word.split("-")
        out.append("-".join(
            _title_part(p, position == 0 and i == 0, preserve) for i, p in enumerate(parts)
        ))
    return " ".join(out)


_TEXT_OPS: dict[str, Callable[[str, dict], str]] = {
    "trim": _op_trim,
    "collapse_whitespace": _op_collapse_whitespace,
    "upper": _op_upper,
    "lower": _op_lower,
    "strip_html": _op_strip_html,
    "remove_chars": _op_remove_chars,
    "regex_replace": _op_regex_replace,
    "max_length": _op_max_length,
    "title_case": _op_title_case,
}


def _validate_field_format(name: str, params: dict) -> dict:
    ops = params.get("ops")
    if not isinstance(ops, list) or not ops:
        raise RuleSetError(f"rule {name!r}: 'ops' must be a non-empty list")

    checked = []
    for position, raw in enumerate(ops):
        where = f"rule {name!r}, ops[{position}]"
        if not isinstance(raw, dict) or raw.get("op") not in _TEXT_OPS:
            raise RuleSetError(f"{where}: 'op' must be one of {sorted(_TEXT_OPS)}")
        op = dict(raw)
        kind = op["op"]
        if kind == "max_length":
            length = op.get("length")
            if not isinstance(length, int) or isinstance(length, bool) or length < 1:
                raise RuleSetError(f"{where}: 'length' must be a positive integer")
            op.setdefault("at_word_boundary", True)
        elif kind == "remove_chars":
            if not isinstance(op.get("chars"), str) or not op["chars"]:
                raise RuleSetError(f"{where}: 'chars' must be a non-empty string")
        elif kind == "regex_replace":
            if not isinstance(op.get("pattern"), str):
                raise RuleSetError(f"{where}: 'pattern' must be a string")
            op.setdefault("replacement", "")
            flags = re.IGNORECASE if "i" in str(op.get("flags", "")).lower() else 0
            try:
                op["_re"] = re.compile(op["pattern"], flags)
            except re.error as exc:
                raise RuleSetError(f"{where}: invalid pattern ({exc})") from exc
        elif kind == "title_case":
            words = op.get("preserve_words", [])
            if not isinstance(words, list) or not all(isinstance(w, str) for w in words):
                raise RuleSetError(f"{where}: 'preserve_words' must be a list of strings")
            op["_preserve"] = {w.casefold(): w for w in words}
        checked.append(op)
    return {"ops": checked}


def _apply_field_format(value: Any, params: dict) -> Outcome:
    if value is None:
        return Outcome(value)
    if not isinstance(value, str):
        return Outcome(value, f"expected text, got {type(value).__name__}")
    out = value
    for op in params["ops"]:
        out = _TEXT_OPS[op["op"]](out, op)
    return Outcome(out)


# --------------------------------------------------------------------------
# Registry
# --------------------------------------------------------------------------

HANDLERS: dict[str, Handler] = {
    "unit_conversion": Handler(_validate_unit_conversion, _apply_unit_conversion),
    "allowed_values": Handler(_validate_allowed_values, _apply_allowed_values),
    "price_format": Handler(_validate_price_format, _apply_price_format),
    "field_format": Handler(_validate_field_format, _apply_field_format),
}


def register_handler(type_name: str, validate: Callable[[str, dict], dict],
                     apply: Callable[[Any, dict], Outcome]) -> None:
    """Add a new rule type (for example a size-chart mapper) without touching the engine."""
    if type_name in HANDLERS:
        raise ValueError(f"rule type {type_name!r} is already registered")
    HANDLERS[type_name] = Handler(validate, apply)
