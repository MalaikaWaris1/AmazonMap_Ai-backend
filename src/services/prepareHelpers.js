import { Product } from "../models/Product.js";
import { DataCleaningAudit } from "../models/DataCleaningAudit.js";
import {
  isFieldAllowedForProductType,
  prunePayloadForProductType,
} from "./categorySchema.js";

export const PLACEHOLDER_BRAND = "Standard Vendor/Generic";

export const MARKETPLACE_CURRENCIES = {
  ATVPDKIKX0DER: "USD",
  A2EUQ1WTGCTBG2: "CAD",
  A1F83G8C2ARO7P: "GBP",
  A1PA6795UKMFR9: "EUR",
  A2VIGQ35RCS4UG: "AED",
  A21TJRUUN4KGV: "INR",
};

// Only these attributes may be copied from one product to others
export const SAFE_BULK_FIELDS = new Set([
  "brand",
  "country_of_origin",
  "condition_type",
  "warranty_description",
]);

export const DEPARTMENT_OPTIONS = [
  { value: "mens", label: "Men" },
  { value: "womens", label: "Women" },
  { value: "unisex", label: "Unisex Adult" },
  { value: "boys", label: "Boys" },
  { value: "girls", label: "Girls" },
  { value: "baby-boys", label: "Baby Boys" },
  { value: "baby-girls", label: "Baby Girls" },
];

export const COUNTRY_OPTIONS = [
  { value: "PK", label: "Pakistan" },
  { value: "CN", label: "China" },
  { value: "US", label: "United States" },
  { value: "GB", label: "United Kingdom" },
  { value: "IN", label: "India" },
  { value: "AE", label: "UAE" },
  { value: "TR", label: "Turkey" },
  { value: "BD", label: "Bangladesh" },
  { value: "VN", label: "Vietnam" },
  { value: "DE", label: "Germany" },
];

export const CONDITION_OPTIONS = [
  { value: "new_new", label: "New" },
  { value: "new_open_box", label: "Open Box" },
  { value: "refurbished_refurbished", label: "Refurbished" },
  { value: "used_like_new", label: "Used - Like New" },
  { value: "used_very_good", label: "Used - Very Good" },
  { value: "used_good", label: "Used - Good" },
  { value: "used_acceptable", label: "Used - Acceptable" },
];

export const CLOSURE_OPTIONS = [
  { value: "zipper", label: "Zipper" },
  { value: "lace-up", label: "Lace-Up" },
  { value: "slip-on", label: "Slip-On" },
  { value: "buckle", label: "Buckle" },
  { value: "hook-and-loop", label: "Velcro / Hook & Loop" },
  { value: "magnetic", label: "Magnetic" },
  { value: "button", label: "Button" },
];

export const FIT_OPTIONS = [
  { value: "regular", label: "Regular Fit" },
  { value: "slim", label: "Slim Fit" },
  { value: "relaxed", label: "Relaxed Fit" },
  { value: "oversized", label: "Oversized" },
  { value: "athletic", label: "Athletic" },
  { value: "tailored", label: "Tailored" },
];

export const POWER_SOURCE_OPTIONS = [
  { value: "battery_powered", label: "Battery Powered" },
  { value: "corded_electric", label: "Corded Electric" },
  { value: "usb", label: "USB Powered" },
  { value: "solar", label: "Solar" },
  { value: "manual", label: "No Power Needed" },
];

export const ITEM_FORM_OPTIONS = [
  { value: "cream", label: "Cream" },
  { value: "serum", label: "Serum" },
  { value: "liquid", label: "Liquid" },
  { value: "gel", label: "Gel" },
  { value: "powder", label: "Powder" },
  { value: "spray", label: "Spray" },
  { value: "balm", label: "Balm" },
  { value: "solid", label: "Solid / Bar" },
];

export const SKIN_TYPE_OPTIONS = [
  { value: "all", label: "All Skin Types" },
  { value: "dry", label: "Dry" },
  { value: "oily", label: "Oily" },
  { value: "combination", label: "Combination" },
  { value: "sensitive", label: "Sensitive" },
  { value: "normal", label: "Normal" },
];

