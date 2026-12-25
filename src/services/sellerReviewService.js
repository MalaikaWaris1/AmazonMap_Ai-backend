import {
  FIELD_METADATA,
  MARKETPLACE_CONFIG,
  getFieldMeta,
  getProductTypeLabel,
  isEmptyValue,
  resolveCanonicalProductType,
  stripHtml,
} from "./validationService.js";

const KEY_SUMMARY_FIELDS = new Set([
  "item_name",
  "sku",
  "brand",
  "standard_price",
  "quantity",
  "condition_type",
  "external_product_id",
  "country_of_origin",
  "size",
  "color",
]);

const HIDDEN_INTERNAL_FIELDS = new Set([
  "currency",
  "is_batteries_required",
  "bullet_point",
  "department",
  "system_amazon_api",
  "productType",
]);

// Core fields relevant to every product category
const CORE_ALWAYS_FIELDS = new Set([
  "sku",
  "item_name",
  "brand",
  "standard_price",
  "quantity",
  "external_product_id",
  "country_of_origin",
  "condition_type",
  "product_description",
  "bullet_points",
]);

// Category matchers (applied against canonicalType + productTypeLabel)
const POWERED_OR_ELECTRONICS_TYPE_RE =
  /(ELECTRON|LAPTOP|COMPUTER|NOTEBOOK|TABLET|PHONE|MOBILE|CELL|WATCH|HEADPHONE|EARBUD|SPEAKER|CAMERA|TV|TELEVISION|AUDIO|VIDEO|GAMING|CONSOLE|ROUTER|PRINTER|MONITOR|KEYBOARD|MOUSE|APPLIANCE|LAMP|LIGHT|FLASHLIGHT|CHARGER|CABLE|ADAPTER|POWER_TOOL|DRILL|ELECTRIC|VACUUM|HEATER|FAN|BLENDER|TOASTER|COFFEE|KETTLE|IRON|DRYER|TRIMMER|SHAVER|MASSAGER|TOY|REMOTE|DRONE|GPS|MICROPHONE|PROJECTOR|SCANNER|WEBCAM)/;

const COMPUTING_OR_CONNECTIVITY_TYPE_RE =
  /(ELECTRON|LAPTOP|COMPUTER|NOTEBOOK|TABLET|PHONE|MOBILE|CELL|WATCH|HEADPHONE|EARBUD|SPEAKER|CAMERA|TV|TELEVISION|AUDIO|VIDEO|GAMING|CONSOLE|ROUTER|PRINTER|MONITOR|KEYBOARD|MOUSE|WEBCAM|MICROPHONE|PROJECTOR|SCANNER|NETWORK|WIRELESS|BLUETOOTH)/;

const APPAREL_OR_AUDIENCE_TYPE_RE =
  /(APPAREL|CLOTH|SHIRT|TSHIRT|DRESS|PANT|JEAN|JACKET|COAT|SWEATER|HOODIE|SHOE|FOOTWEAR|BOOT|SANDAL|SNEAKER|SOCK|HAT|CAP|BAG|BACKPACK|LUGGAGE|JEWEL|WATCH|ACCESSOR|BELT|SUNGLASS|TOY|BABY|SPORT)/;

const SIZE_TYPE_RE =
  /(APPAREL|CLOTH|SHIRT|TSHIRT|DRESS|PANT|JEAN|JACKET|COAT|SWEATER|HOODIE|SHOE|FOOTWEAR|BOOT|SANDAL|SNEAKER|SOCK|HAT|CAP|BELT|GLOVE|BEDDING|CURTAIN|RUG)/;

const BEAUTY_TYPE_RE =
  /(BEAUTY|COSMETIC|SKIN|HAIR|MAKEUP|FRAGRANCE|PERFUME|PERSONAL_CARE|HEALTH|SUPPLEMENT|VITAMIN|LOTION|CREAM|CLEANSER|SERUM|SHAMPOO|SOAP)/;

