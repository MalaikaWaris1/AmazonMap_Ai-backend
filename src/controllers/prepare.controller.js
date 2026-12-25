import { Product } from "../models/Product.js";
import { AmazonStore } from "../models/AmazonStore.js";
import { AmazonListing } from "../models/AmazonListing.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { cleanSingleProduct } from "../services/dataCleaningService.js";
import * as aiService from "../services/aiMappingService.js";
import { RuleEngine, DEFAULT_RULES_DIR } from "../services/ruleEngine/engine.js";
import {
  ensureWorkspaceAccess,
  ensureProductAccess,
  getRequestUserId,
  isValidObjectId,
} from "../utils/workspaceAccess.js";
import {
  tryAcquireWorkspaceLock,
  releaseWorkspaceLock,
  isWorkspaceLocked,
} from "../utils/workspaceLocks.js";
import { isFieldAllowedForProductType } from "../services/categorySchema.js";
import {
  SAFE_BULK_FIELDS,
  buildRuleFallbackMapping,
  cleanRealSku,
  evaluateCandidateReadiness,
  extractFlatCandidateFromProduct,
  formatStudioProductView,
  generateDeterministicSku,
  isPlaceholderBrand,
  normalizeToCandidatePayload,
  recalculateWorkspaceAudit,
  resolveListingProductType,
  sanitizeMerchantAnswers,
} from "../services/prepareHelpers.js";

const MAX_BATCH = 250;
const getRulesDir = () => process.env.RULES_DIR || DEFAULT_RULES_DIR;

const hasValue = (value) =>
  Array.isArray(value)
    ? value.length > 0
    : value !== undefined && value !== null && String(value).trim() !== "";

// Keep only bulk-safe fields that fit the target and do not overwrite its data
const buildBulkPatch = ({ source, targetPayload, targetProduct, productType, force }) => {
  const manualSet = new Set(targetProduct.prepareMeta?.manualFields || []);
  const patch = {};

  for (const key of SAFE_BULK_FIELDS) {
    const value = source[key];
    if (!hasValue(value)) continue;
    if (!isFieldAllowedForProductType(key, productType)) continue;

    const current = targetPayload[key];
    let hasExisting = hasValue(current);
    if (key === "brand") hasExisting = !isPlaceholderBrand(current);
    // "new_new" is an automatic default unless the seller chose it
    if (key === "condition_type" && current === "new_new" && !manualSet.has(key)) {
      hasExisting = false;
    }

    if (hasExisting && !force) continue;
    patch[key] = value;
  }

  return patch;
};

const setPipelineState = (productId, workspaceId, patch) =>
  Product.updateOne(
    { _id: productId, workspaceId },
    {
      $set: Object.fromEntries(
        Object.entries({ ...patch, updatedAt: new Date() }).map(([k, v]) => [
          `pipeline.${k}`,
          v,
        ])
      ),
    }
  );

