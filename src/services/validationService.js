import * as amazonService from "./amazonService.js";
import {
  PRODUCT_TYPE_LABELS,
  findCrossCategoryFields,
  getProductTypeLabel,
  isFieldAllowedForProductType,
  resolveCanonicalProductType,
} from "./categorySchema.js";

export { PRODUCT_TYPE_LABELS, resolveCanonicalProductType, getProductTypeLabel };
export const VALIDATION_SCHEMA_VERSION = "2020-09-01-v1.0";

const PLACEHOLDER_VALUES = new Set([
  "standard vendor/generic",
  "untitled",
  "untitled product",
  "n/a",
  "na",
  "none",
  "unknown",
  "null",
  "undefined",
]);
const KNOWN_DUMMY_BARCODES = new Set([
  "012345678905",
  "000000000000",
  "123456789012",
]);

const WEIGHT_TO_POUNDS = {
  mg: 0.001 / 453.59237,
  milligram: 0.001 / 453.59237,
  milligrams: 0.001 / 453.59237,
  g: 1 / 453.59237,
  gm: 1 / 453.59237,
  gms: 1 / 453.59237,
  gr: 1 / 453.59237,
  gram: 1 / 453.59237,
  grams: 1 / 453.59237,
  kg: 1000 / 453.59237,
  kgs: 1000 / 453.59237,
  kilo: 1000 / 453.59237,
  kilos: 1000 / 453.59237,
  kilogram: 1000 / 453.59237,
  kilograms: 1000 / 453.59237,
  oz: 28.349523125 / 453.59237,
  ozs: 28.349523125 / 453.59237,
  ounce: 28.349523125 / 453.59237,
  ounces: 28.349523125 / 453.59237,
  lb: 1,
  lbs: 1,
  pound: 1,
  pounds: 1,
};

const HIGH_UNIT_PRICE_THRESHOLDS = {
  USD: 2000,
  GBP: 1500,
  EUR: 1800,
  CAD: 2500,
  AUD: 3000,
};

function parseWeightToPounds(rawWeight) {
  if (rawWeight === null || rawWeight === undefined || rawWeight === "") return null;
  let value;
  let unit = "";

  if (typeof rawWeight === "object" && !Array.isArray(rawWeight)) {
    value = Number(rawWeight.value);
    unit = String(rawWeight.unit || "").trim().toLowerCase();
  } else if (typeof rawWeight === "string") {
    const m = rawWeight.trim().match(/^(-?\d+(?:\.\d+)?)\s*([a-zA-Z]+)?$/);
    if (!m) return { invalid: true, reason: `Cannot parse weight "${rawWeight}".` };
    value = Number(m[1]);
    unit = String(m[2] || "").trim().toLowerCase();
  } else if (typeof rawWeight === "number") {
    value = rawWeight;
  } else {
    return { invalid: true, reason: "Weight must be a number with a valid unit." };
  }

  if (!Number.isFinite(value) || value <= 0) {
    return { invalid: true, value, unit, reason: "Item weight must be greater than 0." };
  }
  const factor = WEIGHT_TO_POUNDS[unit];
  if (!factor) {
    return {
      invalidUnit: true,
      value,
      unit,
      reason: unit
        ? `Unrecognized weight unit "${unit}".`
        : "Weight unit is missing (specify g, kg, oz, or pounds).",
    };
  }
  return { value, unit, pounds: value * factor };
}

export const MARKETPLACE_CONFIG = {
  ATVPDKIKX0DER: { name: "Amazon US", currency: "USD", minPrice: 0.01 },
  A1F83G8C2ARO7P: { name: "Amazon UK", currency: "GBP", minPrice: 0.01 },
  A1PA6795UKMFR9: { name: "Amazon DE", currency: "EUR", minPrice: 0.01 },
  A21TJRUUN4KGV: { name: "Amazon IN", currency: "INR", minPrice: 1.0 },
  A2EUQ1WTGCTBG2: { name: "Amazon CA", currency: "CAD", minPrice: 0.01 },
  A2VIGQ35RCS4UG: { name: "Amazon AE", currency: "AED", minPrice: 0.01 },
  A39IBJ37TRP1C6: { name: "Amazon AU", currency: "AUD", minPrice: 0.01 },
};

const COUNTRY_OPTIONS = [
  { value: "US", label: "United States" },
  { value: "CN", label: "China" },
  { value: "PK", label: "Pakistan" },
  { value: "GB", label: "United Kingdom" },
  { value: "IN", label: "India" },
  { value: "AE", label: "UAE" },
  { value: "TR", label: "Turkey" },
  { value: "BD", label: "Bangladesh" },
  { value: "VN", label: "Vietnam" },
  { value: "DE", label: "Germany" },
];

const DEPARTMENT_OPTIONS = [
  { value: "mens", label: "Men" },
  { value: "womens", label: "Women" },
  { value: "unisex", label: "Unisex Adult" },
  { value: "boys", label: "Boys" },
  { value: "girls", label: "Girls" },
  { value: "baby-boys", label: "Baby Boys" },
  { value: "baby-girls", label: "Baby Girls" },
];

const CONDITION_OPTIONS = [
  { value: "new_new", label: "New" },
  { value: "new_open_box", label: "Open Box" },
  { value: "refurbished_refurbished", label: "Refurbished" },
  { value: "used_like_new", label: "Used - Like New" },
  { value: "used_very_good", label: "Used - Very Good" },
  { value: "used_good", label: "Used - Good" },
  { value: "used_acceptable", label: "Used - Acceptable" },
];

const BATTERY_TYPE_OPTIONS = [
  { value: "lithium_ion", label: "Lithium Ion (Rechargeable)" },
  { value: "lithium_metal", label: "Lithium Metal (Button/Coin)" },
  { value: "alkaline", label: "Alkaline (AA / AAA)" },
  { value: "nickel_metal_hydride", label: "NiMH Rechargeable" },
  { value: "aa", label: "AA" },
  { value: "aaa", label: "AAA" },
  { value: "cr2032", label: "CR2032" },
];

const POWER_SOURCE_OPTIONS = [
  { value: "battery_powered", label: "Battery Powered" },
  { value: "corded_electric", label: "Corded Electric" },
  { value: "usb", label: "USB Powered" },
  { value: "solar", label: "Solar" },
  { value: "manual", label: "No Power Needed" },
];