const UNIT_COUNT_TYPE_RE =
  /(BEAUTY|COSMETIC|SKIN|HAIR|GROCERY|FOOD|BEVERAGE|HEALTH|SUPPLEMENT|VITAMIN|HOUSEHOLD|CLEANING|PET)/;

const SPORTS_TYPE_RE =
  /(SPORT|OUTDOOR|FITNESS|GYM|EXERCISE|CAMPING|HIKING|CYCLING|BIKE|RUNNING|YOGA|SWIM|GOLF|TENNIS|FOOTBALL|SOCCER|CRICKET|BASKETBALL)/;

// Title fallback so genuine powered appliances filed under HOME_AND_KITCHEN still work
const POWERED_TITLE_RE =
  /\b(LAPTOP|NOTEBOOK|TABLET|DESKTOP|COMPUTER|PHONE|SMART\s*(WATCH|PHONE|TV|SPEAKER|PLUG|BULB|LOCK|SCALE|HOME|BAND|RING|THERMOSTAT|LAPTOP|TABLET|DEVICE)|HEADPHONE|EARBUD|SPEAKER|BLUETOOTH|WIRELESS|WIFI|CAMERA|ROUTER|PRINTER|MONITOR|KEYBOARD|MOUSE|CHARGER|ADAPTER|USB|LED|LAMP|FLASHLIGHT|ELECTRIC|CORDLESS|RECHARGEABLE|BATTERY|BLENDER|TOASTER|MICROWAVE|KETTLE|COFFEE\s*MAKER|VACUUM|HEATER|FAN|IRON|HAIR\s*DRYER|TRIMMER|SHAVER|DRILL|MASSAGER|PROJECTOR|CONSOLE)\b/i;

// Hide these on non-powered categories even if an old transform wrote default values like false/""
const STRICT_TECH_FIELDS = new Set([
  "batteries_required",
  "battery_type",
  "number_of_batteries",
  "battery_composition",
  "power_source_type",
  "power_source",
  "connectivity_technology",
  "wireless_communication_technology",
  "voltage",
  "wattage",
  "operating_system",
  "screen_size",
  "ram_memory",
  "memory_storage_capacity",
]);

const CATEGORY_FIELD_RULES = {
  batteries_required: POWERED_OR_ELECTRONICS_TYPE_RE,
  battery_type: POWERED_OR_ELECTRONICS_TYPE_RE,
  number_of_batteries: POWERED_OR_ELECTRONICS_TYPE_RE,
  battery_composition: POWERED_OR_ELECTRONICS_TYPE_RE,
  power_source_type: POWERED_OR_ELECTRONICS_TYPE_RE,
  power_source: POWERED_OR_ELECTRONICS_TYPE_RE,
  voltage: POWERED_OR_ELECTRONICS_TYPE_RE,
  wattage: POWERED_OR_ELECTRONICS_TYPE_RE,
  connectivity_technology: COMPUTING_OR_CONNECTIVITY_TYPE_RE,
  wireless_communication_technology: COMPUTING_OR_CONNECTIVITY_TYPE_RE,
  operating_system: COMPUTING_OR_CONNECTIVITY_TYPE_RE,
  screen_size: COMPUTING_OR_CONNECTIVITY_TYPE_RE,
  ram_memory: COMPUTING_OR_CONNECTIVITY_TYPE_RE,
  memory_storage_capacity: COMPUTING_OR_CONNECTIVITY_TYPE_RE,
  department_name: APPAREL_OR_AUDIENCE_TYPE_RE,
  target_audience: APPAREL_OR_AUDIENCE_TYPE_RE,
  size: SIZE_TYPE_RE,
  item_form: BEAUTY_TYPE_RE,
  skin_type: BEAUTY_TYPE_RE,
  unit_count: UNIT_COUNT_TYPE_RE,
  sport_type: SPORTS_TYPE_RE,
};