// Helper: clean -> map (AI or fallback) -> rule transform -> silent validate
const runSinglePrepareStages = async ({
  product,
  workspaceId,
  duplicateSkusSet,
  amazonStore,
  aiAvailable,
  force = false,
  engine,
}) => {
  const marketplaceId = amazonStore?.marketplaceId || "ATVPDKIKX0DER";
  const productId = product._id;

  // Stage 1: Clean
  await setPipelineState(productId, workspaceId, {
    stage: "cleaning",
    message: "Cleaning product data...",
    progress: 22,
    error: null,
  });

  const raw = product.rawShopifyData || {};
  const variant = raw.variants?.[0] || {};
  const manualSet = new Set(product.prepareMeta?.manualFields || []);

  const cleanInput = {
    title:
      (manualSet.has("item_name") && product.cleanedData?.title) ||
      raw.title ||
      product.originalData?.title ||
      product.title ||
      "",
    sku:
      (manualSet.has("sku") && cleanRealSku(product.cleanedData?.sku)) ||
      cleanRealSku(product.sku) ||
      cleanRealSku(variant.sku) ||
      "",
    description:
      (manualSet.has("product_description") && product.cleanedData?.description) ||
      raw.body_html ||
      product.originalData?.description ||
      "",
    price:
      manualSet.has("standard_price") && Number(product.cleanedData?.price) > 0
        ? product.cleanedData.price
        : product.price ?? variant.price ?? 0,
    vendor:
      manualSet.has("brand") && !isPlaceholderBrand(product.cleanedData?.brand)
        ? product.cleanedData.brand
        : raw.vendor ||
          (!isPlaceholderBrand(product.cleanedData?.brand) ? product.cleanedData.brand : ""),
    product_type: raw.product_type || product.category || "",
    imageUrl: product.imageUrl || raw.image?.src || raw.images?.[0]?.src || "",
    inventory: product.inventory ?? variant.inventory_quantity ?? 0,
    tags: raw.tags || "",
    weight: variant.weight ?? null,
    weight_unit: variant.weight_unit || "",
  };

  const cleanedResult = cleanSingleProduct(cleanInput, duplicateSkusSet, productId);
  product.originalData = product.originalData || cleanedResult.originalData;
  product.cleanedData = cleanedResult.cleanedData;
  product.cleaningBadge = cleanedResult.cleaningBadge;
  product.cleaningSummary = cleanedResult.cleaningSummary;

  await Product.updateOne(
    { _id: productId, workspaceId },
    {
      $set: {
        originalData: product.originalData,
        cleanedData: product.cleanedData,
        cleaningBadge: product.cleaningBadge,
        cleaningSummary: product.cleaningSummary,
      },
    }
  );

  // Stage 2: Map (AI when online, otherwise clean deterministic fallback)
  let aiMode = "none";
  let nextAiMapping = product.aiMapping;
  const alreadyMappedByAi =
    product.aiMapping?.amazonListing &&
    product.aiMapping?.model &&
    product.aiMapping?.model !== "rule-fallback" &&
    !force;

  if (alreadyMappedByAi) {
    aiMode = "ai";
  } else if (aiAvailable) {
    await setPipelineState(productId, workspaceId, {
      stage: "mapping",
      message: "Mapping to Amazon category with AI...",
      progress: 55,
      aiMode: "ai",
    });

    try {
      nextAiMapping = await aiService.mapProduct(product);
      aiMode = nextAiMapping.amazonListing ? "ai" : "rule_fallback";
      if (!nextAiMapping.amazonListing) {
        nextAiMapping = buildRuleFallbackMapping(product, marketplaceId);
      }
    } catch {
      nextAiMapping = buildRuleFallbackMapping(product, marketplaceId);
      aiMode = "rule_fallback";
    }

    product.aiMapping = nextAiMapping;
    await Product.updateOne({ _id: productId, workspaceId }, { $set: { aiMapping: nextAiMapping } });
  } else {
    await setPipelineState(productId, workspaceId, {
      stage: "mapping",
      message: "Matching product category and details...",
      progress: 55,
      aiMode: "rule_fallback",
    });
    nextAiMapping = buildRuleFallbackMapping(product, marketplaceId);
    aiMode = "rule_fallback";
    product.aiMapping = nextAiMapping;
    await Product.updateOne({ _id: productId, workspaceId }, { $set: { aiMapping: nextAiMapping } });
  }

  // Stage 3: Transform + silent validate
  await setPipelineState(productId, workspaceId, {
    stage: "transforming",
    message: "Checking missing listing details...",
    progress: 82,
    aiMode,
  });

  const existingListing = await AmazonListing.findOne({ workspaceId, productId }).lean();
  const productType = resolveListingProductType(
    product,
    nextAiMapping?.amazonListing?.productType
  );

  const rawCandidate = extractFlatCandidateFromProduct(product, {
    marketplaceId,
    existingCandidate: existingListing?.candidatePayload || null,
    productType,
  });
  const ruleResult = engine.transform(rawCandidate);
  const candidatePayload = normalizeToCandidatePayload(ruleResult.data, productType);

  const sku = cleanRealSku(
    product.cleanedData?.sku || product.sku || existingListing?.sku || ""
  );

  const readiness = evaluateCandidateReadiness({
    candidatePayload,
    sku,
    productType,
    product,
  });

  const preserveFinalStatus =
    existingListing &&
    ["SUBMITTED", "PROCESSING", "LISTED"].includes(existingListing.status) &&
    !force;

  await AmazonListing.findOneAndUpdate(
    { workspaceId, productId },
    {
      $set: {
        amazonStoreId: amazonStore?._id || null,
        marketplaceId,
        sku,
        productType,
        candidatePayload,
        status: preserveFinalStatus
          ? existingListing.status
          : readiness.isReady
          ? "READY_FOR_REVIEW"
          : "TRANSFORMED",
        canApprove: readiness.isReady,
      },
    },
    { upsert: true, returnDocument: "after", runValidators: true }
  );

  const finalStage =
    preserveFinalStatus
      ? "submitted"
      : readiness.isReady
      ? "ready"
      : "needs_answers";

  const finalMessage =
    finalStage === "submitted"
      ? "Submitted to Amazon Sandbox."
      : readiness.isReady
      ? aiMode === "rule_fallback"
        ? "Ready for review or publish (quick-map applied)."
        : "Ready for Amazon."
      : `${readiness.blockingCount} quick ${
          readiness.blockingCount === 1 ? "detail" : "details"
        } needed`;

  await Product.updateOne(
    { _id: productId, workspaceId },
    {
      $set: {
        pipeline: {
          stage: finalStage,
          message: finalMessage,
          progress: readiness.isReady ? 100 : 90,
          aiMode,
          blockingCount: readiness.blockingCount,
          optionalCount: readiness.optionalCount,
          readinessScore: readiness.readinessScore,
          error: null,
          updatedAt: new Date(),
        },
        "prepareMeta.lastPreparedAt": new Date(),
        "prepareMeta.lastValidatedAt": new Date(),
      },
    }
  );
};

