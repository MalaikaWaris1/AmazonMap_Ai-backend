import { AmazonListing } from "../models/AmazonListing.js";
import { Product } from "../models/Product.js";
import { ValidationResult } from "../models/ValidationResult.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import {
  ensureWorkspaceAccess,
  isValidObjectId,
} from "../utils/workspaceAccess.js";
import { prunePayloadForProductType } from "../services/categorySchema.js";
import { RuleEngine, DEFAULT_RULES_DIR } from "../services/ruleEngine/engine.js";
import {
  MARKETPLACE_CONFIG,
  enrichIssuesWithMeta,
  getProductTypeLabel,
  isEmptyValue,
  normalizePayloadAliases,
  resolveCanonicalProductType,
  sanitizeValidationEdits,
  stripHtml,
  validateCandidatePayload,
} from "../services/validationService.js";

const ACTIVE_STATUSES = ["TRANSFORMED", "VALIDATION_FAILED", "READY_FOR_REVIEW"];
const VALID_STATUS_FILTERS = new Set([
  ...ACTIVE_STATUSES,
  "PUBLISHED",
  "APPROVED",
  "FAILED",
]);

const getRulesDir = () => process.env.RULES_DIR || DEFAULT_RULES_DIR;

/**
 * Hydrates missing candidatePayload values from real Shopify Product data
 * (never invents values and respects merchant edits recorded in manualFields).
 */
function hydratePayloadFromProduct(listing, product) {
  const canonicalType = resolveCanonicalProductType(listing?.productType);
  const existing = prunePayloadForProductType(
    normalizePayloadAliases(
      listing?.candidatePayload || {},
      listing?.marketplaceId || "ATVPDKIKX0DER"
    ),
    canonicalType,
    { stripEmpty: true }
  );
  if (!product) return existing;

  const manualSet = new Set(product.prepareMeta?.manualFields || []);
  const out = { ...existing };
  const cleaned = product.cleanedData || {};
  const original = product.originalData || {};

  if (!manualSet.has("item_name") && isEmptyValue(out.item_name)) {
    const title = cleaned.title || product.title || original.title || "";
    if (title) out.item_name = String(title).trim();
  }

  if (
    !manualSet.has("standard_price") &&
    (out.standard_price === undefined || out.standard_price === null || String(out.standard_price).trim() === "")
  ) {
    const price = cleaned.price ?? product.price ?? original.price;
    if (price !== undefined && price !== null && String(price).trim() !== "") {
      const numPrice = Number(price);
      if (Number.isFinite(numPrice)) out.standard_price = numPrice;
    }
  }

  if (
    !manualSet.has("quantity") &&
    (out.quantity === undefined || out.quantity === null || String(out.quantity).trim() === "")
  ) {
    const inv =
      product.inventory ?? cleaned.inventoryCount ?? cleaned.inventory ?? original.inventory;
    if (inv !== undefined && inv !== null && String(inv).trim() !== "") {
      const numInv = Number(inv);
      if (Number.isFinite(numInv)) out.quantity = Math.max(0, Math.round(numInv));
    }
  }

  if (!manualSet.has("main_image_url") && isEmptyValue(out.main_image_url)) {
    const img = cleaned.imageUrl || product.imageUrl || original.imageUrl || "";
    if (img) out.main_image_url = String(img).trim();
  }

  if (!manualSet.has("product_description") && isEmptyValue(out.product_description)) {
    const desc = stripHtml(cleaned.description || product.description || original.description || "");
    if (desc) out.product_description = desc.slice(0, 2000);
  }

  if (!manualSet.has("condition_type") && isEmptyValue(out.condition_type)) {
    out.condition_type = "new_new";
  }

  return prunePayloadForProductType(
    normalizePayloadAliases(out, listing?.marketplaceId || "ATVPDKIKX0DER"),
    canonicalType,
    { stripEmpty: true }
  );
}