const SHOPIFY_FIELD_KEYS = {
  sku: ["sku"],
  item_name: ["title", "item_name"],
  brand: ["brand", "vendor"],
  product_description: ["description", "bodyHtml"],
  standard_price: ["price"],
  quantity: ["inventory", "inventoryCount", "quantity"],
  main_image_url: ["imageUrl", "image"],
  size: ["size"],
  color: ["color"],
  external_product_id: ["barcode", "external_product_id"],
};

const AI_REASONS = {
  sku: "Your unique Seller SKU used to track stock and orders on Amazon.",
  item_name: "Formatted from your Shopify title for Amazon search clarity.",
  brand: "Taken from your Shopify vendor field (use 'Generic' if unbranded).",
  product_description:
    "HTML tags were removed so your description reads cleanly on Amazon.",
  standard_price: "Synced from your Shopify price for this marketplace.",
  quantity: "Synced from your available Shopify stock count.",
  main_image_url: "Primary product photo pulled from your Shopify store.",
  condition_type: "Set to New by default for standard retail listings.",
  condition_note:
    "Required by Amazon whenever the item isn't listed as brand new.",
  external_product_id:
    "Enter a valid UPC/EAN/GTIN barcode, or choose GTIN Exemption.",
  country_of_origin: "2-letter country code where this item was manufactured.",
  bullet_points: "Short highlights that help shoppers scan key features quickly.",
  batteries_required: "Used by Amazon for shipping and safety compliance.",
  battery_type: "Required because batteries are marked as needed.",
  number_of_batteries: "Required because batteries are marked as needed.",
  power_source_type: "How this item is powered.",
  voltage: "Required for corded electric devices.",
  color: "Helps shoppers filter product variations on Amazon.",
  size: "Helps shoppers pick the right fit.",
  department_name: "Target audience category on Amazon.",
  material_type: "Main material used in this product.",
  model_number: "Manufacturer model or part number.",
  warranty_description: "Shown to buyers for coverage confidence.",
  number_of_items: "Total units included in one order or pack.",
  item_form: "Physical form of the beauty product.",
  skin_type: "Skin types suited for this product.",
  unit_count: "Net weight or volume shown to shoppers.",
  sport_type: "Primary sport or activity for this item.",
};

function mapInputTypeToControl(inputType = "text") {
  if (inputType === "select") return "dropdown";
  if (inputType === "bullets") return "list_text";
  return inputType;
}

function getMarketplaceInfo(marketplaceId = "ATVPDKIKX0DER") {
  return (
    MARKETPLACE_CONFIG[marketplaceId] || MARKETPLACE_CONFIG.ATVPDKIKX0DER
  );
}

function isFieldBlank(val) {
  if (val === undefined || val === null) return true;
  if (typeof val === "boolean") return false;
  if (typeof val === "number") return !Number.isFinite(val);
  if (typeof val === "string") return val.trim() === "";
  if (Array.isArray(val)) return val.every(isFieldBlank);
  return isEmptyValue(val);
}

function isTrueLike(val) {
  const norm = String(val ?? "").trim().toLowerCase();
  return val === true || norm === "true" || norm === "yes";
}

function isNewCondition(val) {
  const norm = String(val ?? "").trim().toLowerCase();
  return !norm || norm === "new" || norm === "new_new";
}

function shouldIncludeReviewField({
  fieldKey,
  currentValue,
  payload,
  categoryText,
  titleText,
  hasIssues,
  hasSellerCorrection,
}) {
  // Never hide real validation errors, warnings, or explicit seller edits
  if (hasIssues || hasSellerCorrection) return true;

  if (CORE_ALWAYS_FIELDS.has(fieldKey)) return true;

  const blank = isFieldBlank(currentValue);

  if (fieldKey === "condition_note") {
    return !blank || !isNewCondition(payload.condition_type);
  }

  const rule = CATEGORY_FIELD_RULES[fieldKey];
  if (rule) {
    const isStrictTech = STRICT_TECH_FIELDS.has(fieldKey);
    const matchesCategory =
      rule.test(categoryText) || (isStrictTech && POWERED_TITLE_RE.test(titleText));

    if (!matchesCategory) {
      // Hide irrelevant tech/power fields even if old transforms saved false/""
      if (isStrictTech) return false;
      // For fields like size / department_name, hide when blank
      return !blank;
    }

    // Dependent battery details only appear when batteries_required is true (or already filled)
    if (
      (fieldKey === "battery_type" || fieldKey === "number_of_batteries") &&
      blank &&
      !isTrueLike(payload.batteries_required)
    ) {
      return false;
    }

    return true;
  }

  // Hide any remaining optional/unknown payload keys when empty
  return !blank;
}

