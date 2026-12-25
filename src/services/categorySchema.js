export const PRODUCT_TYPE_LABELS = {
  CLOTHING: "Clothing",
  SHOES: "Shoes",
  ELECTRONICS: "Electronics",
  HOME_AND_KITCHEN: "Home & Kitchen",
  LUGGAGE_AND_BAGS: "Bags & Luggage",
  ACCESSORIES: "Accessories",
  BEAUTY: "Beauty & Skincare",
  SPORTING_GOODS: "Sports & Outdoors",
  PRODUCT: "General Product",
};



export const SUPPORTED_MODEL_CATEGORIES = new Set([
  "CLOTHING",
  "ELECTRONICS",
  "SHOES",
  "HOME_AND_KITCHEN",
]);

export const PRODUCT_TYPE_ALIASES = {
  // Dresses -> CLOTHING
  DRESS: "CLOTHING",
  DRESSES: "CLOTHING",
  SHIRT: "CLOTHING",
  TSHIRT: "CLOTHING",
  T_SHIRT: "CLOTHING",
  APPAREL: "CLOTHING",
  JACKET: "CLOTHING",
  PANTS: "CLOTHING",
  HOODIE: "CLOTHING",

  // Electronic devices -> ELECTRONICS
  ELECTRONIC_DEVICE: "ELECTRONICS",
  ELECTRONIC_DEVICES: "ELECTRONICS",
  ELECTRONIC: "ELECTRONICS",
  HEADPHONES: "ELECTRONICS",
  WEARABLE_COMPUTER: "ELECTRONICS",
  CONSUMER_ELECTRONICS: "ELECTRONICS",

  // Footwear -> SHOES
  FOOTWEAR: "SHOES",
  SHOE: "SHOES",
  SNEAKERS: "SHOES",
  BOOTS: "SHOES",

  // Home and kitchen -> HOME_AND_KITCHEN
  HOME_KITCHEN: "HOME_AND_KITCHEN",
  HOME_AND_KITCHEN: "HOME_AND_KITCHEN",
  KITCHEN: "HOME_AND_KITCHEN",
  LAMP: "HOME_AND_KITCHEN",

  // Existing legacy aliases (keep so ruleTransform guards don't break)
  BACKPACK: "LUGGAGE_AND_BAGS",
  HANDBAG: "LUGGAGE_AND_BAGS",
  LUGGAGE: "LUGGAGE_AND_BAGS",
  BAG: "LUGGAGE_AND_BAGS",
  WATCH_BAND: "ACCESSORIES",
  DEFAULT: "PRODUCT",
};

export function resolveCanonicalProductType(rawType = "") {
  const normalized = String(rawType || "")
    .trim()
    .toUpperCase()
    .replace(/&/g, " AND ")
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

  if (!normalized) return "PRODUCT";
  if (PRODUCT_TYPE_LABELS[normalized]) return normalized;
  if (PRODUCT_TYPE_ALIASES[normalized]) return PRODUCT_TYPE_ALIASES[normalized];
  return "PRODUCT";
}

export function getProductTypeLabel(rawType = "") {
  return PRODUCT_TYPE_LABELS[resolveCanonicalProductType(rawType)] || "General Product";
}

// Fields valid across every Amazon product listing
export const UNIVERSAL_ALLOWED_FIELDS = new Set([
  "item_name",
  "sku",
  "brand",
  "external_product_id",
  "external_product_id_type",
  "standard_price",
  "list_price",
  "currency",
  "quantity",
  "country_of_origin",
  "bullet_points",
  "product_description",
  "main_image_url",
  "other_image_urls",
  "additional_image_urls",
  "image_urls",
  "condition_type",
  "condition_note",
  "item_weight",
  "package_weight",
  "item_dimensions",
  "package_dimensions",
  "item_length",
  "item_width",
  "item_height",
  "search_terms",
  "generic_keywords",
  "item_type_keyword",
  "manufacturer",
  "part_number",
  "model_name",
  "product_tax_code",
  "fulfillment_channel_code",
  "merchant_suggested_asin",
  "unit_count_type",
]);

