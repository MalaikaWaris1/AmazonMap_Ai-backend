import { RuleSetError } from "./errors.js";

class Decimal {
    constructor(value) {
        if (value instanceof Decimal) {
            this.n = value.n;
            this.scale = value.scale;
            return;
        }
        const text = String(value);
        const m = text.match(/^([+-]?)(\d+)(?:\.(\d*))?$/);
        if (!m) throw new Error(`Invalid decimal: ${text}`);
        const frac = m[3] || "";
        this.scale = frac.length;
        this.n = BigInt((m[1] === "-" ? "-" : "") + m[2] + frac);
        this.normalize();
    }
    normalize() {
        while (this.scale > 0 && this.n % 10n === 0n) {
            this.n /= 10n;
            this.scale--;
        }
    }
    isInteger() { return this.scale === 0; }
    isNegative() { return this.n < 0n; }
    isZero() { return this.n === 0n; }
    mul(other) {
        other = new Decimal(other);
        const d = Object.create(Decimal.prototype);
        d.n = this.n * other.n;
        d.scale = this.scale + other.scale;
        d.normalize();
        return d;
    }
    div(other) {
        other = new Decimal(other);
        const places = 18;
        const numerator = this.n * 10n ** BigInt(places + other.scale);
        const denominator = other.n * 10n ** BigInt(this.scale);
        const d = Object.create(Decimal.prototype);
        d.n = numerator / denominator;
        d.scale = places;
        d.normalize();
        return d;
    }
    toDecimalPlaces(places) {
        const d = Object.create(Decimal.prototype);
        if (this.scale <= places) {
            d.n = this.n * 10n ** BigInt(places - this.scale);
            d.scale = places;
            d.normalize();
            return d;
        }
        const divisor = 10n ** BigInt(this.scale - places);
        let q = this.n / divisor;
        let r = this.n % divisor;
        if ((r < 0n ? -r : r) * 2n >= divisor) q += this.n < 0n ? -1n : 1n;
        d.n = q;
        d.scale = places;
        d.normalize();
        return d;
    }
    toNumber() { return Number(this.toString()); }
    toString() {
        const neg = this.n < 0n;
        let s = (neg ? -this.n : this.n).toString();
        if (this.scale) {
            s = s.padStart(this.scale + 1, "0");
            s = s.slice(0, -this.scale) + "." + s.slice(-this.scale);
        }
        return (neg ? "-" : "") + s;
    }
}

export const HANDLERS = new Map();

export class Outcome {
    constructor(value, warning = null) {
        this.value = value;
        this.warning = warning;
    }
}

const isNumber = (v) => typeof v === "number" && Number.isFinite(v);
function quantize(n, places) { return new Decimal(n).toDecimalPlaces(places); }
function numberOut(n) { return n.toNumber(); }

export function parseDecimal(text) {
    let s = text.trim().replace(/[.,]+$/, "");
    if (!/^\d[\d.,]*$/.test(s)) return null;
    const dot = s.includes("."), comma = s.includes(",");
    if (dot && comma) {
        const dec = s.lastIndexOf(".") > s.lastIndexOf(",") ? "." : ",";
        const thou = dec === "." ? "," : ".";
        s = s.split(thou).join("").replace(dec, ".");
    } else if (comma) {
        const p = s.split(",");
        s = p.length > 2 || p[p.length - 1].length === 3 ? p.join("") : p.join(".");
    } else if (dot && (s.match(/\./g) || []).length > 1) {
        s = s.replace(/\./g, "");
    }
    try { return new Decimal(s); } catch { return null; }
}

function toDecimal(v) {
    if (isNumber(v)) return new Decimal(String(v));
    if (typeof v === "string") return parseDecimal(v);
    return null;
}