// Background worker
const runPrepareWorker = async ({ workspaceId, productIds, force, skipAi }) => {
  try {
    const [amazonStore, allWorkspaceProducts] = await Promise.all([
      AmazonStore.findOne({ workspaceId, isActive: true }).lean(),
      Product.find({ workspaceId }).select("_id sku cleanedData rawShopifyData").lean(),
    ]);

    const duplicateSkusSet = new Set();
    const seen = new Set();
    for (const p of allWorkspaceProducts) {
      const checkSku = cleanRealSku(
        p.cleanedData?.sku || p.sku || p.rawShopifyData?.variants?.[0]?.sku || ""
      );
      if (checkSku) {
        if (seen.has(checkSku)) duplicateSkusSet.add(checkSku);
        seen.add(checkSku);
      }
    }

    let aiAvailable = false;
    if (!skipAi) {
      try {
        await aiService.checkAiHealth();
        aiAvailable = true;
      } catch {
        aiAvailable = false;
      }
    }

    const engine = RuleEngine.fromRegistry(getRulesDir(), null);

    for (const productId of productIds) {
      const product = await Product.findOne({ _id: productId, workspaceId });
      if (!product) continue;

      try {
        await runSinglePrepareStages({
          product,
          workspaceId,
          duplicateSkusSet,
          amazonStore,
          aiAvailable,
          force,
          engine,
        });
      } catch (err) {
        console.error(`Prepare failed for product ${productId}:`, err.message);
        await setPipelineState(productId, workspaceId, {
          stage: "failed",
          message: "Could not finish preparing this product.",
          progress: 0,
          error: "Please retry preparing this item.",
        });
      }
    }

    await recalculateWorkspaceAudit(workspaceId);
  } catch (err) {
    console.error("Prepare worker error:", err);
  } finally {
    releaseWorkspaceLock(workspaceId);
  }
};

