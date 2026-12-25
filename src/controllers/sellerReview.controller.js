import { AmazonListing } from "../models/AmazonListing.js";
import { Product } from "../models/Product.js";
import { ValidationResult } from "../models/ValidationResult.js";
import { SellerReview } from "../models/SellerReview.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import {
  ensureWorkspaceAccess,
  isValidObjectId,
} from "../utils/workspaceAccess.js";
import {
  MARKETPLACE_CONFIG,
  getFieldMeta,
  getProductTypeLabel,
  normalizePayloadAliases,
  resolveCanonicalProductType,
  sanitizeValidationEdits,
  validateCandidatePayload,
} from "../services/validationService.js";
import {
  buildApprovalSummary,
  buildReviewScreenPayload,
  getOriginalShopifyValue,
} from "../services/sellerReviewService.js";

const LOCKED_SUBMITTED_STATUSES = new Set(["LISTED", "PUBLISHED"]);

const resolveActorRole = (workspace, req) => {
  const userId = String(req.user?._id || req.user?.id || "").trim();
  if (!userId) return null;

  if (workspace) {
    const ownerRef =
      workspace.ownerId ??
      workspace.userId ??
      workspace.owner ??
      workspace.createdBy;
    if (ownerRef && String(ownerRef) === userId) return "admin";

    if (Array.isArray(workspace.members)) {
      const member = workspace.members.find(
        (m) => String(m?.userId || m?.user?._id || m?.user || m) === userId
      );
      if (member && member.role) {
        return member.role === "admin" ? "admin" : "member";
      }
    }
  }

  return req.workspaceRole === "admin"
    ? "admin"
    : req.workspaceRole === "member"
      ? "member"
      : null;
};

const computeProductVersion = async (listingId) => {
  const validationCount = await ValidationResult.countDocuments({ listingId });
  const minor = Math.max(0, validationCount - 1);
  return `v1.${minor}`;
};

const safeCloneCorrection = (corr) =>
  corr?.toObject ? corr.toObject() : { ...corr };

async function computeQueueCounts(workspaceId) {
  const [
    ready,
    needsFix,
    approved,
    rejected,
    pendingValidationCount,
  ] = await Promise.all([
    AmazonListing.countDocuments({ workspaceId, status: "READY_FOR_REVIEW" }),
    AmazonListing.countDocuments({ workspaceId, status: "VALIDATION_FAILED" }),
    AmazonListing.countDocuments({ workspaceId, status: "APPROVED" }),
    AmazonListing.countDocuments({ workspaceId, status: "REJECTED" }),
    AmazonListing.countDocuments({ workspaceId, status: "TRANSFORMED" }),
  ]);

  return {
    counts: {
      pending: ready + needsFix,
      ready,
      needsFix,
      approved,
      rejected,
    },
    pendingValidationCount,
  };
}

function formatQueueItem(listingDoc) {
  const item = listingDoc?.toObject ? listingDoc.toObject() : { ...listingDoc };
  const product =
    item.productId && typeof item.productId === "object" && item.productId._id
      ? item.productId
      : null;
  const payload = item.candidatePayload || {};
  const market =
    MARKETPLACE_CONFIG[item.marketplaceId] || MARKETPLACE_CONFIG.ATVPDKIKX0DER;
  const canonicalType = resolveCanonicalProductType(item.productType);
  const report =
    item.latestValidationId && typeof item.latestValidationId === "object"
      ? item.latestValidationId
      : null;

  const title =
    payload.item_name ||
    product?.cleanedData?.title ||
    product?.title ||
    item.sku ||
    "Untitled Product";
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

  return {
    _id: item._id,
    listingId: item._id,
    productId: product?._id || item.productId,
    sku: item.sku || "",
    title,
    imageUrl,
    price,
    currency: payload.currency || market.currency,
    productType: canonicalType,
    productTypeLabel: getProductTypeLabel(canonicalType),
    marketplaceId: item.marketplaceId || "ATVPDKIKX0DER",
    marketplaceName: market.name,
    status: item.status,
    canApprove:
      item.canApprove === true && item.status === "READY_FOR_REVIEW",
    blockingErrorCount: report?.blockingErrorCount ?? 0,
    warningCount: report?.warningCount ?? 0,
    validatedAt: report?.validatedAt || null,
    updatedAt: item.updatedAt,
    createdAt: item.createdAt,
  };
}