const UNIT_TABLE = {
    weight: {
        milligrams: ["0.001", ["mg", "milligram", "milligrams"]],
        grams: ["1", ["g", "gm", "gms", "gr", "gram", "grams"]],
        kilograms: ["1000", ["kg", "kgs", "kilo", "kilos", "kilogram", "kilograms"]],
        ounces: ["28.349523125", ["oz", "ozs", "ounce", "ounces"]],
        pounds: ["453.59237", ["lb", "lbs", "pound", "pounds"]],
    },
    length: {
        millimeters: ["1", ["mm", "millimeter", "millimeters", "millimetre", "millimetres"]],
        centimeters: ["10", ["cm", "centimeter", "centimeters", "centimetre", "centimetres"]],
        meters: ["1000", ["m", "meter", "meters", "metre", "metres"]],
        inches: ["25.4", ["in", "inch", "inches", '"']],
        feet: ["304.8", ["ft", "foot", "feet", "'"]],
        yards: ["914.4", ["yd", "yds", "yard", "yards"]],
    },
    volume: {
        milliliters: ["1", ["ml", "milliliter", "milliliters", "millilitre", "millilitres"]],
        liters: ["1000", ["l", "ltr", "liter", "liters", "litre", "litres"]],
        fluid_ounces: ["29.5735295625", ["fl oz", "floz", "fluid ounce", "fluid ounces", "oz"]],
        gallons: ["3785.411784", ["gal", "gallon", "gallons"]],
    },
};

const unitKey = (t) => {
    t = String(t).trim().toLowerCase();
    if (t === '"' || t === "'") return t;
    return t.replace(/_/g, " ").replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim();
};

const FACTORS = {}, ALIASES = {};
for (const [cat, units] of Object.entries(UNIT_TABLE)) {
    FACTORS[cat] = {};
    ALIASES[cat] = {};
    for (const [canonical, [factor, aliases]] of Object.entries(units)) {
        FACTORS[cat][canonical] = new Decimal(factor);
        ALIASES[cat][unitKey(canonical)] = canonical;
        aliases.forEach((a) => (ALIASES[cat][unitKey(a)] = canonical));
    }
}

function resolveUnit(cat, value) { return ALIASES[cat]?.[unitKey(value)] || null; }

function validateUnit(name, p) {
    const category = p.category;
    if (!UNIT_TABLE[category]) throw new RuleSetError(`rule '${name}': 'category' must be one of ${Object.keys(UNIT_TABLE).sort()}`);
    const target = resolveUnit(category, p.target_unit ?? "");
    if (!target) throw new RuleSetError(`rule '${name}': invalid target_unit for ${category}`);
    const precision = p.precision ?? 2;
    if (!Number.isInteger(precision) || precision < 0 || precision > 6) {
        throw new RuleSetError(`rule '${name}': 'precision' must be an integer from 0 to 6`);
    }
    let assume = null;
    if (p.assume_unit != null) {
        assume = resolveUnit(category, p.assume_unit);
        if (!assume) throw new RuleSetError(`rule '${name}': 'assume_unit' is not a known ${category} unit`);
    }
    return { category, target_unit: target, precision, assume_unit: assume };
}

const VALUE_UNIT_RE = /^\s*(\d[\d.,]*)\s*([^\d\s].*?)\s*$/;
function applyUnit(value, p) {
    if (value == null) return new Outcome(value);
    let base = {}, rawNumber, rawUnit;
    if (Array.isArray(value)) return new Outcome(value, "unsupported type array");
    if (typeof value === "object") {
        base = { ...value };
        rawNumber = value.value;
        rawUnit = value.unit;
    } else if (typeof value === "string") {
        const m = value.match(VALUE_UNIT_RE);
        if (!m) return new Outcome(value, `cannot read a value and unit from '${value}'`);
        rawNumber = m[1];
        rawUnit = m[2];
    } else if (isNumber(value)) {
        rawNumber = value;
        rawUnit = null;
    } else {
        return new Outcome(value, `unsupported type ${typeof value}`);
    }
    if (rawUnit == null || (typeof rawUnit === "string" && rawUnit.trim() === "")) {
    rawUnit = p.assume_unit;
    if (rawUnit == null) return new Outcome(value, "no unit given and the rule has no assume_unit");
}
    if (typeof rawUnit !== "string") return new Outcome(value, `unit must be text, got ${typeof rawUnit}`);
    const n = toDecimal(rawNumber);
    if (!n) return new Outcome(value, `cannot read a number from ${JSON.stringify(rawNumber)}`);
    if (n.isNegative()) return new Outcome(value, `negative ${p.category} ${n} is not valid`);
    const source = resolveUnit(p.category, rawUnit);
    if (!source) return new Outcome(value, `unknown ${p.category} unit '${rawUnit}'`);
    const converted = quantize(n.mul(FACTORS[p.category][source]).div(FACTORS[p.category][p.target_unit]), p.precision);
    const warning = converted.isZero() && !n.isZero()
        ? `${n} ${source} rounds to 0 ${p.target_unit}; raise 'precision' for this rule`
        : null;
    return new Outcome({ ...base, value: numberOut(converted), unit: p.target_unit }, warning);
}