// Extract original Shopify baseline value for provenance comparison (FR-REV-005)
export const getOriginalShopifyValue = (product, fieldKey) => {
  if (!product) return null;
  const keys = SHOPIFY_FIELD_KEYS[fieldKey] || [fieldKey];

  for (const key of keys) {
    const val =
      product.cleanedData?.[key] ??
      product.originalData?.[key] ??
      product[key];
    if (val !== undefined && val !== null && String(val).trim() !== "") {
      if (fieldKey === "product_description" && typeof val === "string") {
        return stripHtml(val).slice(0, 500) || null;
      }
      return val;
    }
  }
  return null;
};

// Build complete plain-language review screen object (FR-REV-001 through FR-REV-005)
export const buildReviewScreenPayload = ({
  listing,
  product,
  validationReport,
  reviewDoc,
}) => {
  const payload = listing.candidatePayload || {};
  const marketplaceId = listing.marketplaceId || "ATVPDKIKX0DER";
  const marketInfo = getMarketplaceInfo(marketplaceId);
  const canonicalType = resolveCanonicalProductType(listing.productType);
  const productTypeLabel = getProductTypeLabel(canonicalType);
  const categoryText = `${canonicalType} ${productTypeLabel}`.toUpperCase();

  const productTitle =
    payload.item_name ||
    product?.cleanedData?.title ||
    product?.originalData?.title ||
    product?.title ||
    listing.sku ||
    "Untitled Product";

  const confidenceMap =
    listing.aiConfidenceScores instanceof Map
      ? Object.fromEntries(listing.aiConfidenceScores)
      : listing.aiConfidenceScores || {};

  const allIssues = [
    ...(validationReport?.localIssues || []),
    ...(validationReport?.amazonIssues || []),
  ];

  const correctionsMap = new Map();
  if (Array.isArray(reviewDoc?.corrections)) {
    for (const corr of reviewDoc.corrections) {
      correctionsMap.set(corr.field, corr);
    }
  }

  // Always include SKU + core fields + relevant payload keys + flagged issue fields
  const fieldKeys = Array.from(
    new Set([
      "sku",
      "item_name",
      "brand",
      "standard_price",
      "quantity",
      "external_product_id",
      "country_of_origin",
      "condition_type",
      ...Object.keys(payload),
      ...allIssues.map((i) => i.field),
    ])
  ).filter((key) => {
    if (HIDDEN_INTERNAL_FIELDS.has(key)) return false;
    const currentValue = key === "sku" ? listing.sku ?? "" : payload[key];
    const hasIssues = allIssues.some((i) => i.field === key);
    const hasSellerCorrection = correctionsMap.has(key);

    return shouldIncludeReviewField({
      fieldKey: key,
      currentValue,
      payload,
      categoryText,
      titleText: productTitle,
      hasIssues,
      hasSellerCorrection,
    });
  });

  const focusedQuestions = [];

  const formFields = fieldKeys.map((fieldKey) => {
    const meta = getFieldMeta(fieldKey);
    const currentValue =
      fieldKey === "sku" ? listing.sku ?? "" : payload[fieldKey];
    const fieldIssues = allIssues.filter((i) => i.field === fieldKey);
    const hasBlockingError = fieldIssues.some((i) => i.severity === "error");
    const hasWarning = fieldIssues.some((i) => i.severity === "warning");
    const confidence = confidenceMap[fieldKey];
    const sellerCorrection = correctionsMap.get(fieldKey);

    let statusBadge = {
      code: "AUTO_MAPPED",
      text: "Ready",
      icon: "check-circle",
    };

    const isEmpty = isEmptyValue(currentValue);

    if (hasBlockingError) {
      statusBadge = {
        code: "NEEDS_INPUT",
        text: "Needs fix",
        icon: "alert-circle",
      };
      focusedQuestions.push({
        field: fieldKey,
        label: meta.label,
        question: meta.hint,
        controlType: mapInputTypeToControl(meta.inputType),
        options: meta.options || null,
        reason:
          fieldIssues[0]?.reason || "Please update this field before approving.",
        suggestedFix: fieldIssues[0]?.suggestedFix || null,
      });
    } else if (
      hasWarning ||
      (typeof confidence === "number" && confidence < 0.8) ||
      (fieldKey === "product_description" && isEmpty)
    ) {
      statusBadge = {
        code: "NEEDS_REVIEW",
        text: "Review tip",
        icon: "alert-triangle",
      };
    } else if (sellerCorrection) {
      statusBadge = {
        code: "SELLER_EDITED",
        text: "Edited",
        icon: "check-circle",
      };
    }

    const baseReason = AI_REASONS[fieldKey] || meta.hint || "";
    const reasons = [];
    if (fieldIssues.length > 0) {
      fieldIssues.forEach((issue) => {
        if (issue.reason) reasons.push(issue.reason);
      });
    } else if (baseReason) {
      reasons.push(baseReason);
    }

    const shopifyBaseline = sellerCorrection
      ? sellerCorrection.shopifyValue
      : getOriginalShopifyValue(product, fieldKey);

    const aiBaseline = sellerCorrection
      ? sellerCorrection.aiSuggestedValue
      : currentValue ?? null;

    const label =
      fieldKey === "standard_price"
        ? `Selling price (${marketInfo.currency})`
        : meta.label;

    return {
      field: fieldKey,
      label,
      hint: meta.hint || "",
      placeholder: meta.placeholder || "",
      controlType: mapInputTypeToControl(meta.inputType),
      inputType: meta.inputType || "text",
      options: meta.options || null,
      chips: meta.chips || null,
      min: meta.min,
      step: meta.step,
      maxLength: meta.maxLength,
      currency: fieldKey === "standard_price" ? marketInfo.currency : null,
      isKeySummaryField: KEY_SUMMARY_FIELDS.has(fieldKey),
      currentValue: currentValue ?? "",
      provenance: {
        shopifyValue: shopifyBaseline,
        aiSuggestedValue: aiBaseline,
        sellerCorrectedValue: sellerCorrection
          ? sellerCorrection.sellerCorrectedValue
          : null,
        isEditedBySeller: Boolean(sellerCorrection),
        editedAt: sellerCorrection?.editedAt || null,
      },
      statusBadge,
      reasons,
      issues: fieldIssues,
    };
  });

  // Sort: Needs fix -> Review tip -> Key fields -> Other fields
  const priorityWeight = (f) => {
    if (f.statusBadge.code === "NEEDS_INPUT") return 0;
    if (f.statusBadge.code === "NEEDS_REVIEW") return 1;
    if (f.isKeySummaryField) return 2;
    return 3;
  };
  formFields.sort((a, b) => priorityWeight(a) - priorityWeight(b));

  const productImage =
    payload.main_image_url ||
    product?.cleanedData?.imageUrl ||
    product?.originalData?.imageUrl ||
    product?.imageUrl ||
    "";

  const priceRaw =
    typeof payload.standard_price === "object"
      ? payload.standard_price?.value
      : payload.standard_price ?? product?.cleanedData?.price ?? product?.price ?? null;

  return {
    listingId: listing._id,
    sku: listing.sku || "",
    productType: canonicalType,
    productTypeLabel,
    marketplaceId,
    marketplaceName: marketInfo.name,
    currency: payload.currency || marketInfo.currency,
    status: listing.status,
    canApprove:
      listing.canApprove === true &&
      listing.status === "READY_FOR_REVIEW" &&
      (validationReport?.blockingErrorCount ?? 0) === 0,
    productVersion: reviewDoc?.productVersion || "v1.0",
    updatedAt: listing.updatedAt || new Date().toISOString(),
    header: {
      imageUrl: productImage,
      title: productTitle,
      price: priceRaw,
      currency: payload.currency || marketInfo.currency,
      inventory: payload.quantity ?? product?.inventory ?? 0,
    },
    focusedQuestions,
    fields: formFields,
    validationSummary: {
      isValid: validationReport?.isValid ?? false,
      blockingErrorCount: validationReport?.blockingErrorCount ?? 0,
      warningCount: validationReport?.warningCount ?? 0,
      localIssues: validationReport?.localIssues || [],
      amazonIssues: validationReport?.amazonIssues || [],
      validatedAt: validationReport?.validatedAt || null,
    },
    reviewAudit: {
      decision: reviewDoc?.decision || "PENDING",
      approvalStatus: reviewDoc?.approvalStatus || "IN_REVIEW",
      reviewedBy: reviewDoc?.reviewedBy || null,
      reviewedAt: reviewDoc?.reviewedAt || null,
      rejectionReason: reviewDoc?.rejectionReason || null,
      totalSellerEdits: reviewDoc?.corrections?.length || 0,
    },
  };
};

