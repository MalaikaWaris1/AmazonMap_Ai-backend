import { Product } from "../models/Product.js";
import { AmazonStore } from "../models/AmazonStore.js";
import { AmazonListing } from "../models/AmazonListing.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { RuleEngine, DEFAULT_RULES_DIR } from "../services/ruleEngine/engine.js";
import { RuleSetRegistry } from "../services/ruleEngine/ruleset.js";
import { RuleSetError } from "../services/ruleEngine/errors.js";
import {
  ensureWorkspaceAccess,
  isValidObjectId,
} from "../utils/workspaceAccess.js";
import {
  isFieldAllowedForProductType,
  prunePayloadForProductType,
} from "../services/categorySchema.js";
import {
  MARKETPLACE_CURRENCIES,
  cleanRealSku,
  evaluateCandidateReadiness,
  extractFlatCandidateFromProduct,
  inferProductType,
  isPlaceholderBrand,
  normalizeProductType,
  normalizeToCandidatePayload,
  sanitizeMerchantAnswers,
} from "../services/prepareHelpers.js";
import { sanitizeValidationEdits } from "../services/validationService.js";
import { runAndPersistValidation } from "./validation.controller.js";

const getRulesDir = () => process.env.RULES_DIR || DEFAULT_RULES_DIR;

// Validation-only fields not listed in prepareHelpers.MERCHANT_COMPLETABLE_FIELDS
const VALIDATION_EXTRA_FIELDS = new Set([
  "currency",
  "quantity",
  "main_image_url",
  "condition_note",
  "battery_type",
  "number_of_batteries",
  "voltage",
  "is_batteries_required",
]);

const PRESERVED_VALIDATION_FIELDS = [
  "battery_type",
  "number_of_batteries",
  "voltage",
  "condition_note",
];

const isEmptyVal = (val) =>
  val === undefined ||
  val === null ||
  (typeof val === "string" && val.trim() === "");

const resolveProductType = (product = {}, fallbackType = "") => {
  const inferred = inferProductType(product, product.cleanedData || {});
  const rawType =
    fallbackType || product.aiMapping?.amazonListing?.productType || "";
  const normalized = rawType
    ? normalizeProductType(rawType, product, product.cleanedData || {})
    : "";

  // Guard against misclassified bags (e.g., "Smart laptop bag" saved earlier as ELECTRONICS)
  if (inferred === "LUGGAGE_AND_BAGS") {
    return "LUGGAGE_AND_BAGS";
  }
  return normalized || inferred;
};