const ITEM_FORM_OPTIONS = [
  { value: "cream", label: "Cream" },
  { value: "serum", label: "Serum" },
  { value: "liquid", label: "Liquid" },
  { value: "gel", label: "Gel" },
  { value: "powder", label: "Powder" },
  { value: "spray", label: "Spray" },
  { value: "balm", label: "Balm" },
  { value: "solid", label: "Solid / Bar" },
];

const SKIN_TYPE_OPTIONS = [
  { value: "all", label: "All Skin Types" },
  { value: "dry", label: "Dry" },
  { value: "oily", label: "Oily" },
  { value: "combination", label: "Combination" },
  { value: "sensitive", label: "Sensitive" },
  { value: "normal", label: "Normal" },
];

const COUNTRY_SYNONYMS = {
  pk: "PK",
  pakistan: "PK",
  cn: "CN",
  china: "CN",
  prc: "CN",
  us: "US",
  usa: "US",
  "u.s.a.": "US",
  "united states": "US",
  "united states of america": "US",
  gb: "GB",
  uk: "GB",
  "u.k.": "GB",
  "united kingdom": "GB",
  england: "GB",
  "great britain": "GB",
  in: "IN",
  india: "IN",
  ae: "AE",
  uae: "AE",
  "united arab emirates": "AE",
  tr: "TR",
  turkey: "TR",
  turkiye: "TR",
  bd: "BD",
  bangladesh: "BD",
  vn: "VN",
  vietnam: "VN",
  "viet nam": "VN",
  de: "DE",
  germany: "DE",
};

const DEPARTMENT_SYNONYMS = {
  mens: "mens",
  men: "mens",
  man: "mens",
  male: "mens",
  gents: "mens",
  "men's": "mens",
  womens: "womens",
  women: "womens",
  woman: "womens",
  female: "womens",
  ladies: "womens",
  "women's": "womens",
  boys: "boys",
  boy: "boys",
  "kids boys": "boys",
  girls: "girls",
  girl: "girls",
  "kids girls": "girls",
  "baby-boys": "baby-boys",
  "baby boys": "baby-boys",
  "baby-girls": "baby-girls",
  "baby girls": "baby-girls",
  unisex: "unisex",
  "unisex adult": "unisex",
  "unisex-adult": "unisex",
  all: "unisex",
  everyone: "unisex",
};

const CONDITION_SYNONYMS = {
  new_new: "new_new",
  new: "new_new",
  "brand new": "new_new",
  "new with tags": "new_new",
  new_open_box: "new_open_box",
  "open box": "new_open_box",
  refurbished_refurbished: "refurbished_refurbished",
  refurbished: "refurbished_refurbished",
  renewed: "refurbished_refurbished",
  used_like_new: "used_like_new",
  "like new": "used_like_new",
  used_very_good: "used_very_good",
  "very good": "used_very_good",
  used_good: "used_good",
  good: "used_good",
  used_acceptable: "used_acceptable",
  acceptable: "used_acceptable",
  fair: "used_acceptable",
};