function matchKey(s) { return s.trim().toLowerCase().replace(/[\s_-]+/g, " "); }

function validateAllowed(name, p) {
    if (!Array.isArray(p.allowed) || !p.allowed.length || !p.allowed.every((x) => typeof x === "string")) {
        throw new RuleSetError(`rule '${name}': 'allowed' must be a non-empty list of strings`);
    }
    if (p.synonyms != null && (typeof p.synonyms !== "object" || Array.isArray(p.synonyms))) {
        throw new RuleSetError(`rule '${name}': 'synonyms' must be an object`);
    }
    const lookup = {};
    const register = (s, c) => {
        const k = matchKey(s);
        if (lookup[k] !== undefined && lookup[k] !== c) {
            throw new RuleSetError(`rule '${name}': synonym '${s}' maps to multiple values`);
        }
        lookup[k] = c;
    };
    p.allowed.forEach((v) => register(v, v));
    for (const [c, ss] of Object.entries(p.synonyms || {})) {
        if (!p.allowed.includes(c) || !Array.isArray(ss) || !ss.every((x) => typeof x === "string")) {
            throw new RuleSetError(`rule '${name}': invalid synonyms for '${c}'`);
        }
        ss.forEach((s) => register(s, c));
    }
    const on = p.on_unmatched ?? "keep";
    if (!["keep", "default"].includes(on)) throw new RuleSetError(`rule '${name}': 'on_unmatched' must be 'keep' or 'default'`);
    if (on === "default" && !p.allowed.includes(p.default)) throw new RuleSetError(`rule '${name}': 'default' must be allowed`);
    return { lookup, on_unmatched: on, default: p.default };
}

function applyAllowed(value, p) {
    if (value == null) return new Outcome(value);
    if (typeof value !== "string" && !isNumber(value)) {
        return new Outcome(value, `unsupported type ${Array.isArray(value) ? "array" : typeof value}`);
    }
    const key = matchKey(String(value));
    if (Object.prototype.hasOwnProperty.call(p.lookup, key)) return new Outcome(p.lookup[key]);
    if (p.on_unmatched === "default") {
        return new Outcome(p.default, `${JSON.stringify(value)} is not an allowed value; replaced with default ${JSON.stringify(p.default)}`);
    }
    return new Outcome(value, `${JSON.stringify(value)} is not an allowed value`);
}

const CURRENCY_SYMBOLS = { $: "USD", "£": "GBP", "€": "EUR", "₹": "INR" };
const CODE_RE = /^[A-Za-z]{3}$/;

function validatePrice(name, p) {
    const precision = p.precision ?? 2;
    if (!Number.isInteger(precision) || precision < 0 || precision > 4) {
        throw new RuleSetError(`rule '${name}': precision must be 0 to 4`);
    }
    const code = (v, label) => {
        if (typeof v !== "string" || !CODE_RE.test(v)) throw new RuleSetError(`rule '${name}': ${label} must be a 3-letter currency code`);
        return v.toUpperCase();
    };
    const def = p.default_currency == null ? null : code(p.default_currency, "default_currency");
    let allowed = null;
    if (p.allowed_currencies != null) {
        if (!Array.isArray(p.allowed_currencies) || !p.allowed_currencies.length) {
            throw new RuleSetError(`rule '${name}': allowed_currencies must be non-empty`);
        }
        allowed = p.allowed_currencies.map((v) => code(v, "allowed currency"));
    }
    if (p.currency_aliases != null && (typeof p.currency_aliases !== "object" || Array.isArray(p.currency_aliases))) {
        throw new RuleSetError(`rule '${name}': currency_aliases must be an object`);
    }
    const aliases = {};
    for (const [k, v] of Object.entries(p.currency_aliases || {})) {
        aliases[k.trim().toLowerCase()] = code(v, `alias ${k}`);
    }
    return { precision, default_currency: def, allowed_currencies: allowed, currency_aliases: aliases };
}