const mergeValidationWithReadiness = (readiness, validation) => {
  const enriched = validation?.enrichedListing || null;
  const evalReport = validation?.evalReport || null;
  const savedResult = validation?.savedResult || null;

  const blockingIssues = enriched?.issues?.blocking || [];
  const optionalIssues = enriched?.issues?.optional || [];

  const mergedQuestions = readiness.questions.map((q) => ({ ...q }));
  const questionMap = new Map(mergedQuestions.map((q) => [q.field, q]));

  for (const issue of blockingIssues) {
    const existing = questionMap.get(issue.field);
    if (existing) {
      existing.required = true;
      existing.severity = "blocking";
      existing.validationReason = issue.reason;
      existing.ruleCode = issue.ruleCode;
      existing.fromValidation = true;
      if (isEmptyVal(existing.currentValue) && issue.currentValue !== undefined) {
        existing.currentValue = issue.currentValue;
      }
    } else {
      const added = {
        field: issue.field,
        label: issue.label,
        question: issue.reason || `Please provide ${issue.label}.`,
        helpText: issue.suggestedFix || issue.hint || "",
        placeholder: issue.placeholder || "",
        inputType: issue.inputType || "text",
        required: true,
        severity: "blocking",
        categorySpecific: false,
        productTypeLabel: readiness.productTypeLabel,
        currentValue: issue.currentValue ?? "",
        options: issue.options || null,
        chips: issue.chips || null,
        suggestions: [],
        maxLength: issue.maxLength ?? null,
        min: issue.min ?? null,
        step: issue.step ?? null,
        validationReason: issue.reason,
        ruleCode: issue.ruleCode,
        fromValidation: true,
      };
      mergedQuestions.push(added);
      questionMap.set(added.field, added);
    }
  }

  const blockingQuestions = mergedQuestions.filter((q) => q.required);
  const optionalQuestions = mergedQuestions.filter((q) => !q.required);

  const mergedErrors = readiness.errors.map((e) => ({ ...e }));
  const errorFields = new Set(mergedErrors.map((e) => e.field));
  for (const issue of blockingIssues) {
    if (!errorFields.has(issue.field)) {
      mergedErrors.push({
        field: issue.field,
        message: issue.reason,
        ruleCode: issue.ruleCode,
      });
      errorFields.add(issue.field);
    }
  }

  const mergedWarnings = readiness.warnings.map((w) => ({ ...w }));
  const warningFields = new Set(mergedWarnings.map((w) => w.field));
  for (const issue of optionalIssues) {
    if (!warningFields.has(issue.field)) {
      mergedWarnings.push({
        field: issue.field,
        message: issue.reason,
        ruleCode: issue.ruleCode,
      });
      warningFields.add(issue.field);
    }
  }

  const isReady = evalReport ? Boolean(evalReport.isValid) : readiness.isReady;
  const readinessScore = isReady
    ? Math.max(readiness.readinessScore, 80)
    : Math.min(readiness.readinessScore, 95);

  return {
    questions: [...blockingQuestions, ...optionalQuestions],
    errors: mergedErrors,
    warnings: mergedWarnings,
    isReady,
    blockingCount: blockingQuestions.length,
    optionalCount: optionalQuestions.length,
    readinessScore,
    blockingErrorCount: enriched?.blockingErrorCount ?? blockingIssues.length,
    warningCount: enriched?.warningCount ?? optionalIssues.length,
    issues: {
      blocking: blockingIssues,
      optional: optionalIssues,
    },
    latestValidationId: savedResult?._id || null,
    validation: evalReport
      ? {
          isValid: evalReport.isValid,
          statusOutcome: evalReport.statusOutcome,
          schemaVersion: evalReport.schemaVersion,
          marketplaceId: evalReport.marketplaceId,
          productType: evalReport.productType,
          blockingErrorCount: evalReport.blockingErrorCount,
          warningCount: evalReport.warningCount,
          validatedAt: evalReport.validatedAt,
          validationResultId: savedResult?._id || null,
        }
      : null,
  };
};

const formatListingSummary = ({
  listing,
  product,
  readiness,
  changesApplied = 0,
  ruleWarnings = [],
  validation = null,
}) => {
  const payload = listing.candidatePayload || {};
  const title =
    payload.item_name || product?.cleanedData?.title || product?.title || "";
  const imageUrl =
    payload.main_image_url ||
    product?.cleanedData?.imageUrl ||
    product?.imageUrl ||
    null;
  const currency =
    payload.currency || MARKETPLACE_CURRENCIES[listing.marketplaceId] || "USD";
  const brand = isPlaceholderBrand(payload.brand) ? "" : payload.brand;
  const price =
    payload.standard_price ?? product?.cleanedData?.price ?? product?.price ?? 0;

  const merged = mergeValidationWithReadiness(readiness, validation);

  return {
    listingId: listing._id,
    productId: listing.productId,
    shopifyProductId: product?.shopifyProductId || null,
    title,
    sku: listing.sku,
    imageUrl,
    productType: readiness.productType,
    productTypeLabel: readiness.productTypeLabel,
    status: listing.status,
    canApprove: Boolean(listing.canApprove),
    readyForReview: listing.status === "READY_FOR_REVIEW",
    isReady: merged.isReady,
    blockingCount: merged.blockingCount,
    optionalCount: merged.optionalCount,
    readinessScore: merged.readinessScore,
    blockingErrorCount: merged.blockingErrorCount,
    warningCount: merged.warningCount,
    latestValidationId: merged.latestValidationId,
    issues: merged.issues,
    validation: merged.validation,
    summary: {
      title,
      sku: listing.sku,
      price,
      currency,
      brand,
      inventory: payload.quantity ?? product?.inventory ?? 0,
      category:
        product?.cleanedData?.category || product?.category || "Uncategorized",
      productType: readiness.productType,
      productTypeLabel: readiness.productTypeLabel,
    },
    candidatePayload: payload,
    // Expose both keys so modal, page, and legacy callers all read the same dynamic list
    questions: merged.questions,
    missingFields: merged.questions,
    errors: merged.errors,
    validationWarnings: merged.warnings,
    changesApplied,
    warnings: ruleWarnings,
    updatedAt: listing.updatedAt,
  };
};