export const FIELD_METADATA = {
  item_name: {
    field: "item_name",
    label: "Product title",
    hint: "Use a clear title (5 to 200 characters) with brand and key details.",
    placeholder: "e.g., Classic Men's Leather Oxford Shoes",
    inputType: "text",
    maxLength: 200,
  },
  sku: {
    field: "sku",
    label: "Seller SKU",
    hint: "Your unique code to track this item, or click Auto-generate.",
    placeholder: "e.g., SHOE-BLK-001",
    inputType: "sku",
    maxLength: 64,
  },
  brand: {
    field: "brand",
    label: "Brand name",
    hint: "Enter the official brand name, or choose Generic if unbranded.",
    placeholder: "e.g., Nike, Sony, or Generic",
    inputType: "text",
    maxLength: 80,
    chips: ["Generic"],
  },
  external_product_id: {
    field: "external_product_id",
    label: "Barcode (UPC / EAN / GTIN)",
    hint: "Enter a valid 8, 12, 13, or 14 digit barcode, or choose GTIN Exemption.",
    placeholder: "e.g., 12-digit UPC or 13-digit EAN",
    inputType: "barcode",
    maxLength: 20,
    chips: [{ value: "EXEMPT", label: "No barcode (GTIN Exemption)" }],
  },
  standard_price: {
    field: "standard_price",
    label: "Selling price",
    hint: "Enter the price shoppers will pay on Amazon.",
    placeholder: "e.g., 49.99",
    inputType: "number",
    min: 0.01,
    step: "0.01",
  },
  currency: {
    field: "currency",
    label: "Currency",
    hint: "Must match your target Amazon marketplace currency.",
    placeholder: "e.g., USD",
    inputType: "text",
    maxLength: 3,
    chips: ["USD", "GBP", "EUR", "INR", "CAD", "AED"],
  },
  quantity: {
    field: "quantity",
    label: "Available stock",
    hint: "Number of units ready to ship (0 or more).",
    placeholder: "e.g., 25",
    inputType: "number",
    min: 0,
    step: "1",
  },
  main_image_url: {
    field: "main_image_url",
    label: "Main product image link",
    hint: "Direct HTTPS link to your main product photo.",
    placeholder: "https://cdn.shopify.com/...",
    inputType: "url",
  },
  country_of_origin: {
    field: "country_of_origin",
    label: "Country of origin",
    hint: "Where this product was manufactured or assembled.",
    placeholder: "Select country",
    inputType: "select",
    options: COUNTRY_OPTIONS,
    chips: [
      { value: "US", label: "United States" },
      { value: "CN", label: "China" },
      { value: "PK", label: "Pakistan" },
    ],
  },
  bullet_points: {
    field: "bullet_points",
    label: "Key product highlights",
    hint: "Add 1 to 5 short highlights (one per line). 3+ gives better reach.",
    placeholder: "Soft breathable lining\nDurable non-slip rubber sole",
    inputType: "bullets",
  },
  product_description: {
    field: "product_description",
    label: "Product description",
    hint: "A short paragraph explaining what makes this item worth buying.",
    placeholder: "Describe materials, fit, usage, and what is included...",
    inputType: "textarea",
    maxLength: 2000,
  },
  condition_type: {
    field: "condition_type",
    label: "Item condition",
    hint: "New items should use New.",
    placeholder: "Select condition",
    inputType: "select",
    options: CONDITION_OPTIONS,
  },
  condition_note: {
    field: "condition_note",
    label: "Condition details",
    hint: "Describe the physical condition for open-box, used, or refurbished items.",
    placeholder: "e.g., Open box return, tested and working like new",
    inputType: "textarea",
    maxLength: 500,
  },
  color: {
    field: "color",
    label: "Color",
    hint: "Helps shoppers filter variants on Amazon.",
    placeholder: "e.g., Matte Black, Navy Blue",
    inputType: "text",
    maxLength: 60,
  },
  size: {
    field: "size",
    label: "Size",
    hint: "e.g., Medium, Large, US 10, One Size.",
    placeholder: "e.g., Medium",
    inputType: "text",
    maxLength: 60,
    chips: ["One Size", "Small", "Medium", "Large"],
  },
  department_name: {
    field: "department_name",
    label: "Target audience",
    hint: "Select who this product is designed for.",
    placeholder: "Select audience",
    inputType: "select",
    options: DEPARTMENT_OPTIONS,
  },
  material_type: {
    field: "material_type",
    label: "Primary material",
    hint: "e.g., 100% Cotton, Genuine Leather, Stainless Steel.",
    placeholder: "e.g., Genuine Leather",
    inputType: "text",
    maxLength: 80,
  },
  model_number: {
    field: "model_number",
    label: "Model number",
    hint: "Manufacturer model or part number.",
    placeholder: "e.g., WH-1000XM5",
    inputType: "text",
    maxLength: 60,
  },
  warranty_description: {
    field: "warranty_description",
    label: "Warranty",
    hint: "State coverage duration or select No warranty.",
    placeholder: "e.g., 1-year manufacturer warranty",
    inputType: "text",
    maxLength: 160,
    chips: [
      "1-year manufacturer warranty",
      "6-month limited warranty",
      "No warranty",
    ],
  },
  batteries_required: {
    field: "batteries_required",
    label: "Batteries required",
    hint: "Does this item need batteries to work?",
    inputType: "boolean",
  },
  is_batteries_required: {
    field: "is_batteries_required",
    label: "Batteries required",
    hint: "Does this item need batteries to work?",
    inputType: "boolean",
  },
  battery_type: {
    field: "battery_type",
    label: "Battery type",
    hint: "Required because batteries are marked Yes.",
    placeholder: "Select battery type",
    inputType: "select",
    options: BATTERY_TYPE_OPTIONS,
  },
  number_of_batteries: {
    field: "number_of_batteries",
    label: "Number of batteries",
    hint: "How many batteries are required for operation.",
    placeholder: "e.g., 2",
    inputType: "number",
    min: 1,
    step: "1",
    chips: ["1", "2", "4"],
  },
  power_source_type: {
    field: "power_source_type",
    label: "Power source",
    hint: "Select how this item is powered.",
    placeholder: "Select power source",
    inputType: "select",
    options: POWER_SOURCE_OPTIONS,
  },
  voltage: {
    field: "voltage",
    label: "Voltage rating",
    hint: "Required for corded electric devices (e.g., 110V, 220V).",
    placeholder: "e.g., 110V",
    inputType: "text",
    maxLength: 30,
    chips: ["110V", "220V", "110-240V"],
  },
  number_of_items: {
    field: "number_of_items",
    label: "Number of items",
    hint: "Enter 1 for a single item, or total count in a pack/set.",
    placeholder: "e.g., 1",
    inputType: "number",
    min: 1,
    step: "1",
    chips: ["1", "2", "4", "6", "12"],
  },
  item_form: {
    field: "item_form",
    label: "Product form",
    hint: "e.g., Cream, Serum, Liquid, Gel.",
    placeholder: "Select form",
    inputType: "select",
    options: ITEM_FORM_OPTIONS,
  },
  skin_type: {
    field: "skin_type",
    label: "Skin type",
    hint: "Which skin types is this suited for?",
    placeholder: "Select skin type",
    inputType: "select",
    options: SKIN_TYPE_OPTIONS,
  },
  unit_count: {
    field: "unit_count",
    label: "Net volume / weight",
    hint: "e.g., 30 ml, 2 oz, 100 g.",
    placeholder: "e.g., 30 ml",
    inputType: "text",
    maxLength: 40,
  },
  sport_type: {
    field: "sport_type",
    label: "Sport / activity",
    hint: "e.g., Running, Yoga, Hiking, Cycling.",
    placeholder: "e.g., Running",
    inputType: "text",
    maxLength: 60,
  },
};