export const MERCHANT_COMPLETABLE_FIELDS = [
  // --- Universal required Amazon listing fields ---
  {
    field: "item_name",
    label: "Product title",
    question: "What should the Amazon product title be?",
    helpText: "Clear titles with brand, product type, and key detail convert better.",
    placeholder: "e.g., Classic Men's Leather Oxford Shoes",
    inputType: "text",
    required: true,
    maxLength: 200,
    minLength: 5,
  },
  {
    field: "sku",
    label: "Seller SKU",
    question: "What SKU should track this product?",
    helpText: "Use your internal code, or tap Auto-generate to create a unique one.",
    placeholder: "e.g., SHOE-BLK-001",
    inputType: "sku",
    required: true,
    maxLength: 64,
  },
  {
    field: "standard_price",
    label: "Selling price",
    question: "What price should customers pay on Amazon?",
    helpText: "Enter a value greater than 0.",
    placeholder: "e.g., 49.99",
    inputType: "number",
    required: true,
    min: 0.01,
    step: "0.01",
  },
  {
    field: "quantity",
    label: "Available stock",
    question: "How many units are ready to ship?",
    helpText: "Enter a whole number (0 or more).",
    placeholder: "e.g., 25",
    inputType: "number",
    required: true,
    min: 0,
    step: "1",
  },
  {
    field: "brand",
    label: "Brand name",
    question: "What is the brand name of this item?",
    helpText: "Choose Generic if the product is unbranded.",
    placeholder: "e.g., Nike, Sony, or Generic",
    inputType: "text",
    required: true,
    maxLength: 80,
    chips: ["Generic"],
  },
  {
    field: "external_product_id",
    label: "Barcode (UPC / EAN / GTIN)",
    question: "Do you have a valid UPC, EAN, or GTIN barcode?",
    helpText: "Enter an 8, 12, 13, or 14 digit GS1 barcode, or select GTIN Exemption.",
    placeholder: "e.g., 012345678905",
    inputType: "barcode",
    required: true,
    maxLength: 20,
    chips: [{ value: "EXEMPT", label: "No barcode (GTIN Exemption)" }],
  },
  {
    field: "country_of_origin",
    label: "Country of origin",
    question: "Where was this product manufactured or assembled?",
    helpText: "Stored as Amazon's 2-letter ISO country code.",
    placeholder: "Select country",
    inputType: "select",
    required: true,
    options: COUNTRY_OPTIONS,
    chips: [
      { value: "US", label: "United States" },
      { value: "CN", label: "China" },
      { value: "PK", label: "Pakistan" },
      { value: "GB", label: "United Kingdom" },
      { value: "IN", label: "India" },
    ],
  },
  {
    field: "bullet_points",
    label: "Key highlights",
    question: "What are the top features or benefits shoppers should see first?",
    helpText: "Add 1 to 5 short highlights (one per line).",
    placeholder: "One highlight per line",
    inputType: "bullets",
    required: true,
    maxItems: 5,
    maxItemLength: 500,
  },

  // --- Shared & Category-specific attributes ---
  {
    field: "color",
    label: "Color",
    question: "What is the primary color?",
    helpText: "Helps shoppers filter color variants accurately.",
    placeholder: "e.g., Matte Black, Navy Blue",
    inputType: "text",
    required: false,
    maxLength: 60,
  },
  {
    field: "size",
    label: "Size",
    question: "What size is this item?",
    helpText: "Required for apparel and footwear (e.g., M, L, US 10).",
    placeholder: "e.g., Medium, US 10",
    inputType: "text",
    required: false,
    maxLength: 60,
  },
  {
    field: "department_name",
    label: "Audience",
    question: "Who is this product made for?",
    helpText: "Select the target department for Amazon search filters.",
    placeholder: "Select audience",
    inputType: "select",
    required: false,
    options: DEPARTMENT_OPTIONS,
  },
  {
    field: "material_type",
    label: "Material",
    question: "What is the primary material?",
    helpText: "e.g., Full-Grain Leather, 100% Cotton, Ceramic, Stainless Steel.",
    placeholder: "e.g., Genuine Leather",
    inputType: "text",
    required: false,
    maxLength: 80,
  },
  {
    field: "model_number",
    label: "Model number",
    question: "What is the manufacturer model or part number?",
    helpText: "Required by Amazon for most electronics listings.",
    placeholder: "e.g., WH-1000XM5 or LT-2026-BLK",
    inputType: "text",
    required: false,
    maxLength: 60,
  },
  {
    field: "warranty_description",
    label: "Warranty",
    question: "What warranty comes with this product?",
    helpText: "State duration and coverage, or choose No warranty.",
    placeholder: "e.g., 1-year manufacturer warranty",
    inputType: "text",
    required: false,
    maxLength: 160,
    chips: [
      "1-year manufacturer warranty",
      "6-month limited warranty",
      "No warranty",
    ],
  },
  {
    field: "batteries_required",
    label: "Batteries required",
    question: "Does this item require batteries to operate?",
    helpText: "Required for Amazon hazmat and electronics compliance.",
    inputType: "boolean",
    required: false,
  },
  {
    field: "connectivity_technology",
    label: "Connectivity",
    question: "How does this device connect?",
    helpText: "e.g., Bluetooth, Wi-Fi, USB-C, HDMI, Wired.",
    placeholder: "e.g., Bluetooth 5.3, USB-C",
    inputType: "text",
    required: false,
    maxLength: 80,
    chips: ["Bluetooth", "Wi-Fi", "USB-C", "Wired"],
  },
  {
    field: "power_source_type",
    label: "Power source",
    question: "How is this product powered?",
    helpText: "Optional power specification.",
    placeholder: "Select power source",
    inputType: "select",
    required: false,
    options: POWER_SOURCE_OPTIONS,
  },
  {
    field: "number_of_items",
    label: "Number of items",
    question: "How many pieces or items are included in one purchase?",
    helpText: "Enter 1 for a single item, or total piece count for a set (e.g., 16).",
    placeholder: "e.g., 1 or 16",
    inputType: "number",
    required: false,
    min: 1,
    step: "1",
    chips: ["1", "4", "6", "12", "16"],
  },
  {
    field: "capacity",
    label: "Capacity / Dimensions",
    question: "What is the capacity or fit size?",
    helpText: "e.g., Fits 15.6\" laptop, 25L, 500ml, 1.5 QT.",
    placeholder: "e.g., 15.6 inch / 25L",
    inputType: "text",
    required: false,
    maxLength: 60,
  },
  {
    field: "is_dishwasher_safe",
    label: "Dishwasher safe",
    question: "Is this item dishwasher safe?",
    helpText: "Helpful for dinnerware, mugs, and cookware.",
    inputType: "boolean",
    required: false,
  },
  {
    field: "closure_type",
    label: "Closure type",
    question: "What type of closure does it have?",
    helpText: "e.g., Zipper, Lace-Up, Slip-On, Buckle.",
    placeholder: "Select closure type",
    inputType: "select",
    required: false,
    options: CLOSURE_OPTIONS,
  },
  {
    field: "fit_type",
    label: "Fit type",
    question: "What is the garment fit?",
    helpText: "e.g., Regular, Slim, Relaxed, Oversized.",
    placeholder: "Select fit type",
    inputType: "select",
    required: false,
    options: FIT_OPTIONS,
  },
  {
    field: "heel_type",
    label: "Heel / Sole type",
    question: "What style of heel or sole does this footwear have?",
    helpText: "Optional, e.g., Flat, Block, Wedge, Rubber lug.",
    placeholder: "e.g., Flat",
    inputType: "text",
    required: false,
    maxLength: 60,
    chips: ["Flat", "Low Block", "Stiletto", "Wedge"],
  },
  {
    field: "care_instructions",
    label: "Care instructions",
    question: "How should customers clean or care for this item?",
    helpText: "Optional, e.g., Machine wash cold, Hand wash only, Wipe clean.",
    placeholder: "e.g., Machine wash cold",
    inputType: "text",
    required: false,
    maxLength: 100,
    chips: ["Machine wash cold", "Hand wash only", "Wipe with dry cloth"],
  },
  {
    field: "item_form",
    label: "Item form",
    question: "What form is this beauty product in?",
    helpText: "e.g., Serum, Cream, Liquid, Gel, Powder.",
    placeholder: "Select form",
    inputType: "select",
    required: false,
    options: ITEM_FORM_OPTIONS,
  },
  {
    field: "skin_type",
    label: "Skin type",
    question: "Which skin types is this suitable for?",
    helpText: "Helps shoppers pick the right skincare match.",
    placeholder: "Select skin type",
    inputType: "select",
    required: false,
    options: SKIN_TYPE_OPTIONS,
  },
  {
    field: "unit_count",
    label: "Net volume / weight",
    question: "What is the net volume or count (e.g., 30 ml, 2 oz)?",
    helpText: "Required for pricing-per-unit display on Amazon beauty listings.",
    placeholder: "e.g., 30 ml",
    inputType: "text",
    required: false,
    maxLength: 40,
  },
  {
    field: "ingredients",
    label: "Key ingredients",
    question: "List the key ingredients",
    helpText: "Optional, e.g., Niacinamide 5%, Hyaluronic Acid, Vitamin C.",
    placeholder: "e.g., Hyaluronic Acid, Vitamin C",
    inputType: "textarea",
    required: false,
    maxLength: 1000,
  },
  {
    field: "sport_type",
    label: "Sport / Activity",
    question: "Which sport or activity is this built for?",
    helpText: "e.g., Running, Yoga, Hiking, Cycling, Gym Training.",
    placeholder: "e.g., Running",
    inputType: "text",
    required: false,
    maxLength: 60,
  },
  {
    field: "condition_type",
    label: "Condition",
    question: "What condition is this item in?",
    helpText: "Defaults to New.",
    placeholder: "Select condition",
    inputType: "select",
    required: false,
    options: CONDITION_OPTIONS,
  },
  {
    field: "product_description",
    label: "Description",
    question: "Want to refine the product description?",
    helpText: "Optional plain-text summary shown on the listing page.",
    placeholder: "Short, clear product overview",
    inputType: "textarea",
    required: false,
    maxLength: 2000,
  },
];