// FR-REV-008: Final summary of key values before seller confirms approval
export const buildApprovalSummary = ({ listing, product, reviewDoc }) => {
  const payload = listing.candidatePayload || {};
  const marketplaceId = listing.marketplaceId || "ATVPDKIKX0DER";
  const marketInfo = getMarketplaceInfo(marketplaceId);
  const canonicalType = resolveCanonicalProductType(listing.productType);
  const productTypeLabel = getProductTypeLabel(canonicalType);

  const editedFieldsSet = new Set(
    (reviewDoc?.corrections || []).map((c) => c.field)
  );

  const summaryItems = [];

  for (const fieldKey of KEY_SUMMARY_FIELDS) {
    const rawVal = fieldKey === "sku" ? listing.sku : payload[fieldKey];
    if (rawVal === undefined || rawVal === null || rawVal === "") continue;

    const meta = FIELD_METADATA[fieldKey] || getFieldMeta(fieldKey);
    let displayValue = rawVal;

    if (Array.isArray(meta.options)) {
      const matched = meta.options.find(
        (o) => String(o.value) === String(rawVal)
      );
      if (matched) displayValue = matched.label;
    }

    if (
      fieldKey === "external_product_id" &&
      String(rawVal).toUpperCase() === "EXEMPT"
    ) {
      displayValue = "GTIN Exemption (no barcode)";
    }

    if (fieldKey === "standard_price") {
      const currency = payload.currency || marketInfo.currency;
      const num = Number(rawVal);
      displayValue = Number.isFinite(num)
        ? `${currency} ${num.toFixed(2)}`
        : String(rawVal);
    }

    summaryItems.push({
      field: fieldKey,
      label: meta.label,
      value: displayValue,
      isEditedBySeller: editedFieldsSet.has(fieldKey),
    });
  }

  return {
    listingId: listing._id,
    title:
      payload.item_name ||
      product?.cleanedData?.title ||
      product?.title ||
      listing.sku ||
      "Untitled Product",
    sku: listing.sku || "",
    marketplaceId,
    marketplaceName: marketInfo.name,
    productType: canonicalType,
    productTypeLabel,
    productVersion: reviewDoc?.productVersion || "v1.0",
    imageUrl:
      payload.main_image_url ||
      product?.cleanedData?.imageUrl ||
      product?.imageUrl ||
      "",
    keyValues: summaryItems,
    totalSellerEditsApplied: reviewDoc?.corrections?.length || 0,
    readyForApproval:
      listing.canApprove === true && listing.status === "READY_FOR_REVIEW",
  };
};