const PRODUCT_TYPE_SCHEMAS = {
  PRODUCT: {
    requiredFields: [
      "item_name",
      "brand",
      "external_product_id",
      "standard_price",
      "quantity",
      "country_of_origin",
      "bullet_points",
      "main_image_url",
    ],
    fieldRules: {
      item_name: {
        type: "string",
        minLength: 5,
        maxLength: 200,
        disallowPlaceholders: true,
      },
      brand: {
        type: "string",
        minLength: 2,
        maxLength: 80,
        disallowPlaceholders: true,
      },
      product_description: {
        type: "string",
        minLength: 20,
        maxLength: 2000,
        warnIfMissing: true,
        warnIfShort: true,
      },
      standard_price: {
        type: "number",
        min: 0.01,
      },
      quantity: {
        type: "number",
        min: 0,
      },
      country_of_origin: {
        type: "string",
        allowedValues: COUNTRY_OPTIONS.map((o) => o.value),
      },
      condition_type: {
        type: "string",
        allowedValues: CONDITION_OPTIONS.map((o) => o.value),
      },
      department_name: {
        type: "string",
        allowedValues: DEPARTMENT_OPTIONS.map((o) => o.value),
      },
      bullet_points: {
        type: "array",
        minItems: 1,
        maxItems: 5,
        recommendedMinItems: 3,
      },
      number_of_items: {
        type: "number",
        min: 1,
      },
      number_of_batteries: {
        type: "number",
        min: 1,
      },
    },
    conditionalRules: [
      {
        id: "COND_BATTERY_DETAILS",
        triggerField: "batteries_required",
        condition: (val, payload, canonicalType) =>
          isFieldAllowedForProductType("batteries_required", canonicalType) &&
          (isTrueLike(val) || isTrueLike(payload?.is_batteries_required)),
        requiredFields: ["battery_type", "number_of_batteries"],
        reason:
          "Because batteries are marked as required, Amazon needs the battery type and count.",
        suggestedFix:
          "Choose the battery type (e.g., Lithium Ion) and enter how many batteries are needed.",
      },
      {
        id: "COND_USED_CONDITION_NOTE",
        triggerField: "condition_type",
        condition: (val) => Boolean(val && val !== "new_new"),
        requiredFields: ["condition_note"],
        reason:
          "Items not listed as New must include a short note describing their condition.",
        suggestedFix:
          "Add a brief description of the item's physical state (e.g., open box, light wear).",
      },
    ],
  },
  CLOTHING: {
    requiredFields: ["color", "size", "department_name", "material_type"],
  },
  SHOES: {
    requiredFields: ["color", "size", "department_name", "material_type"],
  },
  ELECTRONICS: {
    requiredFields: [
      "model_number",
      "warranty_description",
      "batteries_required",
    ],
    conditionalRules: [
      {
        id: "COND_ELEC_VOLTAGE",
        triggerField: "power_source_type",
        condition: (val) => val === "corded_electric",
        requiredFields: ["voltage"],
        reason:
          "Corded electric devices require a voltage rating for safety compliance.",
        suggestedFix: "Enter the voltage rating (for example, 110V or 220V).",
      },
    ],
  },
  HOME_AND_KITCHEN: {
    requiredFields: ["material_type", "number_of_items"],
  },
  LUGGAGE_AND_BAGS: {
    requiredFields: ["color", "material_type"],
  },
  ACCESSORIES: {
    requiredFields: ["color", "material_type"],
  },
  BEAUTY: {
    requiredFields: ["item_form", "skin_type", "unit_count"],
  },
  SPORTING_GOODS: {
    requiredFields: ["material_type", "sport_type"],
  },
};

const KNOWN_IMAGE_HOSTS = [
  "cdn.shopify.com",
  "shopify.com",
  "images.unsplash.com",
  "m.media-amazon.com",
  "res.cloudinary.com",
];

function isTrueLike(val) {
  return val === true || String(val || "").trim().toLowerCase() === "true";
}

function isFalseLike(val) {
  return val === false || String(val || "").trim().toLowerCase() === "false";
}

export function isValidGs1Barcode(raw = "") {
  const clean = String(raw || "").trim();
  if (!clean) return { valid: false, reason: "empty" };
  if (clean.toUpperCase() === "EXEMPT") return { valid: true, exempt: true };
  const digits = clean.replace(/[\s-]+/g, "");
  if (!/^\d+$/.test(digits)) {
    return { valid: false, reason: "non_numeric" };
  }
  if (![8, 12, 13, 14].includes(digits.length)) {
    return { valid: false, reason: "bad_length", length: digits.length };
  }
  let sum = 0;
  let weight = 3;
  for (let i = digits.length - 2; i >= 0; i -= 1) {
    sum += Number(digits[i]) * weight;
    weight = weight === 3 ? 1 : 3;
  }
  const checkDigit = (10 - (sum % 10)) % 10;
  if (checkDigit !== Number(digits[digits.length - 1])) {
    return { valid: false, reason: "bad_check_digit" };
  }
  return { valid: true, digits, exempt: false };
}