export const getRuleSets = asyncHandler(async (req, res) => {
  try {
    const registry = new RuleSetRegistry(getRulesDir());
    res.status(200).json({
      active_version: registry.activeVersion(),
      available_versions: registry.availableVersions(),
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

export const transformSinglePayload = asyncHandler(async (req, res) => {
  try {
    const version = req.query.version || req.body?.rule_set_version || null;
    const engine = RuleEngine.fromRegistry(getRulesDir(), version);
    const mapping = req.body?.mapping ?? req.body;

    if (!mapping || typeof mapping !== "object" || Array.isArray(mapping)) {
      return res
        .status(400)
        .json({ error: "Request body must contain a mapping object." });
    }

    res.status(200).json(engine.transform(mapping).toDict());
  } catch (e) {
    res.status(e instanceof RuleSetError ? 400 : 500).json({ error: e.message });
  }
});

export const transformBatchPayloads = asyncHandler(async (req, res) => {
  try {
    if (!Array.isArray(req.body?.mappings)) {
      return res
        .status(400)
        .json({ error: "Request body must contain 'mappings' as an array." });
    }
    const version = req.query.version || req.body.rule_set_version || null;
    const engine = RuleEngine.fromRegistry(getRulesDir(), version);
    const results = engine.transformMany(req.body.mappings);

    res.status(200).json({
      results: results.map((r) => r.toDict()),
      summary: {
        products: results.length,
        changes: results.reduce((n, r) => n + r.changes.length, 0),
        warnings: results.reduce((n, r) => n + r.warnings.length, 0),
        rule_set: { name: engine.ruleSet.name, version: engine.ruleSet.version },
      },
    });
  } catch (e) {
    res.status(e instanceof RuleSetError ? 400 : 500).json({ error: e.message });
  }
});

export const runWorkspaceRuleTransformation = asyncHandler(async (req, res) => {
  const {
    workspaceId,
    productIds,
    ruleSetVersion = null,
    checkAmazonApi = false,
  } = req.body || {};

  const workspace = await ensureWorkspaceAccess(workspaceId, req, res);
  if (!workspace) return;

  if (
    productIds !== undefined &&
    (!Array.isArray(productIds) || !productIds.every(isValidObjectId))
  ) {
    return res
      .status(400)
      .json({ error: "productIds must be an array of valid IDs." });
  }

  let engine;
  try {
    engine = RuleEngine.fromRegistry(getRulesDir(), ruleSetVersion);
  } catch (e) {
    return res
      .status(e instanceof RuleSetError ? 400 : 500)
      .json({ error: e.message });
  }

  // Amazon connection is optional during transformation (required only when publishing)
  const amazonStore = await AmazonStore.findOne({
    workspaceId,
    isActive: true,
  }).lean();
  const marketplaceId = amazonStore?.marketplaceId || "ATVPDKIKX0DER";

  const filter = { workspaceId };
  if (Array.isArray(productIds) && productIds.length > 0) {
    filter._id = { $in: productIds };
  }

  const products = await Product.find(filter);
  if (products.length === 0) {
    return res
      .status(404)
      .json({ error: "No products found in workspace to transform." });
  }

  const transformedSummaries = [];
  let readyForReviewCount = 0;
  let validationFailedCount = 0;

  for (const product of products) {
    const existingListing = await AmazonListing.findOne({
      workspaceId,
      productId: product._id,
    }).lean();

    const productType = resolveProductType(product);
    const existingPayload = existingListing?.candidatePayload || {};

    const rawCandidate = extractFlatCandidateFromProduct(product, {
      marketplaceId,
      existingCandidate: prunePayloadForProductType(existingPayload, productType, {
        stripEmpty: true,
      }),
    });

    const prunedInput = prunePayloadForProductType(rawCandidate, productType, {
      stripEmpty: true,
    });
    const ruleResult = engine.transform(prunedInput);
    const normalized = normalizeToCandidatePayload(ruleResult.data);
    // Keep category keys that the ruleset does not re-emit, then prune
    const candidatePayload = prunePayloadForProductType(
      {
        ...normalizeToCandidatePayload(prunedInput),
        ...normalized,
      },
      productType,
      { stripEmpty: true }
    );
    delete candidatePayload.bullet_point;
    delete candidatePayload.department;

    // Preserve validation-only fields ONLY if they belong to this category
    for (const field of PRESERVED_VALIDATION_FIELDS) {
      if (
        isFieldAllowedForProductType(field, productType) &&
        isEmptyVal(candidatePayload[field]) &&
        !isEmptyVal(existingPayload[field])
      ) {
        candidatePayload[field] = existingPayload[field];
      }
    }

    const manualSet = new Set(product.prepareMeta?.manualFields || []);
    if (manualSet.has("currency") && !isEmptyVal(existingPayload.currency)) {
      candidatePayload.currency = existingPayload.currency;
    }

    // Keep boolean alias synced with batteries_required
    if (
      isFieldAllowedForProductType("batteries_required", productType) &&
      (candidatePayload.batteries_required === "true" ||
        candidatePayload.batteries_required === "false")
    ) {
      candidatePayload.is_batteries_required =
        candidatePayload.batteries_required === "true";
    }

    const sku = cleanRealSku(
      manualSet.has("sku") && existingListing?.sku
        ? existingListing.sku
        : product.cleanedData?.sku || product.sku || existingListing?.sku || ""
    );

    const readiness = evaluateCandidateReadiness({
      candidatePayload,
      sku,
      productType,
      product,
    });

    const listing = await AmazonListing.findOneAndUpdate(
      { workspaceId, productId: product._id },
      {
        $set: {
          amazonStoreId: amazonStore?._id || null,
          marketplaceId,
          sku,
          productType: readiness.productType,
          candidatePayload,
          status: readiness.isReady ? "READY_FOR_REVIEW" : "TRANSFORMED",
          canApprove: readiness.isReady,
        },
      },
      { upsert: true, returnDocument: "after", runValidators: true }
    );

    // Run full Amazon validation automatically right inside Mapping / Questions
    const validation = await runAndPersistValidation({
      listing,
      product,
      triggeredBy: "INITIAL_PIPELINE",
      checkAmazonApi,
    });

    if (validation.evalReport.isValid) readyForReviewCount += 1;
    else validationFailedCount += 1;

    transformedSummaries.push(
      formatListingSummary({
        listing,
        product,
        readiness,
        changesApplied: ruleResult.changes.length,
        ruleWarnings: ruleResult.warnings,
        validation,
      })
    );
  }

  res.status(200).json({
    message:
      validationFailedCount === 0
        ? `Transformation & checks complete: all ${transformedSummaries.length} product(s) are ready for review.`
        : `Transformation & checks complete: ${readyForReviewCount} ready for review, ${validationFailedCount} need a quick fix.`,
    ruleSet: { name: engine.ruleSet.name, version: engine.ruleSet.version },
    totalProcessed: transformedSummaries.length,
    validationSummary: {
      totalValidated: transformedSummaries.length,
      readyForReview: readyForReviewCount,
      validationFailed: validationFailedCount,
    },
    listings: transformedSummaries,
  });
});

export const completeUnresolvedFields = asyncHandler(async (req, res) => {
  const { listingId } = req.params;
  const {
    answers = {},
    ruleSetVersion = null,
    checkAmazonApi = false,
  } = req.body || {};

  if (!isValidObjectId(listingId)) {
    return res.status(400).json({ error: "A valid listing ID is required." });
  }
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) {
    return res
      .status(400)
      .json({ error: "Request body must contain an 'answers' object." });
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
  const resolvedProductType = resolveProductType(
    product || {},
    listing.productType
  );

  // Reject cross-category fields, then split the rest so neither group gets dropped
  const prepAnswers = {};
  const extraAnswers = {};
  const crossCategoryErrors = {};
  for (const [key, val] of Object.entries(answers)) {
    if (!isFieldAllowedForProductType(key, resolvedProductType)) {
      crossCategoryErrors[key] = `"${key}" does not apply to ${resolvedProductType} listings.`;
      continue;
    }
    if (VALIDATION_EXTRA_FIELDS.has(key)) extraAnswers[key] = val;
    else prepAnswers[key] = val;
  }

  const { cleaned: prepCleaned, fieldErrors: prepErrors } =
    sanitizeMerchantAnswers(prepAnswers);
  const { cleaned: extraCleaned, fieldErrors: extraErrors } =
    Object.keys(extraAnswers).length > 0
      ? sanitizeValidationEdits(
          extraAnswers,
          listing.marketplaceId || "ATVPDKIKX0DER",
          resolvedProductType
        )
      : { cleaned: {}, fieldErrors: {} };

  const fieldErrors = {
    ...crossCategoryErrors,
    ...prepErrors,
    ...extraErrors,
  };
  if (Object.keys(fieldErrors).length > 0) {
    return res.status(400).json({
      error: Object.values(fieldErrors)[0],
      fieldErrors,
    });
  }

  const cleaned = { ...prepCleaned, ...extraCleaned };

  let engine;
  try {
    engine = RuleEngine.fromRegistry(getRulesDir(), ruleSetVersion);
  } catch (e) {
    return res
      .status(e instanceof RuleSetError ? 400 : 500)
      .json({ error: e.message });
  }

  const existing = listing.candidatePayload || {};
  const resolvedCurrency =
    cleaned.currency ||
    existing.currency ||
    MARKETPLACE_CURRENCIES[listing.marketplaceId] ||
    "USD";

  const existingPrice = existing.standard_price;
  const mergedPrice = !isEmptyVal(cleaned.standard_price)
    ? cleaned.standard_price
    : !isEmptyVal(existingPrice)
    ? existingPrice
    : undefined;

  const mergedRaw = {
    ...existing,
    ...cleaned,
    standard_price:
      mergedPrice !== undefined
        ? { value: mergedPrice, currency: resolvedCurrency }
        : undefined,
    bullet_point: cleaned.bullet_points ?? existing.bullet_points ?? [],
    department: cleaned.department_name ?? existing.department_name ?? "",
  };

  const ruleResult = engine.transform(mergedRaw);
  const normalized = normalizeToCandidatePayload(ruleResult.data);
  const mergedPayload = {
    ...existing,
    ...cleaned,
    ...normalized,
    currency:
      cleaned.currency ||
      (typeof ruleResult.data?.standard_price === "object" &&
        ruleResult.data?.standard_price?.currency) ||
      resolvedCurrency,
  };
  delete mergedPayload.bullet_point;
  delete mergedPayload.department;

  const updatedCandidatePayload = prunePayloadForProductType(
    mergedPayload,
    resolvedProductType,
    { stripEmpty: true }
  );

  if (
    isFieldAllowedForProductType("batteries_required", resolvedProductType) &&
    cleaned.batteries_required !== undefined
  ) {
    updatedCandidatePayload.is_batteries_required =
      cleaned.batteries_required === "true" ||
      cleaned.batteries_required === true;
  }

  const nextSku =
    cleaned.sku !== undefined ? cleanRealSku(cleaned.sku) : listing.sku;

  const readiness = evaluateCandidateReadiness({
    candidatePayload: updatedCandidatePayload,
    sku: nextSku,
    productType: resolvedProductType,
    product: product || {},
  });

  listing.sku = nextSku;
  listing.productType = readiness.productType;
  listing.candidatePayload = updatedCandidatePayload;
  listing.markModified("candidatePayload");

  // Persist manually answered field names before validation hydration runs
  const manualKeys = Object.keys(cleaned);
  if (product && manualKeys.length > 0) {
    const productUpdate = {
      $addToSet: { "prepareMeta.manualFields": { $each: manualKeys } },
    };
    if (cleaned.sku !== undefined) {
      productUpdate.$set = {
        sku: nextSku,
        "cleanedData.sku": nextSku,
      };
    }
    await Product.updateOne(
      { _id: listing.productId, workspaceId: listing.workspaceId },
      productUpdate
    );

    if (!product.prepareMeta) product.prepareMeta = {};
    const currentManual = new Set(product.prepareMeta.manualFields || []);
    for (const key of manualKeys) currentManual.add(key);
    product.prepareMeta.manualFields = Array.from(currentManual);
    if (cleaned.sku !== undefined) {
      product.sku = nextSku;
      if (!product.cleanedData) product.cleanedData = {};
      product.cleanedData.sku = nextSku;
    }
  }

  // Re-run full Amazon validation and persist ValidationResult + status + canApprove
  const validation = await runAndPersistValidation({
    listing,
    product,
    triggeredBy: "SELLER_EDIT",
    checkAmazonApi,
  });

  res.status(200).json({
    message: validation.evalReport.isValid
      ? "Details saved and verified! Ready for review."
      : `Details saved! ${validation.evalReport.blockingErrorCount} item${
          validation.evalReport.blockingErrorCount === 1 ? "" : "s"
        } still need attention.`,
    ...formatListingSummary({
      listing,
      product,
      readiness,
      changesApplied: ruleResult.changes.length,
      ruleWarnings: ruleResult.warnings,
      validation,
    }),
  });
});