const FIELD_META_MAP = new Map(MERCHANT_COMPLETABLE_FIELDS.map((f) => [f.field, f]));

const UNIVERSAL_REQUIRED_FIELDS = [
  { field: "item_name", weight: 14, errorMsg: "Add a clear product title (at least 5 characters)." },
  { field: "sku", weight: 12, errorMsg: "Add a SKU or auto-generate one." },
  { field: "standard_price", weight: 14, errorMsg: "Enter a selling price greater than 0." },
  { field: "quantity", weight: 8, errorMsg: "Enter the available stock (0 or more)." },
  { field: "brand", weight: 12, errorMsg: "Enter the brand name or choose Generic." },
  { field: "external_product_id", weight: 12, errorMsg: "Enter a valid GS1 barcode or select GTIN Exemption." },
  { field: "country_of_origin", weight: 10, errorMsg: "Select the country where this item was made." },
  { field: "bullet_points", weight: 10, errorMsg: "Add at least one key product highlight." },
];

export const PRODUCT_TYPE_REQUIREMENTS = {
  CLOTHING: {
    required: ["color", "size", "department_name", "material_type"],
    optional: ["fit_type", "care_instructions"],
  },
  SHOES: {
    required: ["color", "size", "department_name", "material_type"],
    optional: ["closure_type", "heel_type"],
  },
  ELECTRONICS: {
    required: ["model_number", "warranty_description", "batteries_required"],
    optional: ["connectivity_technology", "power_source_type", "color"],
  },
  HOME_AND_KITCHEN: {
    required: ["material_type", "number_of_items"],
    optional: ["color", "capacity", "is_dishwasher_safe", "care_instructions"],
  },
  LUGGAGE_AND_BAGS: {
    required: ["color", "material_type"],
    optional: ["capacity", "closure_type", "department_name"],
  },
  ACCESSORIES: {
    required: ["color", "material_type"],
    optional: ["department_name", "size"],
  },
  BEAUTY: {
    required: ["item_form", "skin_type", "unit_count"],
    optional: ["ingredients"],
  },
  SPORTING_GOODS: {
    required: ["material_type", "sport_type"],
    optional: ["size", "color"],
  },
  PRODUCT: {
    required: [],
    optional: ["color", "size", "material_type", "department_name"],
  },
};

const PRODUCT_TYPE_ALIASES = {
  APPAREL: "CLOTHING",
  CLOTHING: "CLOTHING",
  SHIRT: "CLOTHING",
  TSHIRT: "CLOTHING",
  DRESS: "CLOTHING",
  PANTS: "CLOTHING",
  JACKET: "CLOTHING",
  OUTERWEAR: "CLOTHING",
  SWEATER: "CLOTHING",
  HOODIE: "CLOTHING",
  SHOES: "SHOES",
  SHOE: "SHOES",
  FOOTWEAR: "SHOES",
  SNEAKERS: "SHOES",
  BOOTS: "SHOES",
  SANDALS: "SHOES",
  ELECTRONICS: "ELECTRONICS",
  LAPTOP: "ELECTRONICS",
  HEADPHONES: "ELECTRONICS",
  MONITOR: "ELECTRONICS",
  KEYBOARD: "ELECTRONICS",
  MOUSE: "ELECTRONICS",
  TABLET: "ELECTRONICS",
  PHONE: "ELECTRONICS",
  SMARTPHONE: "ELECTRONICS",
  PRINTER: "ELECTRONICS",
  ROUTER: "ELECTRONICS",
  CAMERA: "ELECTRONICS",
  SPEAKER: "ELECTRONICS",
  STORAGE: "ELECTRONICS",
  COMPUTER_ADD_ON: "ELECTRONICS",
  HOME_AND_KITCHEN: "HOME_AND_KITCHEN",
  HOME_APPLIANCES: "HOME_AND_KITCHEN",
  APPLIANCE: "HOME_AND_KITCHEN",
  APPLIANCES: "HOME_AND_KITCHEN",
  HOME: "HOME_AND_KITCHEN",
  KITCHEN: "HOME_AND_KITCHEN",
  DINNERWARE: "HOME_AND_KITCHEN",
  COOKWARE: "HOME_AND_KITCHEN",
  VACUUM_CLEANER: "HOME_AND_KITCHEN",
  COFFEE_MAKER: "HOME_AND_KITCHEN",
  LUGGAGE_AND_BAGS: "LUGGAGE_AND_BAGS",
  LUGGAGE: "LUGGAGE_AND_BAGS",
  BAG: "LUGGAGE_AND_BAGS",
  BAGS: "LUGGAGE_AND_BAGS",
  BACKPACK: "LUGGAGE_AND_BAGS",
  HANDBAG: "LUGGAGE_AND_BAGS",
  WALLET: "LUGGAGE_AND_BAGS",
  ACCESSORIES: "ACCESSORIES",
  JEWELRY: "ACCESSORIES",
  EYEWEAR: "ACCESSORIES",
  WATCH: "ACCESSORIES",
  BEAUTY: "BEAUTY",
  SKIN_CARE_AGENT: "BEAUTY",
  COSMETIC: "BEAUTY",
  PERSONAL_CARE: "BEAUTY",
  HEALTH_AND_BEAUTY: "BEAUTY",
  SPORTING_GOODS: "SPORTING_GOODS",
  SPORTS: "SPORTING_GOODS",
  FITNESS: "SPORTING_GOODS",
  OUTDOOR_RECREATION_PRODUCT: "SPORTING_GOODS",
};

export const formatProductTypeLabel = (productType = "PRODUCT") =>
  String(productType || "PRODUCT")
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());

export const isPlaceholderBrand = (brand = "") => {
  const clean = String(brand || "").trim().toLowerCase();
  return !clean || clean === PLACEHOLDER_BRAND.toLowerCase() || clean === "n/a";
};

export const cleanRealSku = (sku = "") => {
  const clean = String(sku || "").trim();
  if (!clean || clean.toUpperCase() === "N/A") return "";
  return clean;
};

const isBlankValue = (value) =>
  value === undefined || value === null || String(value).trim() === "";