function isValidImageUrl(raw = "") {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (!["https:", "http:"].includes(parsed.protocol)) return false;
    const host = parsed.hostname.toLowerCase();
    if (KNOWN_IMAGE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) {
      return true;
    }
    return /\.(jpg|jpeg|png|webp|gif|avif)$/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

export function isEmptyValue(val) {
  if (val === undefined || val === null) return true;
  if (typeof val === "string" && val.trim() === "") return true;
  if (Array.isArray(val) && val.filter((v) => String(v || "").trim() !== "").length === 0) {
    return true;
  }
  return false;
}

export function stripHtml(html = "") {
  return String(html || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function getFieldMeta(field) {
  if (FIELD_METADATA[field]) return FIELD_METADATA[field];
  const label = String(field || "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
  return {
    field,
    label,
    hint: `Enter a valid value for ${label.toLowerCase()}.`,
    placeholder: `Enter ${label.toLowerCase()}`,
    inputType: "text",
  };
}

function getResolvedSchema(productType) {
  const canonical = resolveCanonicalProductType(productType);
  const base = PRODUCT_TYPE_SCHEMAS.PRODUCT;
  const specific = canonical !== "PRODUCT" ? PRODUCT_TYPE_SCHEMAS[canonical] || {} : {};
  return {
    canonicalType: canonical,
    requiredFields: Array.from(
      new Set([...base.requiredFields, ...(specific.requiredFields || [])])
    ),
    fieldRules: { ...base.fieldRules, ...(specific.fieldRules || {}) },
    conditionalRules: [
      ...base.conditionalRules,
      ...(specific.conditionalRules || []),
    ],
  };
}

export function normalizePayloadAliases(rawPayload = {}, marketplaceId = "ATVPDKIKX0DER") {
  const marketConfig =
    MARKETPLACE_CONFIG[marketplaceId] || MARKETPLACE_CONFIG.ATVPDKIKX0DER;
  const out = { ...rawPayload };

  if (
    out.standard_price !== undefined &&
    out.standard_price !== null &&
    out.standard_price !== ""
  ) {
    const parsedPrice = Number(out.standard_price);
    if (Number.isFinite(parsedPrice)) out.standard_price = parsedPrice;
  }

  if (!out.currency) out.currency = marketConfig.currency;

  if (!out.bullet_points && Array.isArray(out.bullet_point)) {
    out.bullet_points = out.bullet_point;
  }
  if (Array.isArray(out.bullet_points)) {
    out.bullet_points = out.bullet_points
      .map((b) => String(b || "").trim())
      .filter(Boolean);
  }

  if (!out.department_name && out.department) {
    out.department_name = out.department;
  }
  if (typeof out.department_name === "string" && out.department_name.trim()) {
    const key = out.department_name.trim().toLowerCase();
    out.department_name = DEPARTMENT_SYNONYMS[key] || out.department_name.trim();
  }

  if (typeof out.country_of_origin === "string" && out.country_of_origin.trim()) {
    const key = out.country_of_origin.trim().toLowerCase();
    out.country_of_origin =
      COUNTRY_SYNONYMS[key] || out.country_of_origin.trim().toUpperCase();
  }

  if (typeof out.condition_type === "string" && out.condition_type.trim()) {
    const key = out.condition_type.trim().toLowerCase();
    out.condition_type = CONDITION_SYNONYMS[key] || out.condition_type.trim();
  }

  if (out.batteries_required === undefined && out.is_batteries_required !== undefined) {
    out.batteries_required = isTrueLike(out.is_batteries_required)
      ? "true"
      : isFalseLike(out.is_batteries_required)
        ? "false"
        : out.is_batteries_required;
  }

  if (typeof out.external_product_id === "string" && out.external_product_id.trim()) {
    const trimmed = out.external_product_id.trim();
    out.external_product_id =
      trimmed.toUpperCase() === "EXEMPT"
        ? "EXEMPT"
        : trimmed.replace(/[\s-]+/g, "");
  }

  if (
    out.quantity !== undefined &&
    out.quantity !== null &&
    String(out.quantity).trim() !== ""
  ) {
    const numQty = Number(out.quantity);
    if (Number.isFinite(numQty)) out.quantity = numQty;
  }

  return out;
}

export function sanitizeValidationEdits(
  rawEdits = {},
  marketplaceId = "ATVPDKIKX0DER",
  productType = null
) {
  const cleaned = {};
  const fieldErrors = {};
  const marketConfig =
    MARKETPLACE_CONFIG[marketplaceId] || MARKETPLACE_CONFIG.ATVPDKIKX0DER;
  const canonicalType = productType ? resolveCanonicalProductType(productType) : null;
  const isBlank = (v) => v === null || v === undefined || String(v).trim() === "";

  for (const [key, rawVal] of Object.entries(rawEdits || {})) {
    if (rawVal === undefined) continue;

    if (canonicalType && !isFieldAllowedForProductType(key, canonicalType)) {
      fieldErrors[key] = `"${getFieldMeta(key).label}" does not apply to ${getProductTypeLabel(canonicalType)} listings.`;
      continue;
    }

    if (key === "sku") {
      const sku = String(rawVal || "").trim();
      if (!sku) fieldErrors.sku = "Please enter a SKU or click Auto-generate.";
      else if (sku.length > 64) fieldErrors.sku = "SKU must be 64 characters or fewer.";
      else cleaned.sku = sku;
      continue;
    }

    if (key === "standard_price") {
      const cleanedStr = String(rawVal ?? "").replace(/[$,\s]/g, "");
      const num = cleanedStr === "" ? NaN : Number(cleanedStr);
      if (!Number.isFinite(num) || num < marketConfig.minPrice) {
        fieldErrors.standard_price = `Enter a valid price of at least ${marketConfig.minPrice} ${marketConfig.currency}.`;
      } else {
        cleaned.standard_price = Math.round(num * 100) / 100;
      }
      continue;
    }

    if (key === "quantity") {
      if (isBlank(rawVal)) {
        fieldErrors.quantity = "Stock quantity must be a whole number (0 or more).";
        continue;
      }
      const num = Number(rawVal);
      if (!Number.isInteger(num) || num < 0) {
        fieldErrors.quantity = "Stock quantity must be a whole number (0 or more).";
      } else {
        cleaned.quantity = num;
      }
      continue;
    }

    if (key === "number_of_items" || key === "number_of_batteries") {
      if (isBlank(rawVal)) {
        fieldErrors[key] = "Enter a whole number of 1 or more.";
        continue;
      }
      const num = Number(rawVal);
      if (!Number.isInteger(num) || num < 1) {
        fieldErrors[key] = "Enter a whole number of 1 or more.";
      } else {
        cleaned[key] = num;
      }
      continue;
    }

    if (key === "bullet_points" || key === "bullet_point") {
      const list = Array.isArray(rawVal)
        ? rawVal
        : String(rawVal || "").split(/\r?\n/);
      const trimmedList = list.map((line) => stripHtml(line)).filter(Boolean).slice(0, 5);
      if (trimmedList.length === 0) fieldErrors.bullet_points = "Add at least 1 product highlight.";
      else cleaned.bullet_points = trimmedList;
      continue;
    }

    if (key === "external_product_id") {
      const barcode = String(rawVal || "").trim();
      const check = isValidGs1Barcode(barcode);
      if (!check.valid) {
        if (check.reason === "bad_check_digit") {
          fieldErrors.external_product_id =
            "That barcode's last digit doesn't match the GS1 check digit. Double-check the number or choose GTIN Exemption.";
        } else if (check.reason === "bad_length") {
          fieldErrors.external_product_id = `Expected 8, 12, 13, or 14 digits (you entered ${check.length}). Or choose GTIN Exemption.`;
        } else {
          fieldErrors.external_product_id =
            "Enter digits only (UPC/EAN/GTIN), or choose GTIN Exemption.";
        }
      } else if (!check.exempt && KNOWN_DUMMY_BARCODES.has(check.digits)) {
        fieldErrors.external_product_id =
          "That is a sample/placeholder barcode. Enter your real UPC/EAN/GTIN or choose GTIN Exemption.";
      } else {
        cleaned.external_product_id = check.exempt ? "EXEMPT" : check.digits;
      }
      continue;
    }

    if (key === "country_of_origin") {
      const str = String(rawVal || "").trim();
      const normalized = COUNTRY_SYNONYMS[str.toLowerCase()] || str.toUpperCase();
      if (!COUNTRY_OPTIONS.some((o) => o.value === normalized)) {
        fieldErrors.country_of_origin = "Select a supported country from the list.";
      } else cleaned.country_of_origin = normalized;
      continue;
    }

    if (key === "department_name" || key === "department") {
      const str = String(rawVal || "").trim();
      const normalized = DEPARTMENT_SYNONYMS[str.toLowerCase()] || str.toLowerCase();
      if (!DEPARTMENT_OPTIONS.some((o) => o.value === normalized)) {
        fieldErrors.department_name = "Select a target audience from the list.";
      } else cleaned.department_name = normalized;
      continue;
    }

    if (key === "condition_type") {
      const str = String(rawVal || "").trim();
      const normalized = CONDITION_SYNONYMS[str.toLowerCase()] || str;
      if (!CONDITION_OPTIONS.some((o) => o.value === normalized)) {
        fieldErrors.condition_type = "Select a valid item condition.";
      } else cleaned.condition_type = normalized;
      continue;
    }

    if (key === "batteries_required" || key === "is_batteries_required") {
      const boolStr = isTrueLike(rawVal) ? "true" : isFalseLike(rawVal) ? "false" : "";
      if (!boolStr) fieldErrors.batteries_required = "Choose Yes or No.";
      else {
        cleaned.batteries_required = boolStr;
        cleaned.is_batteries_required = boolStr === "true";
      }
      continue;
    }

    if (key === "main_image_url") {
      const url = String(rawVal || "").trim();
      if (!isValidImageUrl(url)) {
        fieldErrors.main_image_url =
          "Enter a valid HTTPS product image link (e.g., .jpg, .png, .webp, or Shopify CDN URL).";
      } else cleaned.main_image_url = url;
      continue;
    }

    if (key === "currency") {
      cleaned.currency = String(rawVal || "").trim().toUpperCase();
      continue;
    }

    cleaned[key] = typeof rawVal === "string" ? stripHtml(rawVal) : rawVal;
  }

  return { cleaned, fieldErrors };
}

export function enrichIssuesWithMeta(issues = [], candidatePayload = {}, sku = "") {
  return issues.map((iss) => {
    const meta = getFieldMeta(iss.field);
    const currentValue =
      iss.field === "sku" ? sku : candidatePayload?.[iss.field] ?? "";
    return {
      field: iss.field,
      severity: iss.severity,
      ruleCode: iss.ruleCode,
      reason: iss.reason,
      suggestedFix: iss.suggestedFix,
      dependentFields: iss.dependentFields || [],
      label: meta.label,
      hint: meta.hint,
      placeholder: meta.placeholder || "",
      inputType: meta.inputType || "text",
      options: meta.options || null,
      chips: meta.chips || null,
      min: meta.min,
      step: meta.step,
      maxLength: meta.maxLength,
      currentValue,
    };
  });
}

const fetchAmazonSandboxSchemaIssues = async (productType, marketplaceId) => {
  const amazonIssues = [];

  if (!process.env.AMAZON_REFRESH_TOKEN || !process.env.AMAZON_CLIENT_ID) {
    return amazonIssues;
  }

  try {
    const { accessToken } = await amazonService.getGlobalAccessToken();
    const baseUrl = amazonService.getAmazonBaseUrl();
    const url = `${baseUrl}/definitions/2020-09-01/productTypes/${encodeURIComponent(
      productType
    )}?marketplaceIds=${marketplaceId}`;

    const response = await fetch(url, {
      method: "GET",
      headers: {
        "x-amz-access-token": accessToken,
        "Content-Type": "application/json",
      },
    });

    if (!response.ok && response.status === 404) {
      amazonIssues.push({
        field: "productType",
        severity: "warning",
        ruleCode: "AMAZON_PTD_NOT_FOUND",
        reason: `Amazon did not recognize product category '${productType}' for this marketplace.`,
        suggestedFix:
          "Double-check the Amazon product category before publishing.",
        dependentFields: [],
      });
    }
  } catch (error) {
    amazonIssues.push({
      field: "system_amazon_api",
      severity: "warning",
      ruleCode: "AMAZON_SANDBOX_UNREACHABLE",
      reason: `Could not reach Amazon right now (${error.message}). Local checks were still completed.`,
      suggestedFix: "Re-check once your Amazon connection is active.",
      dependentFields: [],
    });
  }

  return amazonIssues;
};

/**
 * CORE VALIDATION ENGINE (FR-VAL-001 through FR-VAL-008)
 */
export const validateCandidatePayload = async ({
  candidatePayload = {},
  sku = "",
  productType = "PRODUCT",
  marketplaceId = "ATVPDKIKX0DER",
  aiConfidenceScores = {},
  checkAmazonApi = false,
  requirePositiveStock = false,
}) => {
  // FR-VAL-007: AI confidence never bypasses validation
  void aiConfidenceScores;

  const localIssues = [];
  const blockingFields = new Set();
  const payload = normalizePayloadAliases(candidatePayload, marketplaceId);
  const schema = getResolvedSchema(productType);
  const marketConfig =
    MARKETPLACE_CONFIG[marketplaceId] || MARKETPLACE_CONFIG.ATVPDKIKX0DER;
  const label = getProductTypeLabel(schema.canonicalType);

  const pushIssue = (issue) => {
    localIssues.push(issue);
    if (issue.severity === "error") {
      blockingFields.add(issue.field);
    }
  };

  // 1. SKU Check (skip only if caller didn't pass sku context at all, e.g., legacy test)
  if (sku !== null && sku !== undefined && String(sku).trim() === "") {
    pushIssue({
      field: "sku",
      severity: "error",
      ruleCode: "REQUIRED_FIELD_MISSING",
      reason: "A Seller SKU is needed to track this item in Amazon.",
      suggestedFix: "Enter your own SKU or click Auto-generate.",
      dependentFields: [],
    });
  }

  // 2. Marketplace Currency Check
  if (payload.currency && payload.currency !== marketConfig.currency) {
    pushIssue({
      field: "currency",
      severity: "error",
      ruleCode: "MARKETPLACE_CURRENCY_MISMATCH",
      reason: `${marketConfig.name} expects prices in ${marketConfig.currency}, but ${payload.currency} was set.`,
      suggestedFix: `Update currency to ${marketConfig.currency} and confirm the selling price matches.`,
      dependentFields: ["standard_price"],
    });
  }

  // 3. Universal & Category-Specific Required Fields
  for (const reqField of schema.requiredFields) {
    const val = payload[reqField];
    const meta = getFieldMeta(reqField);
    if (isEmptyValue(val)) {
      pushIssue({
        field: reqField,
        severity: "error",
        ruleCode: "REQUIRED_FIELD_MISSING",
        reason: `${meta.label} is required for ${label} listings on Amazon.`,
        suggestedFix: meta.hint,
        dependentFields: [],
      });
    }
  }

  // 4. Barcode / GTIN Check-Digit & Exemption Validation
  if (!isEmptyValue(payload.external_product_id)) {
    const barcodeCheck = isValidGs1Barcode(payload.external_product_id);
    if (barcodeCheck.exempt) {
      pushIssue({
        field: "external_product_id",
        severity: "warning",
        ruleCode: "GTIN_EXEMPTION_APPLIED",
        reason: "Listed with GTIN Exemption instead of a UPC/EAN barcode.",
        suggestedFix:
          "Make sure this brand/category has GTIN exemption approved in Amazon Seller Central.",
        dependentFields: [],
      });
    } else if (!barcodeCheck.valid) {
      const reason =
        barcodeCheck.reason === "bad_check_digit"
          ? "The barcode's last digit doesn't match the official GS1 check digit (likely a typo)."
          : barcodeCheck.reason === "bad_length"
            ? `Barcodes must be 8, 12, 13, or 14 digits (found ${barcodeCheck.length}).`
            : "Barcodes can only contain numbers (UPC/EAN/GTIN).";
      pushIssue({
        field: "external_product_id",
        severity: "error",
        ruleCode: "INVALID_BARCODE",
        reason,
        suggestedFix:
          "Enter a valid UPC/EAN/GTIN barcode, or choose No barcode (GTIN Exemption).",
        dependentFields: [],
      });
    } else if (KNOWN_DUMMY_BARCODES.has(barcodeCheck.digits)) {
      pushIssue({
        field: "external_product_id",
        severity: "error",
        ruleCode: "PLACEHOLDER_BARCODE_NOT_ALLOWED",
        reason: `"${barcodeCheck.digits}" is a sample/placeholder barcode and will be rejected by Amazon.`,
        suggestedFix: "Enter your real GS1 UPC/EAN/GTIN barcode, or choose GTIN Exemption.",
        dependentFields: [],
      });
    }
  }

  // 5. Image URL Check
  if (!isEmptyValue(payload.main_image_url) && !isValidImageUrl(payload.main_image_url)) {
    pushIssue({
      field: "main_image_url",
      severity: "error",
      ruleCode: "INVALID_FORMAT",
      reason: "The main product image link isn't a valid HTTPS image URL.",
      suggestedFix:
        "Paste a direct https:// image URL ending in .jpg, .png, or .webp (or a Shopify CDN image link).",
      dependentFields: [],
    });
  }

  // 6. Field Types, Lengths, Ranges, Placeholders & Allowed Values
  for (const [field, rules] of Object.entries(schema.fieldRules)) {
    const val = payload[field];
    const meta = getFieldMeta(field);

    if (field === "product_description" && isEmptyValue(val)) {
      if (rules.warnIfMissing) {
        pushIssue({
          field,
          severity: "warning",
          ruleCode: "RECOMMENDED_DESCRIPTION_MISSING",
          reason: "Adding a product description helps shoppers trust and buy this item.",
          suggestedFix: "Add a short paragraph describing key benefits and specs.",
          dependentFields: [],
        });
      }
      continue;
    }

    if (
      field === "bullet_points" &&
      Array.isArray(val) &&
      val.length > 0 &&
      val.length < rules.recommendedMinItems
    ) {
      pushIssue({
        field,
        severity: "warning",
        ruleCode: "SUBOPTIMAL_BULLET_POINTS",
        reason: `You have ${val.length} highlight${val.length === 1 ? "" : "s"}. Amazon listings convert better with at least ${rules.recommendedMinItems}.`,
        suggestedFix: "Consider adding 3 to 5 short highlights.",
        dependentFields: [],
      });
    }

    if (isEmptyValue(val) || blockingFields.has(field)) continue;

    if (rules.type === "number") {
      if (typeof val !== "number" || Number.isNaN(val)) {
        pushIssue({
          field,
          severity: "error",
          ruleCode: "INVALID_DATA_TYPE",
          reason: `${meta.label} must be a number.`,
          suggestedFix: "Enter numbers only without currency symbols or text.",
          dependentFields: [],
        });
        continue;
      }
      if (rules.min !== undefined && val < rules.min) {
        pushIssue({
          field,
          severity: "error",
          ruleCode: "VALUE_BELOW_MINIMUM",
          reason: `${meta.label} must be at least ${rules.min}.`,
          suggestedFix: `Update ${meta.label.toLowerCase()} to ${rules.min} or higher.`,
          dependentFields: [],
        });
      }
      continue;
    }

    if (rules.type === "string") {
      if (typeof val !== "string") {
        pushIssue({
          field,
          severity: "error",
          ruleCode: "INVALID_DATA_TYPE",
          reason: `${meta.label} must be plain text.`,
          suggestedFix: `Update ${meta.label.toLowerCase()} to a valid text value.`,
          dependentFields: [],
        });
        continue;
      }
      const trimmed = val.trim();

      if (
        rules.disallowPlaceholders &&
        PLACEHOLDER_VALUES.has(trimmed.toLowerCase())
      ) {
        pushIssue({
          field,
          severity: "error",
          ruleCode: "PLACEHOLDER_VALUE_NOT_ALLOWED",
          reason: `"${val}" is a placeholder and Amazon will reject it.`,
          suggestedFix: `Replace it with the real ${meta.label.toLowerCase()} (or Generic for unbranded items).`,
          dependentFields: [],
        });
        continue;
      }

      if (rules.minLength && trimmed.length < rules.minLength) {
        pushIssue({
          field,
          severity: rules.warnIfShort ? "warning" : "error",
          ruleCode: "STRING_TOO_SHORT",
          reason: `${meta.label} is a bit short (${trimmed.length} chars; recommended ${rules.minLength}+).`,
          suggestedFix: `Add a few more details so shoppers know what they are buying.`,
          dependentFields: [],
        });
      }

      if (rules.maxLength && trimmed.length > rules.maxLength) {
        pushIssue({
          field,
          severity: "error",
          ruleCode: "STRING_EXCEEDS_MAX_LENGTH",
          reason: `${meta.label} exceeds Amazon's limit of ${rules.maxLength} characters (currently ${trimmed.length}).`,
          suggestedFix: `Shorten it to ${rules.maxLength} characters or fewer.`,
          dependentFields: [],
        });
      }

      if (rules.allowedValues && !rules.allowedValues.includes(trimmed)) {
        pushIssue({
          field,
          severity: "error",
          ruleCode: "INVALID_ALLOWED_VALUE",
          reason: `"${val}" isn't a supported value for ${meta.label.toLowerCase()}.`,
          suggestedFix: `Pick a valid option from the dropdown.`,
          dependentFields: [],
        });
      }
      continue;
    }

    if (rules.type === "array") {
      if (!Array.isArray(val)) {
        pushIssue({
          field,
          severity: "error",
          ruleCode: "INVALID_DATA_TYPE",
          reason: `${meta.label} must be a list of items.`,
          suggestedFix: "Enter one highlight per line.",
          dependentFields: [],
        });
        continue;
      }
      if (rules.maxItems && val.length > rules.maxItems) {
        pushIssue({
          field,
          severity: "error",
          ruleCode: "ARRAY_EXCEEDS_MAX_ITEMS",
          reason: `${meta.label} has ${val.length} items, but Amazon allows at most ${rules.maxItems}.`,
          suggestedFix: `Trim this list down to ${rules.maxItems} highlights.`,
          dependentFields: [],
        });
      }
      const tooLong = val.find((item) => String(item || "").length > 500);
      if (tooLong) {
        pushIssue({
          field,
          severity: "error",
          ruleCode: "BULLET_EXCEEDS_MAX_LENGTH",
          reason: "One of your highlights is longer than Amazon's 500-character limit.",
          suggestedFix: "Shorten each highlight to under 500 characters.",
          dependentFields: [],
        });
      }
    }
  }

  // 7. Conditional Rules (FR-VAL-003)
  for (const condRule of schema.conditionalRules) {
    const triggerVal = payload[condRule.triggerField];
    if (condRule.condition(triggerVal, payload, schema.canonicalType)) {
      for (const depField of condRule.requiredFields) {
        if (isEmptyValue(payload[depField]) && !blockingFields.has(depField)) {
          pushIssue({
            field: depField,
            severity: "error",
            ruleCode: condRule.id,
            reason: condRule.reason,
            suggestedFix: condRule.suggestedFix,
            dependentFields: [condRule.triggerField, ...condRule.requiredFields],
          });
        }
      }
    }
  }

  // 7b. Sanity & Cross-Category Integrity Checks
  const crossCategoryFields = findCrossCategoryFields(payload, schema.canonicalType);
  for (const badField of crossCategoryFields) {
    const meta = getFieldMeta(badField);
    pushIssue({
      field: badField,
      severity: "error",
      ruleCode: "CROSS_CATEGORY_ATTRIBUTE_NOT_ALLOWED",
      reason: `"${meta.label}" does not belong to ${label} listings (possible cross-product leak).`,
      suggestedFix: "Clear this value or verify the product category before publishing.",
      dependentFields: [],
    });
  }

  if (payload.quantity === 0) {
    pushIssue({
      field: "quantity",
      severity: requirePositiveStock ? "error" : "warning",
      ruleCode: "OUT_OF_STOCK_LISTING",
      reason: "Available stock is 0 — this listing will be inactive/out of stock on Amazon.",
      suggestedFix: "Update stock quantity to 1 or more if inventory is ready to ship.",
      dependentFields: [],
    });
  }

  const highPriceLimit = HIGH_UNIT_PRICE_THRESHOLDS[payload.currency];
  if (
    highPriceLimit &&
    typeof payload.standard_price === "number" &&
    payload.standard_price >= highPriceLimit
  ) {
    pushIssue({
      field: "standard_price",
      severity: "warning",
      ruleCode: "SUSPICIOUS_HIGH_PRICE",
      reason: `Selling price is ${payload.standard_price} ${payload.currency}. Confirm this isn't an unconverted store currency (e.g., PKR/INR).`,
      suggestedFix: `Convert your Shopify price to ${marketConfig.currency} if needed.`,
      dependentFields: ["currency"],
    });
  }

  const weightInfo = parseWeightToPounds(payload.item_weight);
  if (weightInfo?.invalid) {
    pushIssue({
      field: "item_weight",
      severity: "error",
      ruleCode: "INVALID_WEIGHT",
      reason: weightInfo.reason,
      suggestedFix: "Enter a positive weight with its unit (e.g., 500 g, 1.5 kg, 2 lbs).",
      dependentFields: [],
    });
  } else if (weightInfo?.invalidUnit) {
    pushIssue({
      field: "item_weight",
      severity: "warning",
      ruleCode: "INVALID_WEIGHT_UNIT",
      reason: weightInfo.reason,
      suggestedFix: "Set a valid weight unit (mg, g, kg, oz, or pounds).",
      dependentFields: [],
    });
  } else if (weightInfo && weightInfo.pounds > 150) {
    pushIssue({
      field: "item_weight",
      severity: "warning",
      ruleCode: "SUSPICIOUS_HIGH_WEIGHT",
      reason: `Item weight is ${weightInfo.value} ${weightInfo.unit} (~${Math.round(weightInfo.pounds)} lbs), which looks unusually high. Check if Shopify stored grams as kg/lbs.`,
      suggestedFix: "Verify the weight and unit in your Shopify product details.",
      dependentFields: [],
    });
  }

  // 8. Optional Amazon SP-API Definitions Check (FR-VAL-008)
  const amazonIssues = checkAmazonApi
    ? await fetchAmazonSandboxSchemaIssues(
      String(productType || schema.canonicalType).toUpperCase(),
      marketplaceId
    )
    : [];

  // 9. Final Gate Outcome (FR-VAL-004 & FR-VAL-005)
  const allIssues = [...localIssues, ...amazonIssues];
  const blockingErrorCount = allIssues.filter((i) => i.severity === "error").length;
  const warningCount = allIssues.filter((i) => i.severity === "warning").length;
  const isValid = blockingErrorCount === 0;
  const statusOutcome = isValid ? "READY_FOR_REVIEW" : "VALIDATION_FAILED";

  return {
    isValid,
    statusOutcome,
    schemaVersion: VALIDATION_SCHEMA_VERSION,
    marketplaceId,
    productType: schema.canonicalType,
    localIssues,
    amazonIssues,
    blockingErrorCount,
    warningCount,
    validatedAt: new Date(),
  };
};