// 1. GET /api/v1/prepare/overview?workspaceId=...
export const getPrepareOverview = asyncHandler(async (req, res) => {
  const { workspaceId } = req.query;

  const workspace = await ensureWorkspaceAccess(workspaceId, req, res);
  if (!workspace) return;

  const [products, listings, amazonStore] = await Promise.all([
    Product.find({ workspaceId })
      .select("-rawShopifyData -aiMapping.rawOutput")
      .sort({ updatedAt: -1 })
      .limit(MAX_BATCH)
      .lean(),
    AmazonListing.find({ workspaceId }).lean(),
    AmazonStore.findOne({ workspaceId, isActive: true }).lean(),
  ]);

  const listingMap = new Map(listings.map((l) => [String(l.productId), l]));

  const counts = {
    total: products.length,
    idle: 0,
    processing: 0,
    needs_answers: 0,
    ready: 0,
    in_review: 0,
    submitted: 0,
    published: 0,
    failed: 0,
  };

  const items = products.map((product) => {
    const listing = listingMap.get(String(product._id)) || null;
    const view = formatStudioProductView({ product, listing, amazonStore });
    const stage = view.pipeline.stage;

    if (["queued", "cleaning", "mapping", "transforming"].includes(stage)) {
      counts.processing += 1;
    } else if (counts[stage] !== undefined) {
      counts[stage] += 1;
    } else {
      counts.idle += 1;
    }

    return {
      _id: view._id,
      title: view.summary.title,
      sku: view.summary.sku,
      price: view.summary.price,
      currency: view.summary.currency,
      imageUrl: view.imageUrl,
      productType: view.summary.productType,
      productTypeLabel: view.summary.productTypeLabel,
      listingId: view.listingId,
      listingStatus: view.listingStatus,
      stage: view.pipeline.stage,
      message: view.pipeline.message,
      progress: view.pipeline.progress,
      aiMode: view.pipeline.aiMode,
      blockingCount: view.pipeline.blockingCount,
      optionalCount: view.pipeline.optionalCount,
      readinessScore: view.readinessScore,
      isReady: view.isReady,
    };
  });

  res.status(200).json({
    running: isWorkspaceLocked(workspaceId),
    amazonConnected: Boolean(amazonStore),
    amazonStore: amazonStore
      ? {
          marketplaceId: amazonStore.marketplaceId,
          nickname: amazonStore.nickname,
        }
      : null,
    counts,
    products: items,
  });
});

// 2. POST /api/v1/prepare/run (returns 202 immediately, background stages update live)
export const runPreparePipeline = asyncHandler(async (req, res) => {
  const { workspaceId, productIds, force = false, skipAi = false } = req.body || {};

  const workspace = await ensureWorkspaceAccess(workspaceId, req, res);
  if (!workspace) return;

  if (
    productIds !== undefined &&
    (!Array.isArray(productIds) || !productIds.every(isValidObjectId))
  ) {
    return res.status(400).json({ error: "productIds must be an array of valid IDs." });
  }

  if (!tryAcquireWorkspaceLock(workspaceId, "prepare")) {
    return res.status(409).json({
      error: "Preparation is already running for this workspace.",
    });
  }

  let started = false;
  try {
    const filter = { workspaceId };
    if (Array.isArray(productIds) && productIds.length > 0) {
      filter._id = { $in: productIds.slice(0, MAX_BATCH) };
    } else if (!force) {
      filter["pipeline.stage"] = { $nin: ["submitted", "published"] };
    }

    const targets = await Product.find(filter)
      .select("_id")
      .limit(MAX_BATCH)
      .lean();

    if (targets.length === 0) {
      return res.status(404).json({
        error: "No imported products found to prepare.",
      });
    }

    const ids = targets.map((p) => p._id);

    await Product.updateMany(
      { _id: { $in: ids }, workspaceId },
      {
        $set: {
          "pipeline.stage": "queued",
          "pipeline.message": "Starting product preparation...",
          "pipeline.progress": 8,
          "pipeline.error": null,
          "pipeline.updatedAt": new Date(),
        },
      }
    );

    started = true;
    runPrepareWorker({
      workspaceId,
      productIds: ids,
      force: Boolean(force),
      skipAi: Boolean(skipAi),
    }).catch((err) => console.error("Prepare background error:", err));

    return res.status(202).json({
      message: "Preparing products.",
      queued: ids.length,
      running: true,
    });
  } finally {
    if (!started) releaseWorkspaceLock(workspaceId);
  }
});

// 3. GET /api/v1/prepare/status?workspaceId=... (lightweight polling endpoint)
export const getPrepareStatus = asyncHandler(async (req, res) => {
  const { workspaceId } = req.query;

  const workspace = await ensureWorkspaceAccess(workspaceId, req, res);
  if (!workspace) return;

  const products = await Product.find({ workspaceId })
    .select("title sku price imageUrl pipeline")
    .sort({ updatedAt: -1 })
    .limit(MAX_BATCH)
    .lean();

  const counts = {
    total: products.length,
    idle: 0,
    processing: 0,
    needs_answers: 0,
    ready: 0,
    in_review: 0,
    submitted: 0,
    published: 0,
    failed: 0,
  };

  for (const p of products) {
    const st = p.pipeline?.stage || "idle";
    if (["queued", "cleaning", "mapping", "transforming"].includes(st)) {
      counts.processing += 1;
    } else if (counts[st] !== undefined) {
      counts[st] += 1;
    } else {
      counts.idle += 1;
    }
  }

  res.status(200).json({
    running: isWorkspaceLocked(workspaceId),
    counts,
    products: products.map((p) => ({
      _id: p._id,
      title: p.title,
      sku: cleanRealSku(p.sku),
      price: p.price,
      imageUrl: p.imageUrl || null,
      stage: p.pipeline?.stage || "idle",
      message: p.pipeline?.message || "",
      progress: p.pipeline?.progress ?? 0,
      aiMode: p.pipeline?.aiMode || "none",
      blockingCount: p.pipeline?.blockingCount ?? 0,
      optionalCount: p.pipeline?.optionalCount ?? 0,
      readinessScore: p.pipeline?.readinessScore ?? 0,
      error: p.pipeline?.error || null,
    })),
  });
});