function applyRuleEngineSafely(rawPayload, marketplaceId, productType = "PRODUCT") {
  const marketConfig =
    MARKETPLACE_CONFIG[marketplaceId] || MARKETPLACE_CONFIG.ATVPDKIKX0DER;
  const currency = rawPayload.currency || marketConfig.currency;

  try {
    const engine = RuleEngine.fromRegistry(getRulesDir(), null);
    const hasPrice =
      rawPayload.standard_price !== undefined &&
      rawPayload.standard_price !== null &&
      String(rawPayload.standard_price).trim() !== "";
    const engineInput = {
      ...rawPayload,
      standard_price: hasPrice
        ? { value: Number(rawPayload.standard_price), currency }
        : undefined,
      bullet_point: rawPayload.bullet_points || [],
      department: rawPayload.department_name || "",
    };
    const result = engine.transform(engineInput);
    const formatted = result.data || {};
    const merged = { ...rawPayload, ...formatted };

    if (formatted.standard_price && typeof formatted.standard_price === "object") {
      merged.standard_price = Number(formatted.standard_price.value);
      merged.currency = formatted.standard_price.currency || currency;
    }
    if (Array.isArray(formatted.bullet_point)) {
      merged.bullet_points = formatted.bullet_point;
    }
    if (formatted.department !== undefined && formatted.department !== "") {
      merged.department_name = formatted.department;
    }
    delete merged.bullet_point;
    delete merged.department;

    return prunePayloadForProductType(
      normalizePayloadAliases(merged, marketplaceId),
      productType,
      { stripEmpty: true }
    );
  } catch (err) {
    console.warn(`[applyRuleEngineSafely] Failed: ${err.message}`);
    return prunePayloadForProductType(
      normalizePayloadAliases(rawPayload, marketplaceId),
      productType,
      { stripEmpty: true }
    );
  }
}

async function computeMetrics(workspaceId) {
  const [pendingValidation, validationFailed, readyForReview] =
    await Promise.all([
      AmazonListing.countDocuments({ workspaceId, status: "TRANSFORMED" }),
      AmazonListing.countDocuments({ workspaceId, status: "VALIDATION_FAILED" }),
      AmazonListing.countDocuments({ workspaceId, status: "READY_FOR_REVIEW" }),
    ]);

  return {
    pendingValidation,
    validationFailed,
    readyForReview,
    totalActive: pendingValidation + validationFailed + readyForReview,
  };
}

function formatEnrichedListing(listingDoc, productDoc = null) {
  const listing = listingDoc?.toObject ? listingDoc.toObject() : { ...listingDoc };
  const product = productDoc?.toObject
    ? productDoc.toObject()
    : productDoc ||
      (listing.productId &&
      typeof listing.productId === "object" &&
      listing.productId._id
        ? listing.productId
        : null);

  const payload = listing.candidatePayload || {};
  const marketConfig =
    MARKETPLACE_CONFIG[listing.marketplaceId] || MARKETPLACE_CONFIG.ATVPDKIKX0DER;
  const canonicalType = resolveCanonicalProductType(listing.productType);
  const productTypeLabel = getProductTypeLabel(canonicalType);

  const title =
    payload.item_name ||
    product?.cleanedData?.title ||
    product?.title ||
    listing.sku ||
    "Untitled product";
  const imageUrl =
    payload.main_image_url ||
    product?.cleanedData?.imageUrl ||
    product?.imageUrl ||
    "";
  const price =
    typeof payload.standard_price === "object"
      ? payload.standard_price?.value
      : payload.standard_price ??
        product?.cleanedData?.price ??
        product?.price ??
        null;
  const currency = payload.currency || marketConfig.currency;

  const latestReport =
    listing.latestValidationId && typeof listing.latestValidationId === "object"
      ? listing.latestValidationId
      : null;

  const rawLocal = latestReport?.localIssues || [];
  const rawAmazon = latestReport?.amazonIssues || [];
  const allEnriched = enrichIssuesWithMeta(
    [...rawLocal, ...rawAmazon],
    payload,
    listing.sku || ""
  );
  const blocking = allEnriched.filter((i) => i.severity === "error");
  const optional = allEnriched.filter((i) => i.severity === "warning");

  return {
    ...listing,
    listingId: listing._id,
    productId: product?._id || listing.productId,
    title,
    imageUrl,
    price,
    currency,
    inventory: payload.quantity ?? product?.inventory ?? 0,
    productType: canonicalType,
    productTypeLabel,
    readyForReview: listing.status === "READY_FOR_REVIEW",
    blockingErrorCount: latestReport?.blockingErrorCount ?? blocking.length,
    warningCount: latestReport?.warningCount ?? optional.length,
    issues: {
      blocking,
      optional,
    },
    summary: {
      title,
      sku: listing.sku || "",
      price,
      currency,
      brand: payload.brand || "",
      inventory: payload.quantity ?? product?.inventory ?? 0,
      productType: canonicalType,
      productTypeLabel,
      marketplaceName: marketConfig.name,
    },
  };
}