function currencyFromText(text, aliases) {
    text = text.trim().replace(/^[ .:+-]+|[ .:+-]+$/g, "");
    if (!text) return [null, null];
    const hit = aliases[text.toLowerCase()] || CURRENCY_SYMBOLS[text];
    if (hit) return [hit, null];
    if (CODE_RE.test(text)) return [text.toUpperCase(), null];
    return [null, `unrecognised currency text '${text}'`];
}

function applyPrice(value, p) {
    if (value == null) return new Outcome(value);
    const structured = typeof value === "object" && !Array.isArray(value);
    const base = structured ? { ...value } : {};
    const raw = structured ? value.value : value;
    const rawCurrency = structured ? value.currency : null;
    let currency = null;

    if (rawCurrency != null) {
        if (typeof rawCurrency !== "string") return new Outcome(value, `currency must be text, got ${typeof rawCurrency}`);
        const [c, problem] = currencyFromText(rawCurrency, p.currency_aliases);
        if (problem) return new Outcome(value, problem);
        currency = c;
    }

    let number;
    if (typeof raw === "string") {
        const m = raw.match(/\d[\d.,]*/);
        if (!m) return new Outcome(value, `cannot read a price from '${raw}'`);
        number = parseDecimal(m[0]);
        if (!number) return new Outcome(value, `cannot read a price from '${raw}'`);
        if (raw.slice(0, m.index).includes("-")) return new Outcome(value, `negative price '${raw}' is not valid`);
        const [found, problem] = currencyFromText(raw.slice(0, m.index) + " " + raw.slice(m.index + m[0].length), p.currency_aliases);
        if (problem) return new Outcome(value, problem);
        currency = currency || found;
    } else if (isNumber(raw)) {
        number = new Decimal(String(raw));
        if (number.isNegative()) return new Outcome(value, `negative price '${raw}' is not valid`);
    } else {
        return new Outcome(value, "no usable price value");
    }

    currency = currency || p.default_currency;
    const amount = numberOut(quantize(number, p.precision));
    const warning = currency && p.allowed_currencies && !p.allowed_currencies.includes(currency)
        ? `currency ${currency} is not in the allowed list ${JSON.stringify(p.allowed_currencies)}`
        : null;

    if (structured || currency) {
        const result = { ...base, value: amount };
        if (currency) result.currency = currency;
        return new Outcome(result, warning);
    }
    return new Outcome(amount, warning);
}

const SMALL_WORDS = new Set(["a", "an", "and", "as", "at", "but", "by", "for", "in", "nor", "of", "on", "or", "the", "to"]);
const EDGE_PUNCT = ".,;:!?()[]{}\"'";

function stripHtml(s) {
    s = s.replace(/<\/?(?:br|p|li|ul|ol|div|h[1-6])\b[^>]*>/gi, " ");
    s = s.replace(/<\/?[A-Za-z][^>]*>/g, "");
    return s
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&nbsp;/g, "\u00a0");
}

function titlePart(part, force, preserve) {
    const first = part.search(/[A-Za-z]/);
    if (first < 0) return part;
    const escapedPunct = EDGE_PUNCT.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const core = part.replace(new RegExp(`^[${escapedPunct}]+|[${escapedPunct}]+$`, "g"), "");
    if (preserve[core.toLowerCase()]) return part.replace(core, preserve[core.toLowerCase()]);
    if (/\d/.test(part)) return part;
    const letters = part.match(/[A-Za-z]/g) || [];
    if (letters.slice(1).some((c) => c === c.toUpperCase() && c !== c.toLowerCase()) && !letters.every((c) => c === c.toUpperCase())) {
        return part;
    }
    const lower = part.toLowerCase();
    if (!force && SMALL_WORDS.has(core.toLowerCase())) return lower;
    return lower.slice(0, first) + lower[first].toUpperCase() + lower.slice(first + 1);
}