// 4. GET /api/v1/prepare/products/:productId?workspaceId=...
export const getPrepareProductDetail = asyncHandler(async (req, res) => {
  const access = await ensureProductAccess(req.params.productId, req, res);
  if (!access) return;

  const { product } = access;
  const [listing, amazonStore] = await Promise.all([
    AmazonListing.findOne({ workspaceId: product.workspaceId, productId: product._id }).lean(),
    AmazonStore.findOne({ workspaceId: product.workspaceId, isActive: true }).lean(),
  ]);

  res.status(200).json(
    formatStudioProductView({ product, listing, amazonStore })
  );
});

// 5. PATCH /api/v1/prepare/products/:productId/answers (auto-save + optional bulk apply)
export const savePrepareAnswers = asyncHandler(async (req, res) => {
  const access = await ensureProductAccess(req.params.productId, req, res);
  if (!access) return;

  const { product } = access;
  const workspaceId = product.workspaceId;
  const {
    answers = {},
    autoGenerateSku = false,
    applyToProductIds = [],
    forceOverwrite = false,
  } = req.body || {};

  if (!answers || typeof answers !== "object" || Array.isArray(answers)) {
    return res.status(400).json({ error: "Answers object is required." });
  }

  const { cleaned, fieldErrors } = sanitizeMerchantAnswers(answers);
  if (Object.keys(fieldErrors).length > 0) {
    return res.status(400).json({
      error: Object.values(fieldErrors)[0],
      fieldErrors,
    });
  }

  if (autoGenerateSku) {
    cleaned.sku = generateDeterministicSku(product);
  }

  const amazonStore = await AmazonStore.findOne({ workspaceId, isActive: true }).lean();
  const marketplaceId = amazonStore?.marketplaceId || "ATVPDKIKX0DER";
  const engine = RuleEngine.fromRegistry(getRulesDir(), null);

  const loadTarget = async (targetProduct) => {
    const existingListing = await AmazonListing.findOne({
      workspaceId,
      productId: targetProduct._id,
    });
    const productType = resolveListingProductType(
      targetProduct,
      existingListing?.productType
    );
    const baseCandidate = existingListing?.candidatePayload
      ? { ...existingListing.candidatePayload }
      : extractFlatCandidateFromProduct(targetProduct, {
          marketplaceId,
          productType,
        });

    return { existingListing, productType, baseCandidate };
  };

  const applyAnswersToOne = async (targetProduct, answerPatch, target) => {
    const { existingListing, productType, baseCandidate } = target;

    // A freshly extracted candidate uses {value, currency}, bullet_point and department
    const basePrice = baseCandidate.standard_price;
    const isPriceObject = basePrice !== null && typeof basePrice === "object";

    const mergedRaw = {
      ...baseCandidate,
      ...answerPatch,
      standard_price: {
        value:
          answerPatch.standard_price !== undefined
            ? answerPatch.standard_price
            : (isPriceObject ? basePrice.value : basePrice) ?? 0,
        currency:
          baseCandidate.currency ||
          (isPriceObject ? basePrice.currency : null) ||
          "USD",
      },
      bullet_point:
        answerPatch.bullet_points !== undefined
          ? answerPatch.bullet_points
          : baseCandidate.bullet_points ?? baseCandidate.bullet_point ?? [],
      department:
        answerPatch.department_name !== undefined
          ? answerPatch.department_name
          : baseCandidate.department_name ?? baseCandidate.department ?? "",
    };

    const ruleResult = engine.transform(mergedRaw);
    const candidatePayload = normalizeToCandidatePayload(ruleResult.data, productType);

    const nextSku =
      answerPatch.sku !== undefined
        ? cleanRealSku(answerPatch.sku)
        : cleanRealSku(existingListing?.sku || targetProduct.sku);

    const readiness = evaluateCandidateReadiness({
      candidatePayload,
      sku: nextSku,
      productType,
      product: targetProduct,
    });

    const nextListing = await AmazonListing.findOneAndUpdate(
      { workspaceId, productId: targetProduct._id },
      {
        $set: {
          amazonStoreId: amazonStore?._id || existingListing?.amazonStoreId || null,
          marketplaceId,
          sku: nextSku,
          productType,
          candidatePayload,
          status:
            existingListing && ["SUBMITTED", "PROCESSING", "LISTED"].includes(existingListing.status)
              ? existingListing.status
              : readiness.isReady
              ? "READY_FOR_REVIEW"
              : "TRANSFORMED",
          canApprove: readiness.isReady,
        },
      },
      { upsert: true, returnDocument: "after", runValidators: true }
    );

    const manualFields = new Set(targetProduct.prepareMeta?.manualFields || []);
    Object.keys(answerPatch).forEach((k) => manualFields.add(k));

    const updatedCleaned = { ...(targetProduct.cleanedData || {}) };
    if (answerPatch.item_name) updatedCleaned.title = candidatePayload.item_name;
    if (answerPatch.sku !== undefined) updatedCleaned.sku = nextSku;
    if (answerPatch.standard_price !== undefined) updatedCleaned.price = candidatePayload.standard_price;
    if (answerPatch.quantity !== undefined) updatedCleaned.inventoryCount = answerPatch.quantity;
    if (answerPatch.brand !== undefined) updatedCleaned.brand = candidatePayload.brand;
    if (answerPatch.product_description !== undefined) {
      updatedCleaned.description = candidatePayload.product_description;
    }

    targetProduct.cleanedData = updatedCleaned;
    if (answerPatch.item_name) targetProduct.title = candidatePayload.item_name;
    if (answerPatch.sku !== undefined) targetProduct.sku = nextSku;
    if (answerPatch.standard_price !== undefined && candidatePayload.standard_price > 0) {
      targetProduct.price = candidatePayload.standard_price;
    }
    if (answerPatch.quantity !== undefined) {
      targetProduct.inventory = answerPatch.quantity;
    }

    const preserveStage = ["submitted", "published"].includes(targetProduct.pipeline?.stage);
    targetProduct.pipeline = {
      ...(targetProduct.pipeline?.toObject?.() || targetProduct.pipeline || {}),
      stage: preserveStage
        ? targetProduct.pipeline.stage
        : readiness.isReady
        ? "ready"
        : "needs_answers",
      message: preserveStage
        ? targetProduct.pipeline.message
        : readiness.isReady
        ? "Ready for Amazon."
        : `${readiness.blockingCount} quick ${
            readiness.blockingCount === 1 ? "detail" : "details"
          } needed`,
      progress: readiness.isReady ? 100 : 90,
      blockingCount: readiness.blockingCount,
      optionalCount: readiness.optionalCount,
      readinessScore: readiness.readinessScore,
      error: null,
      updatedAt: new Date(),
    };
    targetProduct.prepareMeta = {
      ...(targetProduct.prepareMeta?.toObject?.() || targetProduct.prepareMeta || {}),
      manualFields: Array.from(manualFields),
      lastValidatedAt: new Date(),
    };

    await targetProduct.save();
    return nextListing;
  };

  const primaryListing = await applyAnswersToOne(
    product,
    cleaned,
    await loadTarget(product)
  );

  // Safe bulk apply: allowlisted fields only, category checked, no silent overwrite
  let bulkUpdatedCount = 0;
  if (Array.isArray(applyToProductIds) && applyToProductIds.length > 0) {
    const safeOtherIds = Array.from(
      new Set(
        applyToProductIds
          .filter((id) => isValidObjectId(id) && String(id) !== String(product._id))
          .map(String)
      )
    ).slice(0, MAX_BATCH);

    const hasBulkFields = Object.keys(cleaned).some((k) => SAFE_BULK_FIELDS.has(k));

    if (hasBulkFields && safeOtherIds.length > 0) {
      const others = await Product.find({ workspaceId, _id: { $in: safeOtherIds } });
      for (const other of others) {
        const target = await loadTarget(other);
        const patch = buildBulkPatch({
          source: cleaned,
          targetPayload: target.baseCandidate,
          targetProduct: other,
          productType: target.productType,
          force: forceOverwrite === true,
        });
        if (Object.keys(patch).length === 0) continue;

        await applyAnswersToOne(other, patch, target);
        bulkUpdatedCount += 1;
      }
    }
  }

  await recalculateWorkspaceAudit(workspaceId);

  res.status(200).json({
    message:
      bulkUpdatedCount > 0
        ? `Saved and applied shared details to ${bulkUpdatedCount} more product${
            bulkUpdatedCount === 1 ? "" : "s"
          }.`
        : "Saved.",
    bulkUpdatedCount,
    item: formatStudioProductView({ product, listing: primaryListing, amazonStore }),
  });
});