export async function runAndPersistValidation({
  listing,
  product = null,
  triggeredBy = "INITIAL_PIPELINE",
  checkAmazonApi = false,
}) {
  const hydrated = hydratePayloadFromProduct(listing, product);
  const canonicalType = resolveCanonicalProductType(listing.productType);

  listing.candidatePayload = hydrated;
  listing.productType = canonicalType;
  listing.markModified("candidatePayload");

  const evalReport = await validateCandidatePayload({
    candidatePayload: hydrated,
    sku: listing.sku || "",
    productType: canonicalType,
    marketplaceId: listing.marketplaceId || "ATVPDKIKX0DER",
    aiConfidenceScores: listing.aiConfidenceScores,
    checkAmazonApi,
  });

  const savedResult = await ValidationResult.create({
    listingId: listing._id,
    workspaceId: listing.workspaceId,
    ...evalReport,
    triggeredBy,
  });

  listing.status = evalReport.statusOutcome;
  listing.canApprove = evalReport.isValid;
  listing.latestValidationId = savedResult._id;
  await listing.save();

  const listingObj = listing.toObject();
  listingObj.latestValidationId = savedResult.toObject();

  return {
    savedResult,
    enrichedListing: formatEnrichedListing(listingObj, product),
    evalReport,
  };
}

