const PLACEHOLDER_BRANDS = new Set(["standard vendor/generic", "n/a", "unknown", "none"]);

const decodeEntities = (text = "") =>
  String(text)
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ");

export const cleanSingleProduct = (
  rawItem = {},
  duplicateSkus = new Set(),
  productIdHint = ""
) => {
  const missing = [];
  const normalized = [];
  let isNormalized = false;

  const firstVariant = rawItem.variants?.[0] || {};
  const rawSku = String(rawItem.sku ?? firstVariant.sku ?? "").trim();
  const rawBrand = String(rawItem.vendor ?? rawItem.brand ?? "").trim();
  const rawTitle = String(rawItem.title ?? "");
  const rawDescription = String(rawItem.body_html ?? rawItem.description ?? "");
  const rawBarcode = String(rawItem.barcode ?? firstVariant.barcode ?? "").trim();
  const rawCurrency = String(
    rawItem.currency ??
      rawItem.presentment_currency ??
      firstVariant.presentment_prices?.[0]?.price?.currency_code ??
      ""
  )
    .trim()
    .toUpperCase();

  const rawPrice = rawItem.price ?? firstVariant.price;
  const parsedPrice = Number.parseFloat(rawPrice);

  const rawInventory = rawItem.inventory ?? firstVariant.inventory_quantity;
  const hasInventory =
    rawInventory !== undefined &&
    rawInventory !== null &&
    String(rawInventory).trim() !== "";
  const parsedInventory = hasInventory ? Number.parseInt(rawInventory, 10) : null;

  const rawWeight = rawItem.weight ?? firstVariant.weight;
  const hasWeight =
    rawWeight !== undefined &&
    rawWeight !== null &&
    String(rawWeight).trim() !== "";
  const parsedWeight = hasWeight ? Number.parseFloat(rawWeight) : null;
  const rawWeightUnit = String(
    rawItem.weight_unit ?? firstVariant.weight_unit ?? ""
  ).trim();

  const original = {
    title: rawTitle,
    sku: rawSku === "N/A" ? "" : rawSku,
    description: rawDescription,
    price: Number.isFinite(parsedPrice) ? parsedPrice : 0,
    currency: rawCurrency,
    barcode: rawBarcode,
    brand: PLACEHOLDER_BRANDS.has(rawBrand.toLowerCase()) ? "" : rawBrand,
    category:
      String(rawItem.product_type ?? rawItem.category ?? "Uncategorized").trim() ||
      "Uncategorized",
    imageUrl: rawItem.imageUrl || rawItem.images?.[0]?.src || rawItem.image || "",
    inventoryCount: Number.isFinite(parsedInventory) ? parsedInventory : null,
    tags: rawItem.tags || "",
    weight: Number.isFinite(parsedWeight) ? parsedWeight : null,
    weight_unit: rawWeightUnit, // Never silently assume "kg"
  };

  let clTitle = decodeEntities(original.title).replace(/\s+/g, " ").trim();
  if (clTitle !== original.title) {
    normalized.push("Title spacing cleaned");
    isNormalized = true;
  }

  if (clTitle && clTitle === clTitle.toUpperCase() && /[A-Z]/.test(clTitle)) {
    clTitle = clTitle
      .toLowerCase()
      .split(" ")
      .map((word) => (word ? word.charAt(0).toUpperCase() + word.slice(1) : ""))
      .join(" ");
    normalized.push("Capitalization fixed");
    isNormalized = true;
  }

  const clDescription = decodeEntities(
    original.description
      .replace(/<\/?(?:br|p|li|ul|ol|div|h[1-6])\b[^>]*>/gi, " ")
      .replace(/<[^>]*>?/gm, "")
  )
    .replace(/\s+/g, " ")
    .trim();

  if (clDescription !== original.description.trim()) {
    normalized.push("HTML formatting removed");
    isNormalized = true;
  }

  let clPrice = original.price;
  if (!Number.isFinite(clPrice) || clPrice <= 0) {
    missing.push("Price Missing/Null");
    clPrice = 0;
  }

  let clSku = original.sku;
  let skuStatus = "Valid Standardized SKU";

  if (!clSku) {
    missing.push("SKU Missing");
    skuStatus = "Missing SKU";
  } else if (duplicateSkus.has(clSku)) {
    const suffix = String(productIdHint || "")
      .replace(/[^a-zA-Z0-9]/g, "")
      .slice(-4)
      .toUpperCase();
    clSku = suffix ? `${clSku}-${suffix}` : clSku;
    normalized.push("Duplicate SKU reconciled");
    isNormalized = true;
    skuStatus = "Reconciled & Formatted";
  }

  const clBrand = original.brand;
  if (!clBrand) missing.push("Brand Unspecified");
  if (!clTitle) missing.push("Title Missing");

  if (!hasInventory || !Number.isFinite(parsedInventory)) {
    missing.push("Inventory Missing");
  }
  const clInventory =
    Number.isFinite(parsedInventory) ? Math.max(0, parsedInventory) : null;

  if (original.weight !== null && original.weight > 0 && !original.weight_unit) {
    missing.push("Weight Unit Missing");
  }

  let badge = "Unchanged";
  if (missing.length > 0) badge = "Missing Value Detected";
  else if (isNormalized) badge = "Normalized";

  return {
    originalData: original,
    cleanedData: {
      title: clTitle,
      sku: clSku,
      description: clDescription,
      price: clPrice,
      currency: original.currency,
      barcode: original.barcode,
      brand: clBrand,
      category: original.category,
      imageUrl: original.imageUrl,
      inventoryCount: clInventory,
      tags: original.tags,
      weight: original.weight,
      weight_unit: original.weight_unit,
    },
    cleaningBadge: badge,
    cleaningSummary: {
      missingFields: missing,
      normalizedFields: normalized,
      reconciliationStatus: skuStatus,
    },
  };
};