// 6. POST /api/v1/prepare/products/:productId/re-map (retry with live AI for one product)
export const remapSingleProduct = asyncHandler(async (req, res) => {
  const access = await ensureProductAccess(req.params.productId, req, res);
  if (!access) return;

  const { product } = access;
  const workspaceId = product.workspaceId;

  if (!tryAcquireWorkspaceLock(workspaceId, "remap-single")) {
    return res.status(409).json({
      error: "Another preparation task is running. Please wait a moment.",
    });
  }

  try {
    try {
      await aiService.checkAiHealth();
    } catch {
      return res.status(503).json({
        error: "AI enhancement is temporarily offline. Your quick-map details are still saved.",
      });
    }

    const amazonStore = await AmazonStore.findOne({ workspaceId, isActive: true }).lean();
    const engine = RuleEngine.fromRegistry(getRulesDir(), null);

    await runSinglePrepareStages({
      product,
      workspaceId,
      duplicateSkusSet: new Set(),
      amazonStore,
      aiAvailable: true,
      force: true,
      engine,
    });

    const [updatedProduct, updatedListing] = await Promise.all([
      Product.findById(product._id),
      AmazonListing.findOne({ workspaceId, productId: product._id }).lean(),
    ]);

    res.status(200).json({
      message: "Updated with AI mapping.",
      item: formatStudioProductView({
        product: updatedProduct,
        listing: updatedListing,
        amazonStore,
      }),
    });
  } finally {
    releaseWorkspaceLock(workspaceId);
  }
});