const matchSelectOption = (rawVal, options = []) => {
  const needle = String(rawVal ?? "").trim().toLowerCase();
  if (!needle) return "";
  for (const opt of options) {
    if (String(opt.value).toLowerCase() === needle) return opt.value;
    if (String(opt.label).toLowerCase() === needle) return opt.value;
  }
  return null;
};

const normalizeBooleanString = (rawVal) => {
  if (rawVal === true) return "true";
  if (rawVal === false) return "false";
  const clean = String(rawVal ?? "").trim().toLowerCase();
  if (!clean) return "";
  if (["true", "yes", "y", "1"].includes(clean)) return "true";
  if (["false", "no", "n", "0"].includes(clean)) return "false";
  return null;
};

export const extractShopifyOptions = (rawShopifyData = {}) => {
  const variant = Array.isArray(rawShopifyData?.variants)
    ? rawShopifyData.variants[0] || {}
    : {};
  const options = Array.isArray(rawShopifyData?.options)
    ? rawShopifyData.options
    : [];

  const result = {};
  options.forEach((opt, idx) => {
    const name = String(opt?.name || "").trim().toLowerCase();
    const val = String(variant[`option${idx + 1}`] ?? "").trim();
    if (!name || !val || val.toLowerCase() === "default title") return;
    result[name] = val;
  });

  return {
    color: result.color || result.colour || "",
    size: result.size || "",
    material: result.material || "",
    style: result.style || "",
    hasSizeOption: Boolean(result.size),
    hasColorOption: Boolean(result.color || result.colour),
  };
};

export const inferProductType = (product = {}, cleaned = {}) => {
  const text = `${cleaned.category || product.category || ""} ${
    cleaned.title || product.title || ""
  } ${cleaned.tags || product.rawShopifyData?.tags || ""}`.toLowerCase();

  // Check bags/luggage BEFORE electronics so "Smart laptop bag" maps accurately
  if (
    /\b(laptop\s*(bag|backpack|sleeve|case|tote)|backpack|handbag|tote|messenger\s*bag|duffel|luggage|suitcase|briefcase|purse|crossbody|clutch|wallet|fanny\s*pack)\b/.test(
      text
    )
  ) {
    return "LUGGAGE_AND_BAGS";
  }
  if (/\b(shoe|shoes|sneaker|boot|heel|sandal|loafer|slipper|footwear)\b/.test(text)) {
    return "SHOES";
  }
  if (
    /\b(t-shirt|tshirt|tee|shirt|blouse|hoodie|sweatshirt|sweater|jacket|coat|dress|skirt|jeans|trouser|pant|pants|short|shorts|apparel|clothing|kurta|polo)\b/.test(
      text
    )
  ) {
    return "CLOTHING";
  }
  if (
    /\b(laptop|notebook|desktop|phone|smartphone|tablet|ipad|earbud|headphone|airpod|speaker|charger|adapter|cable|hub|ssd|hdd|microsd|sd\s*card|monitor|keyboard|mouse|webcam|router|smart\s*watch|smartwatch|electronic|camera|printer)\b/.test(
      text
    )
  ) {
    return "ELECTRONICS";
  }
  if (
    /\b(dinner|dinnerware|plate|bowl|mug|cup|glassware|glass|kitchen|cookware|pan|pot|blender|toaster|kettle|vacuum|air\s*fryer|coffee\s*maker|appliance|decor|lamp|pillow|bedding|sheet|towel)\b/.test(
      text
    )
  ) {
    return "HOME_AND_KITCHEN";
  }
  if (/\b(snowboard|ski|bike|bicycle|dumbbell|fitness|yoga|gym|treadmill|sport|camping|tent)\b/.test(text)) {
    return "SPORTING_GOODS";
  }
  if (/\b(belt|sunglass|sunglasses|watch|hat|cap|beanie|scarf|glove|jewelry|ring|necklace|bracelet|earring|accessor)\b/.test(text)) {
    return "ACCESSORIES";
  }
  if (/\b(serum|cream|moisturizer|lotion|cleanser|shampoo|conditioner|soap|perfume|fragrance|makeup|lipstick|foundation|beauty|skincare|skin)\b/.test(text)) {
    return "BEAUTY";
  }
  return "PRODUCT";
};