// 1. POST /api/v1/validation/run (FR-VAL-001)
export const runWorkspaceValidation = asyncHandler(async (req, res) => {
  const {
    workspaceId,
    checkAmazonApi = false,
    forceRevalidate = false,
    listingIds,
  } = req.body || {};

  const workspace = await ensureWorkspaceAccess(workspaceId, req, res);
  if (!workspace) return;

  if (
    listingIds !== undefined &&
    (!Array.isArray(listingIds) || !listingIds.every(isValidObjectId))
  ) {
    return res
      .status(400)
      .json({ error: "listingIds must be an array of valid IDs." });
  }

  const targetStatuses = forceRevalidate
    ? ACTIVE_STATUSES
    : ["TRANSFORMED", "VALIDATION_FAILED"];

  const filter = {
    workspaceId,
    status: { $in: targetStatuses },
  };
  if (Array.isArray(listingIds) && listingIds.length > 0) {
    filter._id = { $in: listingIds };
  }

  const listings = await AmazonListing.find(filter);

  if (listings.length === 0) {
    const metrics = await computeMetrics(workspaceId);
    const activeListings = await AmazonListing.find({
      workspaceId,
      status: { $in: ACTIVE_STATUSES },
    })
      .populate("latestValidationId")
      .populate("productId", "title sku imageUrl inventory cleanedData prepareMeta")
      .sort({ updatedAt: -1 });

    return res.status(200).json({
      message:
        metrics.readyForReview > 0
          ? "All products are already checked and ready for review."
          : "No products are waiting for validation right now.",
      summary: {
        totalValidated: 0,
        readyForReview: metrics.readyForReview,
        validationFailed: metrics.validationFailed,
      },
      metrics,
      results: [],
      listings: activeListings.map((l) => formatEnrichedListing(l)),
    });
  }

  const productIds = listings.map((l) => l.productId).filter(Boolean);
  const products = await Product.find({
    _id: { $in: productIds },
    workspaceId,
  });
  const productMap = new Map(products.map((p) => [String(p._id), p]));

  let readyForReviewCount = 0;
  let validationFailedCount = 0;
  const results = [];

  for (const listing of listings) {
    const product = productMap.get(String(listing.productId)) || null;
    const { evalReport } = await runAndPersistValidation({
      listing,
      product,
      triggeredBy: forceRevalidate ? "MANUAL_RECHECK" : "INITIAL_PIPELINE",
      checkAmazonApi,
    });

    if (evalReport.isValid) readyForReviewCount += 1;
    else validationFailedCount += 1;

    results.push({
      listingId: listing._id,
      sku: listing.sku,
      status: listing.status,
      canApprove: listing.canApprove,
      blockingErrorCount: evalReport.blockingErrorCount,
      warningCount: evalReport.warningCount,
    });
  }

  const [metrics, refreshedListings] = await Promise.all([
    computeMetrics(workspaceId),
    AmazonListing.find({
      workspaceId,
      status: { $in: ACTIVE_STATUSES },
    })
      .populate("latestValidationId")
      .populate("productId", "title sku imageUrl inventory cleanedData prepareMeta")
      .sort({ updatedAt: -1 }),
  ]);

  res.status(200).json({
    message:
      validationFailedCount === 0
        ? `All ${listings.length} product(s) passed validation and are ready for review.`
        : `Checked ${listings.length} product(s): ${readyForReviewCount} ready, ${validationFailedCount} need a quick fix.`,
    summary: {
      totalValidated: listings.length,
      readyForReview: readyForReviewCount,
      validationFailed: validationFailedCount,
    },
    metrics,
    results,
    listings: refreshedListings.map((l) => formatEnrichedListing(l)),
  });
});

// 2. POST /api/v1/validation/listings/:listingId/validate
export const validateSingleListing = asyncHandler(async (req, res) => {
  const { listingId } = req.params;
  const { checkAmazonApi = false } = req.body || {};

  if (!isValidObjectId(listingId)) {
    return res.status(400).json({ error: "A valid listing ID is required." });
  }

  const listing = await AmazonListing.findById(listingId);
  if (!listing) {
    return res.status(404).json({ error: "Listing not found." });
  }

  const workspace = await ensureWorkspaceAccess(listing.workspaceId, req, res);
  if (!workspace) return;

  const product = await Product.findOne({
    _id: listing.productId,
    workspaceId: listing.workspaceId,
  });

  const { savedResult, enrichedListing, evalReport } =
    await runAndPersistValidation({
      listing,
      product,
      triggeredBy: "MANUAL_RECHECK",
      checkAmazonApi,
    });

  const [metrics, validationHistory] = await Promise.all([
    computeMetrics(listing.workspaceId),
    ValidationResult.find({ listingId: listing._id })
      .sort({ validatedAt: -1 })
      .limit(10),
  ]);

  res.status(200).json({
    message: evalReport.isValid
      ? "This product passed all checks and is ready for review."
      : `${evalReport.blockingErrorCount} detail${evalReport.blockingErrorCount === 1 ? "" : "s"} still need attention.`,
    listing: enrichedListing,
    validationResult: savedResult,
    validationHistory,
    metrics,
  });
});