// 1. GET /api/v1/review/queue
export const getReviewQueue = asyncHandler(async (req, res) => {
  const { workspaceId, status } = req.query;

  const workspace = await ensureWorkspaceAccess(workspaceId, req, res);
  if (!workspace) return;

  const allowedStatuses = [
    "READY_FOR_REVIEW",
    "VALIDATION_FAILED",
    "APPROVED",
    "REJECTED",
  ];
  const filter = {
    workspaceId,
    status:
      status && allowedStatuses.includes(status)
        ? status
        : { $in: ["READY_FOR_REVIEW", "VALIDATION_FAILED"] },
  };

  const [rawListings, stats] = await Promise.all([
    AmazonListing.find(filter)
      .populate("productId", "title sku imageUrl price inventory cleanedData")
      .populate(
        "latestValidationId",
        "isValid blockingErrorCount warningCount validatedAt"
      )
      .sort({ updatedAt: -1 }),
    computeQueueCounts(workspaceId),
  ]);

  const queue = rawListings
    .filter((l) => l.productId !== null || l.candidatePayload?.item_name)
    .map(formatQueueItem)
    .sort((a, b) => {
      const order = {
        READY_FOR_REVIEW: 0,
        VALIDATION_FAILED: 1,
        APPROVED: 2,
        REJECTED: 3,
      };
      const diff = (order[a.status] ?? 4) - (order[b.status] ?? 4);
      if (diff !== 0) return diff;
      return new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0);
    });

  res.status(200).json({
    total: queue.length,
    approvedTotal: stats.counts.approved,
    counts: stats.counts,
    pendingValidationCount: stats.pendingValidationCount,
    queue,
  });
});

// 2. GET /api/v1/review/listings/:listingId
export const getListingReviewDetails = asyncHandler(async (req, res) => {
  const { listingId } = req.params;

  if (!isValidObjectId(listingId)) {
    return res.status(400).json({ error: "A valid listing ID is required." });
  }

  const listing = await AmazonListing.findById(listingId).populate(
    "latestValidationId"
  );
  if (!listing) {
    return res.status(404).json({ error: "Amazon listing not found." });
  }

  const workspace = await ensureWorkspaceAccess(listing.workspaceId, req, res);
  if (!workspace) return;

  const [product, reviewDoc, productVersion] = await Promise.all([
    Product.findOne({ _id: listing.productId, workspaceId: listing.workspaceId }),
    SellerReview.findOne({ listingId }).sort({ updatedAt: -1, createdAt: -1 }),
    computeProductVersion(listingId),
  ]);

  const reviewPayload = buildReviewScreenPayload({
    listing,
    product,
    validationReport: listing.latestValidationId,
    reviewDoc: reviewDoc || { productVersion },
  });
  reviewPayload.productVersion = productVersion;

  res.status(200).json(reviewPayload);
});