// Category-scoped fields (required + legitimate optional attributes)
export const CATEGORY_ALLOWED_FIELDS = {
  CLOTHING: [
    "color",
    "size",
    "department_name",
    "material_type",
    "fit_type",
    "care_instructions",
    "sleeve_type",
    "neckline_style",
    "pattern_type",
    "closure_type",
    "season",
    "style",
    "target_gender",
    "age_range_description",
    "number_of_items",
  ],
  SHOES: [
    "color",
    "size",
    "department_name",
    "material_type",
    "closure_type",
    "heel_type",
    "sole_material",
    "shoe_width",
    "toe_style",
    "water_resistance_level",
    "sport_type",
    "style",
    "target_gender",
    "age_range_description",
    "number_of_items",
  ],
  ELECTRONICS: [
    "color",
    "model_number",
    "warranty_description",
    "batteries_required",
    "is_batteries_required",
    "battery_type",
    "number_of_batteries",
    "power_source_type",
    "voltage",
    "connectivity_technology",
    "material_type",
    "compatible_devices",
    "number_of_items",
  ],
  HOME_AND_KITCHEN: [
    "color",
    "size",
    "material_type",
    "number_of_items",
    "is_dishwasher_safe",
    "is_microwave_safe",
    "care_instructions",
    "warranty_description",
    "capacity",
    "pattern_type",
    "shape",
    "finish_type",
    "power_source_type",
    "voltage",
    "model_number",
    "style",
  ],
  LUGGAGE_AND_BAGS: [
    "color",
    "size",
    "material_type",
    "department_name",
    "closure_type",
    "water_resistance_level",
    "care_instructions",
    "warranty_description",
    "number_of_items",
    "style",
    "target_gender",
  ],
  ACCESSORIES: [
    "color",
    "size",
    "material_type",
    "department_name",
    "closure_type",
    "warranty_description",
    "batteries_required",
    "is_batteries_required",
    "battery_type",
    "number_of_batteries",
    "number_of_items",
    "style",
    "target_gender",
  ],
  BEAUTY: [
    "item_form",
    "skin_type",
    "unit_count",
    "color",
    "scent",
    "material_type",
    "department_name",
    "number_of_items",
    "ingredient_list",
    "spf_rating",
    "target_gender",
  ],
  SPORTING_GOODS: [
    "color",
    "size",
    "material_type",
    "sport_type",
    "department_name",
    "warranty_description",
    "water_resistance_level",
    "batteries_required",
    "is_batteries_required",
    "battery_type",
    "number_of_batteries",
    "number_of_items",
    "target_gender",
  ],
  PRODUCT: [
    "color",
    "size",
    "material_type",
    "number_of_items",
    "department_name",
    "model_number",
    "warranty_description",
    "batteries_required",
    "is_batteries_required",
    "battery_type",
    "number_of_batteries",
    "power_source_type",
    "voltage",
    "style",
  ],
};

// Union of every category-scoped field (used to detect foreign attributes safely
// without breaking extra/custom universal metadata keys).
export const ALL_CATEGORY_SCOPED_FIELDS = new Set(
  Object.values(CATEGORY_ALLOWED_FIELDS).flat()
);

// Strictly safe to copy across multiple products via applyToProductIds
export const SAFE_BULK_FIELDS = new Set([
  "brand",
  "country_of_origin",
  "condition_type",
  "warranty_description",
]);

export function getAllowedFieldsForProductType(productType = "PRODUCT") {
  const canonical = resolveCanonicalProductType(productType);
  const categoryFields = CATEGORY_ALLOWED_FIELDS[canonical] || CATEGORY_ALLOWED_FIELDS.PRODUCT;
  return new Set([...UNIVERSAL_ALLOWED_FIELDS, ...categoryFields]);
}

export function isFieldAllowedForProductType(field, productType = "PRODUCT") {
  if (!field) return false;
  const canonical = resolveCanonicalProductType(productType);
  if (UNIVERSAL_ALLOWED_FIELDS.has(field)) return true;
  if (ALL_CATEGORY_SCOPED_FIELDS.has(field)) {
    const categoryFields = CATEGORY_ALLOWED_FIELDS[canonical] || CATEGORY_ALLOWED_FIELDS.PRODUCT;
    return categoryFields.includes(field);
  }
  return true; // Do not break unknown non-category metadata keys
}

function isEmptyAttrValue(val) {
  if (val === undefined || val === null) return true;
  if (typeof val === "string" && val.trim() === "") return true;
  if (Array.isArray(val) && val.filter((v) => String(v ?? "").trim() !== "").length === 0) {
    return true;
  }
  return false;
}

// Returns populated attributes that belong ONLY to other categories
export function findCrossCategoryFields(payload = {}, productType = "PRODUCT") {
  const canonical = resolveCanonicalProductType(productType);
  const allowedCategoryFields = new Set(
    CATEGORY_ALLOWED_FIELDS[canonical] || CATEGORY_ALLOWED_FIELDS.PRODUCT
  );
  const bad = [];
  for (const [key, val] of Object.entries(payload || {})) {
    if (isEmptyAttrValue(val)) continue;
    if (ALL_CATEGORY_SCOPED_FIELDS.has(key) && !allowedCategoryFields.has(key)) {
      bad.push(key);
    }
  }
  return bad;
}

// Removes empty template keys AND keys belonging to other categories
export function prunePayloadForProductType(
  payload = {},
  productType = "PRODUCT",
  { stripEmpty = true } = {}
) {
  const canonical = resolveCanonicalProductType(productType);
  const allowedCategoryFields = new Set(
    CATEGORY_ALLOWED_FIELDS[canonical] || CATEGORY_ALLOWED_FIELDS.PRODUCT
  );
  const out = {};

  for (const [key, val] of Object.entries(payload || {})) {
    if (key === "bullet_point" || key === "department") continue;
    if (ALL_CATEGORY_SCOPED_FIELDS.has(key) && !allowedCategoryFields.has(key)) {
      continue;
    }
    if (stripEmpty && isEmptyAttrValue(val)) {
      continue;
    }
    out[key] = val;
  }
  return out;
}