// 7. POST /api/v1/prepare/review (works even without Amazon connected)
export const sendToSellerReview = asyncHandler(async (req, res) => {
  const { workspaceId, productIds, note = "" } = req.body || {};

  const workspace = await ensureWorkspaceAccess(workspaceId, req, res);
  if (!workspace) return;

  if (
    productIds !== undefined &&
    (!Array.isArray(productIds) || !productIds.every(isValidObjectId))
  ) {
    return res.status(400).json({ error: "productIds must be an array of valid IDs." });
  }

  const cleanNote = String(note || "").replace(/\s+/g, " ").trim().slice(0, 500);
  const filter = { workspaceId };
  if (Array.isArray(productIds) && productIds.length > 0) {
    filter._id = { $in: productIds.slice(0, MAX_BATCH) };
  } else {
    filter["pipeline.stage"] = { $in: ["ready", "in_review"] };
  }

  const products = await Product.find(filter);
  if (products.length === 0) {
    return res.status(404).json({ error: "No products selected for review." });
  }

  const amazonStore = await AmazonStore.findOne({ workspaceId, isActive: true }).lean();
  const userId = getRequestUserId(req);

  let sentCount = 0;
  let readyCount = 0;

  for (const product of products) {
    const listing = await AmazonListing.findOne({ workspaceId, productId: product._id });
    if (!listing) continue;

    const readiness = evaluateCandidateReadiness({
      candidatePayload: listing.candidatePayload || {},
      sku: listing.sku,
      productType: listing.productType,
      product,
    });

    listing.status = readiness.isReady ? "READY_FOR_REVIEW" : "VALIDATION_FAILED";
    listing.canApprove = readiness.isReady;
    listing.reviewNote = cleanNote;
    listing.reviewRequestedAt = new Date();
    listing.reviewRequestedBy = isValidObjectId(userId) ? userId : null;
    if (amazonStore && !listing.amazonStoreId) {
      listing.amazonStoreId = amazonStore._id;
      listing.marketplaceId = amazonStore.marketplaceId;
    }
    await listing.save();

    product.pipeline = {
      ...(product.pipeline?.toObject?.() || product.pipeline || {}),
      stage: "in_review",
      message: readiness.isReady
        ? "Sent to Seller Review."
        : "Sent to Seller Review with missing details.",
      progress: 100,
      blockingCount: readiness.blockingCount,
      optionalCount: readiness.optionalCount,
      readinessScore: readiness.readinessScore,
      updatedAt: new Date(),
    };
    await product.save();

    sentCount += 1;
    if (readiness.isReady) readyCount += 1;
  }

  if (sentCount === 0) {
    return res.status(400).json({
      error: "Prepare products first before sending them to review.",
    });
  }

  res.status(200).json({
    message: `${sentCount} product${sentCount === 1 ? "" : "s"} sent to Seller Review.`,
    sentCount,
    readyCount,
  });
});