// 3. PATCH /api/v1/validation/listings/:listingId/edit (FR-VAL-006)
export const updateFieldAndRevalidate = asyncHandler(async (req, res) => {
  const { listingId } = req.params;
  const { updatedFields, productType, checkAmazonApi = false } = req.body || {};

  if (!isValidObjectId(listingId)) {
    return res.status(400).json({ error: "A valid listing ID is required." });
  }
  if (
    !updatedFields ||
    typeof updatedFields !== "object" ||
    Array.isArray(updatedFields)
  ) {
    return res.status(400).json({ error: "updatedFields object is required." });
  }

  const listing = await AmazonListing.findById(listingId);
  if (!listing) {
    return res.status(404).json({ error: "Listing not found." });
  }

  const workspace = await ensureWorkspaceAccess(listing.workspaceId, req, res);
  if (!workspace) return;

  const nextProductType = productType
    ? resolveCanonicalProductType(productType)
    : listing.productType;

  const { cleaned, fieldErrors } = sanitizeValidationEdits(
    updatedFields,
    listing.marketplaceId || "ATVPDKIKX0DER",
    nextProductType
  );

  if (Object.keys(fieldErrors).length > 0) {
    return res.status(400).json({
      error: Object.values(fieldErrors)[0],
      fieldErrors,
    });
  }

  const product = await Product.findOne({
    _id: listing.productId,
    workspaceId: listing.workspaceId,
  });

  if (cleaned.sku !== undefined) {
    listing.sku = cleaned.sku;
    delete cleaned.sku;
  }

  // Set the new type before hydrating so pruning uses the new category
  listing.productType = nextProductType;

  const hydratedBase = hydratePayloadFromProduct(listing, product);
  const merged = {
    ...hydratedBase,
    ...cleaned,
  };

  listing.candidatePayload = applyRuleEngineSafely(
    merged,
    listing.marketplaceId || "ATVPDKIKX0DER",
    nextProductType
  );
  listing.markModified("candidatePayload");

  const evalReport = await validateCandidatePayload({
    candidatePayload: listing.candidatePayload,
    sku: listing.sku || "",
    productType: listing.productType,
    marketplaceId: listing.marketplaceId || "ATVPDKIKX0DER",
    aiConfidenceScores: listing.aiConfidenceScores,
    checkAmazonApi,
  });

  const savedResult = await ValidationResult.create({
    listingId: listing._id,
    workspaceId: listing.workspaceId,
    ...evalReport,
    triggeredBy: "SELLER_EDIT",
  });

  listing.status = evalReport.statusOutcome;
  listing.canApprove = evalReport.isValid;
  listing.latestValidationId = savedResult._id;
  await listing.save();

  // Persist manual edits so future re-transforms don't overwrite seller fixes
  const manualKeys = [
    ...Object.keys(cleaned),
    ...(updatedFields.sku !== undefined ? ["sku"] : []),
  ];
  if (product && manualKeys.length > 0) {
    const productUpdate = {
      $addToSet: { "prepareMeta.manualFields": { $each: manualKeys } },
    };
    if (updatedFields.sku !== undefined) {
      productUpdate.$set = {
        sku: listing.sku,
        "cleanedData.sku": listing.sku,
      };
    }
    await Product.updateOne(
      { _id: product._id, workspaceId: listing.workspaceId },
      productUpdate
    );
  }

  const listingObj = listing.toObject();
  listingObj.latestValidationId = savedResult.toObject();

  const [metrics, validationHistory] = await Promise.all([
    computeMetrics(listing.workspaceId),
    ValidationResult.find({ listingId: listing._id })
      .sort({ validatedAt: -1 })
      .limit(10),
  ]);

  res.status(200).json({
    message: evalReport.isValid
      ? "Saved and passed! This product is ready for review."
      : `Saved! ${evalReport.blockingErrorCount} item${evalReport.blockingErrorCount === 1 ? "" : "s"} still need attention.`,
    listing: formatEnrichedListing(listingObj, product),
    validationResult: savedResult,
    validationHistory,
    metrics,
  });
});