// 3. PATCH /api/v1/review/listings/:listingId/edit (single field OR batch edits)
export const saveSellerFieldEdit = asyncHandler(async (req, res) => {
  const { listingId } = req.params;
  const { field, newValue, label, edits } = req.body || {};

  if (!isValidObjectId(listingId)) {
    return res.status(400).json({ error: "A valid listing ID is required." });
  }

  const incomingEdits = Array.isArray(edits)
    ? edits
    : field !== undefined && newValue !== undefined
    ? [{ field, newValue, label }]
    : [];

  if (incomingEdits.length === 0) {
    return res.status(400).json({
      error: "Provide either 'field' & 'newValue' or a non-empty 'edits' array.",
    });
  }

  const listing = await AmazonListing.findById(listingId);
  if (!listing) {
    return res.status(404).json({ error: "Amazon listing not found." });
  }

  const workspace = await ensureWorkspaceAccess(listing.workspaceId, req, res);
  if (!workspace) return;

  const actorRole = resolveActorRole(workspace, req);

  if (LOCKED_SUBMITTED_STATUSES.has(String(listing.status || "").toUpperCase())) {
    return res.status(409).json({
      error:
        "This listing has already been submitted to Amazon and cannot be edited here.",
    });
  }

  const marketplaceId = listing.marketplaceId || "ATVPDKIKX0DER";
  const nonEmptyToSanitize = {};
  const clearedFields = [];

  for (const item of incomingEdits) {
    if (!item || typeof item.field !== "string" || !item.field.trim()) continue;
    const key = item.field.trim();
    const raw = item.newValue;

    const isBlank =
      raw === "" ||
      raw === null ||
      (Array.isArray(raw) && raw.filter((v) => String(v || "").trim()).length === 0);

    if (isBlank && key !== "sku") {
      // Allow clearing fields (numbers become "" instead of 0) so validation locks Approve cleanly
      clearedFields.push(key);
    } else {
      nonEmptyToSanitize[key] = raw;
    }
  }

  const { cleaned, fieldErrors } = sanitizeValidationEdits(
    nonEmptyToSanitize,
    marketplaceId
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

  // Find active IN_REVIEW draft, or carry forward corrections if listing was APPROVED/REJECTED
  let reviewDoc = await SellerReview.findOne({
    listingId,
    approvalStatus: "IN_REVIEW",
  });

  const currentVersion = await computeProductVersion(listingId);

  if (!reviewDoc) {
    const previousDoc = await SellerReview.findOne({ listingId }).sort({
      updatedAt: -1,
      createdAt: -1,
    });
    reviewDoc = new SellerReview({
      workspaceId: listing.workspaceId,
      listingId: listing._id,
      corrections: Array.isArray(previousDoc?.corrections)
        ? previousDoc.corrections.map(safeCloneCorrection)
        : [],
      decision: "PENDING",
      approvalStatus: "IN_REVIEW",
      productVersion: currentVersion,
    });
  } else {
    reviewDoc.decision = "PENDING";
    reviewDoc.approvalStatus = "IN_REVIEW";
  }

  const prevPayload = normalizePayloadAliases(
    listing.candidatePayload || {},
    marketplaceId
  );
  const nextPayload = { ...prevPayload };
  const manualFieldKeys = new Set();

  const recordCorrection = (corrField, finalVal, customLabel) => {
    const meta = getFieldMeta(corrField);
    const existingIdx = reviewDoc.corrections.findIndex(
      (c) => c.field === corrField
    );
    const shopifyVal =
      existingIdx >= 0
        ? reviewDoc.corrections[existingIdx].shopifyValue
        : getOriginalShopifyValue(product, corrField);
    const aiVal =
      existingIdx >= 0
        ? reviewDoc.corrections[existingIdx].aiSuggestedValue
        : corrField === "sku"
        ? listing.sku ?? null
        : prevPayload[corrField] ?? null;

    const record = {
      field: corrField,
      label: customLabel || meta.label,
      shopifyValue: shopifyVal,
      aiSuggestedValue: aiVal,
      sellerCorrectedValue: finalVal,
      editedBy: req.user._id,
      editedByRole: actorRole,
      editedAt: new Date(),
    };

    if (existingIdx >= 0) {
      reviewDoc.corrections[existingIdx] = record;
    } else {
      reviewDoc.corrections.push(record);
    }
    manualFieldKeys.add(corrField);
  };

  // Apply cleared fields
  for (const key of clearedFields) {
    const clearedVal = key === "bullet_points" ? [] : "";
    nextPayload[key] = clearedVal;
    const matchEdit = incomingEdits.find((e) => e.field === key);
    recordCorrection(key, clearedVal, matchEdit?.label);
  }

  // Apply sanitized updates
  for (const [key, val] of Object.entries(cleaned)) {
    const matchEdit = incomingEdits.find((e) => e.field === key);
    if (key === "sku") {
      recordCorrection("sku", val, matchEdit?.label);
      listing.sku = val;
      continue;
    }
    nextPayload[key] = val;
    if (key === "is_batteries_required") continue;
    recordCorrection(key, val, matchEdit?.label);
  }

  listing.candidatePayload = normalizePayloadAliases(nextPayload, marketplaceId);
  listing.productType = resolveCanonicalProductType(listing.productType);
  listing.markModified("candidatePayload");

  // Auto re-validate after seller edits (FR-REV-006)
  const evalReport = await validateCandidatePayload({
    candidatePayload: listing.candidatePayload,
    sku: listing.sku || "",
    productType: listing.productType,
    marketplaceId,
    aiConfidenceScores: listing.aiConfidenceScores,
    checkAmazonApi: false,
  });

  const savedValidation = await ValidationResult.create({
    listingId: listing._id,
    workspaceId: listing.workspaceId,
    ...evalReport,
    triggeredBy: "SELLER_EDIT",
  });

  listing.status = evalReport.statusOutcome;
  listing.canApprove = evalReport.isValid;
  listing.latestValidationId = savedValidation._id;
  await listing.save();

  const updatedVersion = await computeProductVersion(listingId);
  reviewDoc.productVersion = updatedVersion;
  await reviewDoc.save();

  // Persist manual fields so future re-transforms don't overwrite seller fixes
  if (product && manualFieldKeys.size > 0) {
    const productUpdate = {
      $addToSet: {
        "prepareMeta.manualFields": { $each: Array.from(manualFieldKeys) },
      },
    };
    if (manualFieldKeys.has("sku")) {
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

  const updatedReviewScreen = buildReviewScreenPayload({
    listing,
    product,
    validationReport: savedValidation,
    reviewDoc,
  });
  updatedReviewScreen.productVersion = updatedVersion;

  const stats = await computeQueueCounts(listing.workspaceId);

  res.status(200).json({
    message: evalReport.isValid
      ? "Changes saved and verified. This listing is ready to approve."
      : `Changes saved, but ${evalReport.blockingErrorCount} item${
          evalReport.blockingErrorCount === 1 ? "" : "s"
        } still need attention before approval.`,
    review: updatedReviewScreen,
    validationResult: {
      isValid: evalReport.isValid,
      blockingErrorCount: evalReport.blockingErrorCount,
      warningCount: evalReport.warningCount,
    },
    counts: stats.counts,
  });
});

// 4. GET /api/v1/review/listings/:listingId/summary
export const getPreApprovalSummary = asyncHandler(async (req, res) => {
  const { listingId } = req.params;

  if (!isValidObjectId(listingId)) {
    return res.status(400).json({ error: "A valid listing ID is required." });
  }

  const listing = await AmazonListing.findById(listingId).populate(
    "latestValidationId"
  );
  if (!listing) {
    return res.status(404).json({ error: "Amazon listing not found." });
  }

  const workspace = await ensureWorkspaceAccess(listing.workspaceId, req, res);
  if (!workspace) return;

  const [product, reviewDoc, productVersion] = await Promise.all([
    Product.findOne({ _id: listing.productId, workspaceId: listing.workspaceId }),
    SellerReview.findOne({ listingId }).sort({ updatedAt: -1, createdAt: -1 }),
    computeProductVersion(listingId),
  ]);

  const summary = buildApprovalSummary({
    listing,
    product,
    reviewDoc: reviewDoc || { productVersion },
  });
  summary.productVersion = productVersion;
  summary.blockingErrorCount = listing.latestValidationId?.blockingErrorCount ?? 0;

  res.status(200).json(summary);
});

// 5. POST /api/v1/review/listings/:listingId/decision
export const submitSellerDecision = asyncHandler(async (req, res) => {
  const { listingId } = req.params;
  const { decision, rejectionReason } = req.body || {};

  if (!isValidObjectId(listingId)) {
    return res.status(400).json({ error: "A valid listing ID is required." });
  }

  if (!["APPROVED", "REJECTED"].includes(decision)) {
    return res
      .status(400)
      .json({ error: "Decision must be either 'APPROVED' or 'REJECTED'." });
  }

  const listing = await AmazonListing.findById(listingId).populate(
    "latestValidationId"
  );
  if (!listing) {
    return res.status(404).json({ error: "Amazon listing not found." });
  }

  const workspace = await ensureWorkspaceAccess(listing.workspaceId, req, res);
  if (!workspace) return;

  const actorRole = resolveActorRole(workspace, req);

  if (LOCKED_SUBMITTED_STATUSES.has(String(listing.status || "").toUpperCase())) {
    return res.status(409).json({
      error: "This listing has already been submitted to Amazon.",
    });
  }

  // Block approval if listing has never passed validation or still has blocking errors
  if (decision === "APPROVED") {
    const report = listing.latestValidationId;
    const hasBlockingErrors =
      !report ||
      !listing.canApprove ||
      listing.status !== "READY_FOR_REVIEW" ||
      !report.isValid ||
      report.blockingErrorCount > 0;

    if (hasBlockingErrors) {
      return res.status(403).json({
        error:
          "Approval is blocked until all required checks pass on this listing.",
        status: listing.status,
        blockingErrorCount: report?.blockingErrorCount || 1,
      });
    }
  }

  const [product, productVersion] = await Promise.all([
    Product.findOne({ _id: listing.productId, workspaceId: listing.workspaceId }),
    computeProductVersion(listingId),
  ]);

  let reviewDoc = await SellerReview.findOne({
    listingId,
    approvalStatus: "IN_REVIEW",
  });

  if (!reviewDoc) {
    const previousDoc = await SellerReview.findOne({ listingId }).sort({
      updatedAt: -1,
      createdAt: -1,
    });
    reviewDoc = new SellerReview({
      workspaceId: listing.workspaceId,
      listingId: listing._id,
      corrections: Array.isArray(previousDoc?.corrections)
        ? previousDoc.corrections.map(safeCloneCorrection)
        : [],
    });
  }

  const finalSummary = buildApprovalSummary({ listing, product, reviewDoc });
  finalSummary.productVersion = productVersion;

  reviewDoc.decision = decision;
  reviewDoc.approvalStatus = decision;
  reviewDoc.reviewedBy = req.user._id;
  reviewDoc.reviewedByRole = actorRole;
  reviewDoc.reviewedAt = new Date();
  reviewDoc.productVersion = productVersion;
  reviewDoc.finalSummarySnapshot = finalSummary;

  if (decision === "REJECTED") {
    reviewDoc.rejectionReason =
      String(rejectionReason || "").trim() ||
      "Held back by seller during review.";
  }

  await reviewDoc.save();

  listing.status = decision === "APPROVED" ? "APPROVED" : "REJECTED";
  if (decision === "REJECTED") {
    listing.canApprove = false;
  }
  await listing.save();

  const updatedReviewScreen = buildReviewScreenPayload({
    listing,
    product,
    validationReport: listing.latestValidationId,
    reviewDoc,
  });
  updatedReviewScreen.productVersion = productVersion;

  const stats = await computeQueueCounts(listing.workspaceId);

  res.status(200).json({
    message:
      decision === "APPROVED"
        ? "Approved and ready to publish on Amazon!"
        : "Listing rejected and held back from publishing.",
    reviewAudit: {
      reviewId: reviewDoc._id,
      listingId: listing._id,
      decision: reviewDoc.decision,
      approvedBy: req.user._id,
      approvedByRole: actorRole,
      reviewedAt: reviewDoc.reviewedAt,
      productVersion: reviewDoc.productVersion,
    },
    review: updatedReviewScreen,
    counts: stats.counts,
    listing,
  });
});