// 8. POST /api/v1/prepare/publish (requires connected Amazon store + 0 blockers)
export const publishReadyListings = asyncHandler(async (req, res) => {
  const { workspaceId, productIds } = req.body || {};

  const workspace = await ensureWorkspaceAccess(workspaceId, req, res);
  if (!workspace) return;

  if (
    productIds !== undefined &&
    (!Array.isArray(productIds) || !productIds.every(isValidObjectId))
  ) {
    return res.status(400).json({ error: "productIds must be an array of valid IDs." });
  }

  const amazonStore = await AmazonStore.findOne({ workspaceId, isActive: true }).lean();
  if (!amazonStore) {
    return res.status(400).json({
      code: "AMAZON_NOT_CONNECTED",
      error: "Connect your Amazon store in Settings before publishing directly.",
    });
  }

  const filter = { workspaceId };
  if (Array.isArray(productIds) && productIds.length > 0) {
    filter._id = { $in: productIds.slice(0, MAX_BATCH) };
  } else {
    filter["pipeline.stage"] = { $in: ["ready", "in_review"] };
  }

  const products = await Product.find(filter);
  if (products.length === 0) {
    return res.status(404).json({ error: "No products selected to publish." });
  }

  const submittedIds = [];
  const blockedProducts = [];

  for (const product of products) {
    const listing = await AmazonListing.findOne({ workspaceId, productId: product._id });
    if (!listing) {
      blockedProducts.push({
        productId: product._id,
        title: product.title,
        reason: "Product has not been prepared yet.",
      });
      continue;
    }

    const readiness = evaluateCandidateReadiness({
      candidatePayload: listing.candidatePayload || {},
      sku: listing.sku,
      productType: listing.productType,
      product,
    });

    if (!readiness.isReady) {
      blockedProducts.push({
        productId: product._id,
        title: product.title,
        missingCount: readiness.blockingCount,
        reason: `${readiness.blockingCount} required detail${
          readiness.blockingCount === 1 ? "" : "s"
        } still missing.`,
      });
      continue;
    }

    listing.amazonStoreId = amazonStore._id;
    listing.marketplaceId = amazonStore.marketplaceId;
    listing.status = "SUBMITTED";
    listing.canApprove = true;
    await listing.save();

    product.pipeline = {
      ...(product.pipeline?.toObject?.() || product.pipeline || {}),
      stage: "submitted",
      message: "Submitted to Amazon Sandbox.",
      progress: 100,
      blockingCount: 0,
      optionalCount: readiness.optionalCount,
      readinessScore: readiness.readinessScore,
      error: null,
      updatedAt: new Date(),
    };
    await product.save();
    submittedIds.push(product._id);
  }

  if (submittedIds.length === 0) {
    return res.status(400).json({
      code: "VALIDATION_INCOMPLETE",
      error: "Complete the required details before publishing.",
      blockedProducts,
    });
  }

  res.status(200).json({
    message:
      blockedProducts.length > 0
        ? `${submittedIds.length} submitted to Amazon Sandbox. ${blockedProducts.length} still need details.`
        : `${submittedIds.length} product${
            submittedIds.length === 1 ? "" : "s"
          } submitted to Amazon Sandbox.`,
    submissionMode: "sandbox_ready",
    submittedCount: submittedIds.length,
    submittedIds,
    blockedProducts,
  });
});