// 4. GET /api/v1/validation/listings/:listingId/report (FR-VAL-008)
export const getListingValidationReport = asyncHandler(async (req, res) => {
  const { listingId } = req.params;

  if (!isValidObjectId(listingId)) {
    return res.status(400).json({ error: "A valid listing ID is required." });
  }

  const listing = await AmazonListing.findById(listingId)
    .populate("latestValidationId")
    .populate("productId", "title sku imageUrl inventory cleanedData prepareMeta");
  if (!listing) {
    return res.status(404).json({ error: "Listing not found." });
  }

  const workspace = await ensureWorkspaceAccess(listing.workspaceId, req, res);
  if (!workspace) return;

  const history = await ValidationResult.find({ listingId })
    .sort({ validatedAt: -1 })
    .limit(10);

  res.status(200).json({
    listingId: listing._id,
    sku: listing.sku,
    status: listing.status,
    canApprove: listing.canApprove,
    latestReport: listing.latestValidationId,
    validationHistory: history,
    listing: formatEnrichedListing(listing),
  });
});

// 5. GET /api/v1/validation/overview
export const getWorkspaceValidationOverview = asyncHandler(async (req, res) => {
  const {
    workspaceId,
    status,
    autoValidate = "false",
    checkAmazonApi = "false",
    includePublished = "false",
  } = req.query;

  const workspace = await ensureWorkspaceAccess(workspaceId, req, res);
  if (!workspace) return;

  const shouldAutoValidate = autoValidate === "true" || autoValidate === "1";
  const shouldCheckAmazon =
    checkAmazonApi === "true" || checkAmazonApi === "1";
  const shouldIncludePublished =
    includePublished === "true" || includePublished === "1";

  let autoValidatedCount = 0;

  // Automatically check pending TRANSFORMED items server-side in a single call
  if (shouldAutoValidate) {
    const pendingListings = await AmazonListing.find({
      workspaceId,
      status: "TRANSFORMED",
    });

    if (pendingListings.length > 0) {
      const pendingProductIds = pendingListings
        .map((l) => l.productId)
        .filter(Boolean);
      const pendingProducts = await Product.find({
        _id: { $in: pendingProductIds },
        workspaceId,
      });
      const productMap = new Map(pendingProducts.map((p) => [String(p._id), p]));

      for (const listing of pendingListings) {
        await runAndPersistValidation({
          listing,
          product: productMap.get(String(listing.productId)) || null,
          triggeredBy: "INITIAL_PIPELINE",
          checkAmazonApi: shouldCheckAmazon,
        });
        autoValidatedCount += 1;
      }
    }
  }

  const filter = { workspaceId };
  if (typeof status === "string" && VALID_STATUS_FILTERS.has(status)) {
    filter.status = status;
  } else if (!shouldIncludePublished) {
    filter.status = { $in: ACTIVE_STATUSES };
  }

  const [metrics, rawListings] = await Promise.all([
    computeMetrics(workspaceId),
    AmazonListing.find(filter)
      .populate("latestValidationId")
      .populate("productId", "title sku imageUrl inventory cleanedData prepareMeta")
      .sort({ updatedAt: -1 }),
  ]);

  // Sort items needing attention first so the merchant clears fixes fastest
  const statusPriority = {
    VALIDATION_FAILED: 0,
    TRANSFORMED: 1,
    READY_FOR_REVIEW: 2,
  };
  const enriched = rawListings
    .filter((l) => l.productId !== null || l.candidatePayload?.item_name)
    .map((l) => formatEnrichedListing(l))
    .sort((a, b) => {
      const pA = statusPriority[a.status] ?? 3;
      const pB = statusPriority[b.status] ?? 3;
      if (pA !== pB) return pA - pB;
      return new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0);
    });

  res.status(200).json({
    metrics,
    autoValidatedCount,
    listings: enriched,
  });
});