function applyTextOp(s, op) {
    switch (op.op) {
        case "trim": return s.trim();
        case "collapse_whitespace": return s.replace(/\s+/g, " ");
        case "upper": return s.toUpperCase();
        case "lower": return s.toLowerCase();
        case "strip_html": return stripHtml(s);
        case "remove_chars": return [...s].filter((c) => !op.chars.includes(c)).join("");
        case "regex_replace": return s.replace(new RegExp(op.pattern, op.flags?.includes("i") ? "gi" : "g"), op.replacement);
        case "max_length": {
            if (s.length <= op.length) return s;
            let cut = s.slice(0, op.length);
            if (op.at_word_boundary && s[op.length] !== " " && cut.includes(" ")) {
                cut = cut.slice(0, cut.lastIndexOf(" "));
            }
            return cut.replace(/[ ,;:\-/]+$/, "");
        }
        case "title_case": {
            const preserve = Object.fromEntries((op.preserve_words || []).map((w) => [w.toLowerCase(), w]));
            return s.split(" ").map((word, pos) => word.split("-").map((part, i) => titlePart(part, pos === 0 && i === 0, preserve)).join("-")).join(" ");
        }
        default: return s;
    }
}

const TEXT_OPS = new Set(["trim", "collapse_whitespace", "upper", "lower", "strip_html", "remove_chars", "regex_replace", "max_length", "title_case"]);

function validateField(name, p) {
    if (!Array.isArray(p.ops) || !p.ops.length) throw new RuleSetError(`rule '${name}': ops must be a non-empty list`);
    const ops = p.ops.map((raw, i) => {
        if (!raw || !TEXT_OPS.has(raw.op)) throw new RuleSetError(`rule '${name}', ops[${i}]: invalid op`);
        const op = { ...raw };
        if (op.op === "max_length") {
            if (!Number.isInteger(op.length) || op.length < 1) throw new RuleSetError(`rule '${name}': max_length requires positive length`);
            if (op.at_word_boundary === undefined) op.at_word_boundary = true;
        }
        if (op.op === "remove_chars" && (typeof op.chars !== "string" || !op.chars)) {
            throw new RuleSetError(`rule '${name}': remove_chars requires chars`);
        }
        if (op.op === "regex_replace") {
            if (typeof op.pattern !== "string") throw new RuleSetError(`rule '${name}': regex_replace requires pattern`);
            op.replacement ??= "";
            try { new RegExp(op.pattern, op.flags?.includes("i") ? "i" : ""); } catch (e) {
                throw new RuleSetError(`rule '${name}': invalid regex (${e.message})`);
            }
        }
        if (op.op === "title_case" && op.preserve_words !== undefined && (!Array.isArray(op.preserve_words) || !op.preserve_words.every((x) => typeof x === "string"))) {
            throw new RuleSetError(`rule '${name}': preserve_words must be strings`);
        }
        return op;
    });
    return { ops };
}

function applyField(value, p) {
    if (value == null) return new Outcome(value);
    if (typeof value !== "string") return new Outcome(value, `expected text, got ${Array.isArray(value) ? "array" : typeof value}`);
    return new Outcome(p.ops.reduce(applyTextOp, value));
}

HANDLERS.set("unit_conversion", { validate: validateUnit, apply: applyUnit });
HANDLERS.set("allowed_values", { validate: validateAllowed, apply: applyAllowed });
HANDLERS.set("price_format", { validate: validatePrice, apply: applyPrice });
HANDLERS.set("field_format", { validate: validateField, apply: applyField });

export function registerHandler(type, validate, apply) {
    if (HANDLERS.has(type)) throw new Error(`rule type '${type}' is already registered`);
    HANDLERS.set(type, { validate, apply });
}