export const normalizeProductType = (rawType = "", product = {}, cleaned = {}) => {
  const key = String(rawType || "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  if (PRODUCT_TYPE_ALIASES[key]) return PRODUCT_TYPE_ALIASES[key];
  return inferProductType(product, cleaned);
};

// One shared way to decide a listing's category
export const resolveListingProductType = (product = {}, fallbackType = "") => {
  const cleaned = product.cleanedData || {};
  const inferred = inferProductType(product, cleaned);
  if (inferred === "LUGGAGE_AND_BAGS") return inferred;
  const rawType =
    fallbackType || product.aiMapping?.amazonListing?.productType || "";
  return rawType ? normalizeProductType(rawType, product, cleaned) : inferred;
};

export const suggestBulletsFromDescription = (description = "", title = "") => {
  const text = String(description || "")
    .replace(/<[^>]*>?/gm, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!text) return [];

  const chunks = text
    .split(/(?<=[.!?])\s+|\s*•\s*|\s*;\s*/)
    .map((s) => s.trim())
    .filter(
      (s) =>
        s.length >= 18 &&
        s.length <= 220 &&
        s.toLowerCase() !== String(title || "").toLowerCase()
    );

  return chunks.slice(0, 3);
};

export const normalizeBarcodeInput = (value = "") => {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (raw.toUpperCase() === "EXEMPT") return "EXEMPT";
  return raw.replace(/[\s-]+/g, "");
};

export const computeGs1CheckDigit = (dataDigits = "") => {
  let sum = 0;
  let weight = 3;
  for (let i = dataDigits.length - 1; i >= 0; i -= 1) {
    sum += Number(dataDigits[i]) * weight;
    weight = weight === 3 ? 1 : 3;
  }
  return (10 - (sum % 10)) % 10;
};

export const validateBarcodeDetails = (value = "") => {
  const clean = normalizeBarcodeInput(value);
  if (!clean) {
    return {
      valid: false,
      normalized: "",
      message: "Enter a UPC/EAN/GTIN barcode or choose GTIN Exemption.",
    };
  }
  if (clean === "EXEMPT") {
    return { valid: true, normalized: "EXEMPT", format: "EXEMPT", message: null };
  }
  if (!/^\d+$/.test(clean)) {
    return {
      valid: false,
      normalized: clean,
      message: "Barcode must contain digits only, or choose GTIN Exemption.",
    };
  }
  if (![8, 12, 13, 14].includes(clean.length)) {
    return {
      valid: false,
      normalized: clean,
      message: `Barcode must be 8, 12, 13, or 14 digits (got ${clean.length}), or choose GTIN Exemption.`,
    };
  }
  const body = clean.slice(0, -1);
  const actual = Number(clean.slice(-1));
  const expected = computeGs1CheckDigit(body);
  if (actual !== expected) {
    const label =
      clean.length === 12
        ? "12-digit UPC"
        : clean.length === 13
        ? "13-digit EAN"
        : `GTIN-${clean.length}`;
    return {
      valid: false,
      normalized: clean,
      message: `Invalid ${label} check digit (expected ${expected}, got ${actual}).`,
    };
  }
  return { valid: true, normalized: clean, format: `GTIN-${clean.length}`, message: null };
};

export const isValidBarcode = (value = "") => validateBarcodeDetails(value).valid;

export const generateDeterministicSku = (product = {}) => {
  const tail = String(product.shopifyProductId || product._id || "ITEM")
    .replace(/[^a-zA-Z0-9]/g, "")
    .slice(-8)
    .toUpperCase();
  return `AMZ-${tail}`;
};

export const buildRuleFallbackMapping = (product = {}, marketplaceId = "ATVPDKIKX0DER") => {
  const cleaned = product.cleanedData || {};
  const raw = product.rawShopifyData || {};
  const variant = Array.isArray(raw.variants) ? raw.variants[0] || {} : {};
  const options = extractShopifyOptions(raw);
  const currency = MARKETPLACE_CURRENCIES[marketplaceId] || "USD";
  const productType = inferProductType(product, cleaned);
  const title = cleaned.title || product.title || "";
  const brand = !isPlaceholderBrand(cleaned.brand)
    ? cleaned.brand
    : !isPlaceholderBrand(raw.vendor)
    ? String(raw.vendor).trim()
    : "";
  const price = Number(cleaned.price ?? product.price ?? variant.price ?? 0);

  const attributes = {};
  if (title) attributes.item_name = [{ value: title, marketplace_id: marketplaceId }];
  if (brand) attributes.brand = [{ value: brand, marketplace_id: marketplaceId }];
  if (options.color) attributes.color = [{ value: options.color, marketplace_id: marketplaceId }];
  if (options.size) attributes.size = [{ value: options.size, marketplace_id: marketplaceId }];
  if (options.material) attributes.material = [{ value: options.material, marketplace_id: marketplaceId }];
  if (Number.isFinite(price) && price > 0) {
    attributes.standard_price = [
      { value: Number(price.toFixed(2)), currency, marketplace_id: marketplaceId },
    ];
  }

  return {
    status: "needs_review",
    amazonListing: {
      productType,
      requirements: "LISTING",
      attributes,
    },
    issues: [],
    filledFields: Object.keys(attributes),
    repairedJson: false,
    sourceQuality: raw?.title ? "full" : "limited",
    model: "rule-fallback",
    error: null,
    durationMs: 0,
    generatedAt: new Date(),
  };
};

export const extractFlatCandidateFromProduct = (
  product = {},
  {
    marketplaceId = "ATVPDKIKX0DER",
    existingCandidate = null,
    productType = "",
  } = {}
) => {
  const aiListing = product.aiMapping?.amazonListing || {};
  const attrs = aiListing.attributes || {};
  const cleaned = product.cleanedData || {};
  const original = product.originalData || {};
  const raw = product.rawShopifyData || {};
  const variant = Array.isArray(raw.variants) ? raw.variants[0] || {} : {};
  const options = extractShopifyOptions(raw);
  const existing =
    existingCandidate && typeof existingCandidate === "object" ? existingCandidate : {};
  const manualSet = new Set(product.prepareMeta?.manualFields || []);

  const readAttr = (...keys) => {
    for (const key of keys) {
      const val = attrs[key];
      if (Array.isArray(val) && val[0]?.value !== undefined) return val[0].value;
      if (val !== undefined && !Array.isArray(val)) return val;
    }
    return undefined;
  };

  const pickTextField = (fieldName, fallbackVal = "") => {
    if (manualSet.has(fieldName) && existing[fieldName] !== undefined) {
      return existing[fieldName];
    }
    const current = existing[fieldName];
    const val = isBlankValue(current) ? fallbackVal : current;
    return val === null || val === undefined ? "" : String(val).trim();
  };

  const currency =
    attrs.standard_price?.[0]?.currency ||
    existing.currency ||
    MARKETPLACE_CURRENCIES[marketplaceId] ||
    "USD";

  const pickBrand = () => {
    if (manualSet.has("brand") && !isPlaceholderBrand(existing.brand)) return existing.brand;
    const candidates = [cleaned.brand, readAttr("brand"), raw.vendor, existing.brand];
    for (const c of candidates) {
      if (!isPlaceholderBrand(c)) return String(c).trim();
    }
    return "";
  };

  const rawPriceVal =
    manualSet.has("standard_price") && Number(existing.standard_price) > 0
      ? Number(existing.standard_price)
      : Number(
          cleaned.price > 0
            ? cleaned.price
            : readAttr("standard_price") ?? product.price ?? variant.price ?? 0
        );

  const aiBullets = Array.isArray(attrs.bullet_point)
    ? attrs.bullet_point.map((b) => (typeof b === "object" ? b?.value : b)).filter(Boolean)
    : [];

  const bullets =
    Array.isArray(existing.bullet_points) && existing.bullet_points.length > 0
      ? existing.bullet_points
      : aiBullets;

  const barcode = normalizeBarcodeInput(
    existing.external_product_id ||
      readAttr("externally_assigned_product_identifier", "external_product_id") ||
      variant.barcode ||
      ""
  );

  const rawCountry =
    existing.country_of_origin || readAttr("country_of_origin") || "";
  const countryCode = matchSelectOption(rawCountry, COUNTRY_OPTIONS) || rawCountry;

  const departmentGuess = (() => {
    const existingDept =
      readAttr("department", "department_name") || existing.department_name || "";
    if (existingDept) return matchSelectOption(existingDept, DEPARTMENT_OPTIONS) || existingDept;
    const text = `${cleaned.title || product.title || ""} ${raw.tags || ""}`.toLowerCase();
    if (/\b(women|women's|womens|ladies)\b/.test(text)) return "womens";
    if (/\b(men|men's|mens|gents)\b/.test(text)) return "mens";
    if (/\b(boys|boy)\b/.test(text)) return "boys";
    if (/\b(girls|girl)\b/.test(text)) return "girls";
    return "";
  })();

  const rawBrowseNode =
    readAttr("recommended_browse_nodes") ?? existing.recommended_browse_nodes ?? null;
  const weightVal = Number.parseFloat(variant.weight ?? cleaned.weight ?? 0);
  const weightUnit = String(variant.weight_unit || cleaned.weight_unit || "").trim();

  const rawBatteries =
    existing.batteries_required ?? readAttr("batteries_required") ?? "";
  const rawDishwasher =
    existing.is_dishwasher_safe ?? readAttr("is_dishwasher_safe") ?? "";

  const stock = Number(cleaned.inventoryCount ?? product.inventory);
  const quantity =
    manualSet.has("quantity") && !isBlankValue(existing.quantity)
      ? Number(existing.quantity)
      : Number.isFinite(stock)
      ? stock
      : 0;

  const candidate = {
    item_name:
      (manualSet.has("item_name") && existing.item_name) ||
      readAttr("item_name") ||
      cleaned.title ||
      product.title ||
      "",
    brand: pickBrand(),
    product_description:
      (manualSet.has("product_description") && existing.product_description) ||
      readAttr("product_description") ||
      cleaned.description ||
      original.description ||
      "",
    bullet_point: bullets,
    standard_price: {
      value: Number.isFinite(rawPriceVal) && rawPriceVal > 0 ? rawPriceVal : 0,
      currency,
    },
    quantity,
    main_image_url:
      cleaned.imageUrl || product.imageUrl || raw.image?.src || raw.images?.[0]?.src || "",
    condition_type:
      existing.condition_type || readAttr("condition_type") || "new_new",
    department:
      (manualSet.has("department_name") && existing.department_name) || departmentGuess,
    color: pickTextField("color", readAttr("color") || options.color || ""),
    size: pickTextField("size", readAttr("size") || options.size || ""),
    material_type: pickTextField(
      "material_type",
      readAttr("material", "material_type") || options.material || ""
    ),
    external_product_id: barcode,
    country_of_origin: countryCode,
    model_number: pickTextField("model_number", readAttr("model_number", "part_number") || ""),
    warranty_description: pickTextField(
      "warranty_description",
      readAttr("warranty_description") || ""
    ),
    batteries_required: normalizeBooleanString(rawBatteries) || "",
    connectivity_technology: pickTextField(
      "connectivity_technology",
      readAttr("connectivity_technology") || ""
    ),
    power_source_type: pickTextField(
      "power_source_type",
      readAttr("power_source_type") || ""
    ),
    number_of_items:
      existing.number_of_items || readAttr("number_of_items") || "",
    capacity: pickTextField("capacity", readAttr("capacity") || ""),
    is_dishwasher_safe: normalizeBooleanString(rawDishwasher) || "",
    closure_type: pickTextField("closure_type", readAttr("closure_type") || ""),
    fit_type: pickTextField("fit_type", readAttr("fit_type") || ""),
    heel_type: pickTextField("heel_type", readAttr("heel_type") || ""),
    care_instructions: pickTextField(
      "care_instructions",
      readAttr("care_instructions") || ""
    ),
    item_form: pickTextField("item_form", readAttr("item_form") || ""),
    skin_type: pickTextField("skin_type", readAttr("skin_type") || ""),
    unit_count: pickTextField("unit_count", readAttr("unit_count") || ""),
    ingredients: pickTextField("ingredients", readAttr("ingredients") || ""),
    sport_type: pickTextField("sport_type", readAttr("sport_type") || ""),
  };

  if (rawBrowseNode !== null && rawBrowseNode !== undefined && rawBrowseNode !== "") {
    candidate.recommended_browse_nodes = String(rawBrowseNode);
  }

  if (Number.isFinite(weightVal) && weightVal > 0 && weightUnit) {
    candidate.item_weight = { value: weightVal, unit: weightUnit };
  } else if (existing.item_weight) {
    candidate.item_weight = existing.item_weight;
  }

  const resolvedType = resolveListingProductType(product, productType);
  // bullet_point / department are aliases, so keep them out of pruning
  const { bullet_point, department, ...rest } = candidate;
  const pruned = prunePayloadForProductType(rest, resolvedType, {
    stripEmpty: true,
  });
  pruned.bullet_point = bullet_point;
  if (isFieldAllowedForProductType("department_name", resolvedType)) {
    pruned.department = department;
  }
  return pruned;
};

export const normalizeToCandidatePayload = (
  transformedData = {},
  productType = ""
) => {
  const priceObj =
    typeof transformedData.standard_price === "object" &&
    transformedData.standard_price !== null
      ? transformedData.standard_price
      : { value: Number(transformedData.standard_price || 0), currency: "USD" };

  const numericPrice = Number(priceObj.value);
  const candidatePayload = {
    ...transformedData,
    standard_price: Number.isFinite(numericPrice) && numericPrice >= 0 ? numericPrice : 0,
    currency: priceObj.currency || transformedData.currency || "USD",
    bullet_points: Array.isArray(transformedData.bullet_point)
      ? transformedData.bullet_point.map((b) => String(b).trim()).filter(Boolean)
      : Array.isArray(transformedData.bullet_points)
      ? transformedData.bullet_points.map((b) => String(b).trim()).filter(Boolean)
      : [],
    department_name: transformedData.department || transformedData.department_name || "",
  };
  delete candidatePayload.bullet_point;
  delete candidatePayload.department;

  return productType
    ? prunePayloadForProductType(candidatePayload, productType, { stripEmpty: true })
    : candidatePayload;
};

// Strict allowlist sanitizer — prevents mass assignment & rejects malformed values
export const sanitizeMerchantAnswers = (rawAnswers = {}) => {
  const cleaned = {};
  const fieldErrors = {};

  for (const [key, rawVal] of Object.entries(rawAnswers || {})) {
    const meta = FIELD_META_MAP.get(key);
    if (!meta || rawVal === undefined) continue;

    if (key === "bullet_points") {
      const list = Array.isArray(rawVal)
        ? rawVal
        : typeof rawVal === "string"
        ? rawVal.split(/\r?\n/)
        : [];
      cleaned.bullet_points = list
        .map((item) =>
          String(item ?? "")
            .replace(/<[^>]*>?/g, "")
            .replace(/\s+/g, " ")
            .trim()
        )
        .filter(Boolean)
        .slice(0, meta.maxItems || 5)
        .map((item) => item.slice(0, meta.maxItemLength || 500));
      continue;
    }

    if (key === "standard_price") {
      if (rawVal === "" || rawVal === null) {
        cleaned.standard_price = 0;
        continue;
      }
      const num = Number.parseFloat(String(rawVal).replace(/[^0-9.-]/g, ""));
      if (!Number.isFinite(num) || num <= 0) {
        fieldErrors.standard_price = "Enter a valid price greater than 0.";
        continue;
      }
      cleaned.standard_price = Number(num.toFixed(2));
      continue;
    }

    if (key === "quantity") {
      if (isBlankValue(rawVal)) continue;
      const num = Number(String(rawVal).trim());
      if (!Number.isInteger(num) || num < 0) {
        fieldErrors.quantity = "Stock quantity must be a whole number (0 or more).";
        continue;
      }
      cleaned.quantity = num;
      continue;
    }

    if (key === "number_of_items") {
      if (rawVal === "" || rawVal === null) {
        cleaned.number_of_items = "";
        continue;
      }
      const num = Number(String(rawVal).trim());
      if (!Number.isInteger(num) || num < 1) {
        fieldErrors.number_of_items = "Enter a whole number of items (1 or more).";
        continue;
      }
      cleaned.number_of_items = num;
      continue;
    }

    if (key === "external_product_id") {
      const check = validateBarcodeDetails(rawVal);
      if (rawVal !== "" && rawVal !== null && !check.valid) {
        fieldErrors.external_product_id = check.message;
        continue;
      }
      cleaned.external_product_id = check.normalized;
      continue;
    }

    if (meta.inputType === "boolean") {
      const normalized = normalizeBooleanString(rawVal);
      if (normalized === null) {
        fieldErrors[key] = `Please select Yes or No for ${meta.label}.`;
        continue;
      }
      cleaned[key] = normalized;
      continue;
    }

    if (meta.inputType === "select" && Array.isArray(meta.options)) {
      if (rawVal === "" || rawVal === null) {
        cleaned[key] = "";
        continue;
      }
      const matched = matchSelectOption(rawVal, meta.options);
      if (matched === null) {
        fieldErrors[key] = `Select a valid option for ${meta.label}.`;
        continue;
      }
      cleaned[key] = matched;
      continue;
    }

    if (key === "sku") {
      cleaned.sku = String(rawVal || "")
        .replace(/\s+/g, "-")
        .replace(/[^a-zA-Z0-9._-]/g, "")
        .slice(0, meta.maxLength || 64);
      continue;
    }

    cleaned[key] = String(rawVal ?? "")
      .replace(/<[^>]*>?/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, meta.maxLength || 250);
  }

  return { cleaned, fieldErrors };
};

const isFieldValueValid = (meta, value) => {
  if (meta.field === "item_name") return String(value || "").trim().length >= 5;
  if (meta.field === "sku") return Boolean(cleanRealSku(value));
  if (meta.field === "standard_price") {
    return Number.isFinite(Number(value)) && Number(value) > 0;
  }
  if (meta.field === "quantity") {
    return !isBlankValue(value) && Number.isInteger(Number(value)) && Number(value) >= 0;
  }
  if (meta.field === "number_of_items") {
    return Number.isInteger(Number(value)) && Number(value) >= 1;
  }
  if (meta.field === "brand") return !isPlaceholderBrand(value);
  if (meta.field === "external_product_id") return validateBarcodeDetails(value).valid;
  if (meta.field === "bullet_points") {
    return Array.isArray(value) && value.filter(Boolean).length >= 1;
  }
  if (meta.inputType === "boolean") {
    return ["true", "false"].includes(String(value || "").toLowerCase());
  }
  return Boolean(String(value || "").trim());
};

export const evaluateCandidateReadiness = ({
  candidatePayload = {},
  sku = "",
  productType = "PRODUCT",
  product = {},
}) => {
  const options = extractShopifyOptions(product?.rawShopifyData || {});
  const resolvedType = normalizeProductType(productType, product, product?.cleanedData || {});
  const typeConfig =
    PRODUCT_TYPE_REQUIREMENTS[resolvedType] || PRODUCT_TYPE_REQUIREMENTS.PRODUCT;

  const cleanSkuVal = cleanRealSku(sku);
  const bulletSuggestions = suggestBulletsFromDescription(
    candidatePayload.product_description || product?.cleanedData?.description || "",
    candidatePayload.item_name || product?.title || ""
  );

  const valueFor = (field) => {
    if (field === "sku") return cleanSkuVal;
    if (field === "brand") {
      return isPlaceholderBrand(candidatePayload.brand) ? "" : candidatePayload.brand;
    }
    if (field === "standard_price") {
      return Number(candidatePayload.standard_price) > 0 ? candidatePayload.standard_price : "";
    }
    if (field === "bullet_points") {
      return Array.isArray(candidatePayload.bullet_points)
        ? candidatePayload.bullet_points
        : [];
    }
    return candidatePayload[field] ?? "";
  };

  const questions = [];
  const errors = [];
  const warnings = [];
  let totalWeight = 0;
  let earnedWeight = 0;

  const checkField = (fieldName, { required, weight, errorMsg, categorySpecific = false }) => {
    const meta = FIELD_META_MAP.get(fieldName);
    if (!meta) return;

    const currentValue = valueFor(fieldName);
    const isValid = isFieldValueValid(meta, currentValue);

    totalWeight += weight;
    if (isValid) {
      earnedWeight += weight;
      return;
    }

    const msg = errorMsg || `${meta.label} is needed for ${formatProductTypeLabel(resolvedType)} listings.`;
    if (required) {
      errors.push({ field: meta.field, message: msg });
    } else {
      warnings.push({ field: meta.field, message: `Optional: ${meta.helpText || meta.label}` });
      earnedWeight += Math.round(weight * 0.35);
    }

    questions.push({
      field: meta.field,
      label: meta.label,
      question: meta.question,
      helpText: meta.helpText,
      placeholder: meta.placeholder || "",
      inputType: meta.inputType,
      required,
      severity: required ? "blocking" : "optional",
      categorySpecific,
      productTypeLabel: formatProductTypeLabel(resolvedType),
      currentValue,
      options: meta.options || null,
      chips: meta.chips || null,
      suggestions: meta.field === "bullet_points" ? bulletSuggestions : [],
      maxLength: meta.maxLength || null,
      min: meta.min ?? null,
      step: meta.step ?? null,
    });
  };

  // 1. Universal required fields
  for (const item of UNIVERSAL_REQUIRED_FIELDS) {
    checkField(item.field, {
      required: true,
      weight: item.weight,
      errorMsg: item.errorMsg,
      categorySpecific: false,
    });
  }

  // 2. Category-specific required fields (+ Shopify variant size/color)
  const requiredCategorySet = new Set(typeConfig.required);
  if (options.hasColorOption && isFieldAllowedForProductType("color", resolvedType)) {
    requiredCategorySet.add("color");
  }
  if (options.hasSizeOption && isFieldAllowedForProductType("size", resolvedType)) {
    requiredCategorySet.add("size");
  }

  for (const fieldName of requiredCategorySet) {
    checkField(fieldName, {
      required: true,
      weight: 6,
      categorySpecific: true,
    });
  }

  // 3. Category-specific optional fields
  for (const fieldName of typeConfig.optional) {
    if (requiredCategorySet.has(fieldName)) continue;
    checkField(fieldName, {
      required: false,
      weight: 3,
      categorySpecific: true,
    });
  }

  const blockingQuestions = questions.filter((q) => q.required);
  const optionalQuestions = questions.filter((q) => !q.required);
  const readinessScore =
    totalWeight > 0 ? Math.round((earnedWeight / totalWeight) * 100) : 0;

  return {
    productType: resolvedType,
    productTypeLabel: formatProductTypeLabel(resolvedType),
    isReady: blockingQuestions.length === 0,
    blockingCount: blockingQuestions.length,
    optionalCount: optionalQuestions.length,
    readinessScore:
      blockingQuestions.length === 0
        ? Math.max(readinessScore, 80)
        : Math.min(readinessScore, 95),
    errors,
    warnings,
    questions: [...blockingQuestions, ...optionalQuestions],
  };
};

export const buildHumanCleaningHighlights = (product = {}) => {
  const list = Array.isArray(product.cleaningSummary?.normalizedFields)
    ? product.cleaningSummary.normalizedFields
    : [];
  return list.slice(0, 5);
};

export const formatStudioProductView = ({
  product,
  listing = null,
  amazonStore = null,
}) => {
  const candidatePayload = listing?.candidatePayload || {};
  const sku = cleanRealSku(listing?.sku || product.sku || product.cleanedData?.sku || "");
  const rawProductType =
    listing?.productType ||
    product.aiMapping?.amazonListing?.productType ||
    inferProductType(product, product.cleanedData || {});
  const validation = evaluateCandidateReadiness({
    candidatePayload,
    sku,
    productType: rawProductType,
    product,
  });

  const aiMode =
    product.pipeline?.aiMode ||
    (product.aiMapping?.model === "rule-fallback"
      ? "rule_fallback"
      : product.aiMapping?.generatedAt
      ? "ai"
      : "none");

  return {
    _id: product._id,
    shopifyProductId: product.shopifyProductId,
    listingId: listing?._id || null,
    listingStatus: listing?.status || null,
    canApprove: Boolean(listing?.canApprove),
    reviewNote: listing?.reviewNote || "",
    imageUrl: candidatePayload.main_image_url || product.imageUrl || null,
    productType: rawProductType,
    productTypeLabel: validation.productTypeLabel,
    summary: {
      title:
        candidatePayload.item_name ||
        product.cleanedData?.title ||
        product.title ||
        "",
      sku,
      price:
        candidatePayload.standard_price ??
        product.cleanedData?.price ??
        product.price ??
        0,
      currency:
        candidatePayload.currency ||
        MARKETPLACE_CURRENCIES[amazonStore?.marketplaceId] ||
        "USD",
      brand: isPlaceholderBrand(candidatePayload.brand) ? "" : candidatePayload.brand,
      inventory: candidatePayload.quantity ?? product.inventory ?? 0,
      category: product.cleanedData?.category || product.category || "Uncategorized",
      productType: validation.productType,
      productTypeLabel: validation.productTypeLabel,
    },
    pipeline: {
      stage: product.pipeline?.stage || "idle",
      message: product.pipeline?.message || "",
      progress: product.pipeline?.progress ?? 0,
      aiMode,
      blockingCount: validation.blockingCount,
      optionalCount: validation.optionalCount,
      readinessScore: validation.readinessScore,
      error: product.pipeline?.error || null,
      updatedAt: product.pipeline?.updatedAt || product.updatedAt,
    },
    cleaningHighlights: buildHumanCleaningHighlights(product),
    preview: {
      title: candidatePayload.item_name || "",
      brand: isPlaceholderBrand(candidatePayload.brand) ? "" : candidatePayload.brand,
      sku,
      price: candidatePayload.standard_price ?? 0,
      currency: candidatePayload.currency || "USD",
      categoryLabel: validation.productTypeLabel,
      bullets: Array.isArray(candidatePayload.bullet_points)
        ? candidatePayload.bullet_points
        : [],
      description: candidatePayload.product_description || "",
      barcode: candidatePayload.external_product_id || "",
      countryOfOrigin: candidatePayload.country_of_origin || "",
      color: candidatePayload.color || "",
      size: candidatePayload.size || "",
      department: candidatePayload.department_name || "",
      material: candidatePayload.material_type || "",
      modelNumber: candidatePayload.model_number || "",
      warrantyDescription: candidatePayload.warranty_description || "",
      batteriesRequired: candidatePayload.batteries_required || "",
      connectivityTechnology: candidatePayload.connectivity_technology || "",
      powerSourceType: candidatePayload.power_source_type || "",
      numberOfItems: candidatePayload.number_of_items ?? "",
      capacity: candidatePayload.capacity || "",
      isDishwasherSafe: candidatePayload.is_dishwasher_safe || "",
      closureType: candidatePayload.closure_type || "",
      fitType: candidatePayload.fit_type || "",
      heelType: candidatePayload.heel_type || "",
      careInstructions: candidatePayload.care_instructions || "",
      itemForm: candidatePayload.item_form || "",
      skinType: candidatePayload.skin_type || "",
      unitCount: candidatePayload.unit_count || "",
      ingredients: candidatePayload.ingredients || "",
      sportType: candidatePayload.sport_type || "",
      condition: candidatePayload.condition_type || "new_new",
    },
    questions: validation.questions,
    errors: validation.errors,
    warnings: validation.warnings,
    isReady: validation.isReady,
    readinessScore: validation.readinessScore,
    amazonConnected: Boolean(amazonStore),
    amazonMarketplaceId: amazonStore?.marketplaceId || null,
  };
};

export const recalculateWorkspaceAudit = async (workspaceId) => {
  const products = await Product.find({ workspaceId }).select(
    "cleaningBadge cleaningSummary originalData sku"
  );
  const totalCount = products.length;

  if (totalCount === 0) {
    return DataCleaningAudit.findOneAndUpdate(
      { workspaceId },
      {
        totalProducts: 0,
        missingValuesCount: 0,
        missingValuesPercent: 0,
        formattingNormalizedCount: 0,
        formattingNormalizedPercent: 0,
        skusReconciledCount: 0,
        skusReconciledPercent: 0,
      },
      { upsert: true, returnDocument: "after", runValidators: true }
    );
  }

  let missingCount = 0;
  let normalizedCount = 0;
  let skusReconciledCount = 0;

  for (const p of products) {
    if (p.cleaningBadge === "Missing Value Detected") missingCount += 1;
    if (p.cleaningBadge === "Normalized") normalizedCount += 1;
    if (
      p.cleaningSummary?.reconciliationStatus === "Reconciled & Formatted" ||
      !cleanRealSku(p.sku)
    ) {
      skusReconciledCount += 1;
    }
  }

  return DataCleaningAudit.findOneAndUpdate(
    { workspaceId },
    {
      totalProducts: totalCount,
      missingValuesCount: missingCount,
      missingValuesPercent: Number(((missingCount / totalCount) * 100).toFixed(1)),
      formattingNormalizedCount: normalizedCount,
      formattingNormalizedPercent: Number(
        ((normalizedCount / totalCount) * 100).toFixed(1)
      ),
      skusReconciledCount,
      skusReconciledPercent: Number(
        ((skusReconciledCount / totalCount) * 100).toFixed(1)
      ),
    },
    { upsert: true, returnDocument: "after", runValidators: true }
  );
};