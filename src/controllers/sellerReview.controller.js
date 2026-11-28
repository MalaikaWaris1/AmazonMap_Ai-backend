// import { AmazonListing } from "../models/AmazonListing.js";
// import { Product } from "../models/Product.js";
// import { ValidationResult } from "../models/ValidationResult.js";
// import { SellerReview } from "../models/SellerReview.js";
// import { asyncHandler } from "../utils/asyncHandler.js";
// import { validateCandidatePayload } from "../services/validationService.js";
// import {
//     buildReviewScreenPayload,
//     buildApprovalSummary,
//     getOriginalShopifyValue,
// } from "../services/sellerReviewService.js";

// // Helper: Calculate current product version from validation/review history
// const computeProductVersion = async (listingId) => {
//     const validationCount = await ValidationResult.countDocuments({ listingId });
//     const minor = Math.max(0, validationCount - 1);
//     return `v1.${minor}`;
// };

// // 1. GET SELLER REVIEW QUEUE (Listings ready for review or needing seller input)
// export const getReviewQueue = asyncHandler(async (req, res) => {
//     const { workspaceId, status } = req.query;

//     if (!workspaceId) {
//         return res.status(400).json({ error: "Workspace ID is required." });
//     }

//     const allowedStatuses = ["READY_FOR_REVIEW", "VALIDATION_FAILED", "APPROVED", "REJECTED"];
//     const filter = {
//         workspaceId,
//         status: status && allowedStatuses.includes(status)
//             ? status
//             : { $in: ["READY_FOR_REVIEW", "VALIDATION_FAILED"] },
//     };

//     const listings = await AmazonListing.find(filter)
//         .populate("productId", "title sku imageUrl price")
//         .populate("latestValidationId", "isValid blockingErrorCount warningCount validatedAt")
//         .sort({ updatedAt: -1 });

//     res.status(200).json({
//         total: listings.length,
//         queue: listings,
//     });
// });

// // 2. GET SINGLE LISTING REVIEW SCREEN DATA (FR-REV-001 through FR-REV-004)
// export const getListingReviewDetails = asyncHandler(async (req, res) => {
//     const { listingId } = req.params;

//     const listing = await AmazonListing.findById(listingId).populate("latestValidationId");
//     if (!listing) {
//         return res.status(404).json({ error: "Amazon listing not found." });
//     }

//     const product = await Product.findById(listing.productId);
//     const reviewDoc = await SellerReview.findOne({ listingId }).sort({ createdAt: -1 });
//     const productVersion = await computeProductVersion(listingId);

//     const reviewPayload = buildReviewScreenPayload({
//         listing,
//         product,
//         validationReport: listing.latestValidationId,
//         reviewDoc: reviewDoc || { productVersion },
//     });

//     reviewPayload.productVersion = productVersion;

//     res.status(200).json(reviewPayload);
// });

// // 3. SAVE SELLER EDIT SEPARATELY & AUTO RE-VALIDATE (FR-REV-005 & FR-REV-006)
// export const saveSellerFieldEdit = asyncHandler(async (req, res) => {
//     const { listingId } = req.params;
//     const { field, newValue, label } = req.body;

//     if (!field || newValue === undefined) {
//         return res.status(400).json({ error: "Both 'field' and 'newValue' are required." });
//     }

//     const listing = await AmazonListing.findById(listingId);
//     if (!listing) {
//         return res.status(404).json({ error: "Amazon listing not found." });
//     }

//     const product = await Product.findById(listing.productId);

//     // Find or create active SellerReview draft document
//     let reviewDoc = await SellerReview.findOne({
//         listingId,
//         approvalStatus: "IN_REVIEW",
//     });

//     const currentVersion = await computeProductVersion(listingId);

//     if (!reviewDoc) {
//         reviewDoc = new SellerReview({
//             workspaceId: listing.workspaceId,
//             listingId: listing._id,
//             corrections: [],
//             decision: "PENDING",
//             approvalStatus: "IN_REVIEW",
//             productVersion: currentVersion,
//         });
//     }

//     // FR-REV-005: Preserve Shopify original value & AI suggestion separately from seller edit
//     const existingCorrIndex = reviewDoc.corrections.findIndex((c) => c.field === field);
//     const shopifyVal =
//         existingCorrIndex >= 0
//             ? reviewDoc.corrections[existingCorrIndex].shopifyValue
//             : getOriginalShopifyValue(product, field);

//     const aiVal =
//         existingCorrIndex >= 0
//             ? reviewDoc.corrections[existingCorrIndex].aiSuggestedValue
//             : listing.candidatePayload?.[field] ?? null;

//     const correctionRecord = {
//         field,
//         label: label || field.replace(/_/g, " "),
//         shopifyValue: shopifyVal,
//         aiSuggestedValue: aiVal,
//         sellerCorrectedValue: newValue,
//         editedBy: req.user._id,
//         editedAt: new Date(),
//     };

//     if (existingCorrIndex >= 0) {
//         reviewDoc.corrections[existingCorrIndex] = correctionRecord;
//     } else {
//         reviewDoc.corrections.push(correctionRecord);
//     }

//     // Update effective candidatePayload for validation & submission
//     listing.candidatePayload = {
//         ...listing.candidatePayload,
//         [field]: newValue,
//     };
//     listing.markModified("candidatePayload");

//     // FR-REV-006: Re-validate automatically after seller edit
//     const evalReport = await validateCandidatePayload({
//         candidatePayload: listing.candidatePayload,
//         productType: listing.productType,
//         marketplaceId: listing.marketplaceId,
//         aiConfidenceScores: listing.aiConfidenceScores,
//         checkAmazonApi: false,
//     });

//     const savedValidation = await ValidationResult.create({
//         listingId: listing._id,
//         workspaceId: listing.workspaceId,
//         ...evalReport,
//         triggeredBy: "SELLER_EDIT",
//     });

//     // Update listing state & lock/unlock Approve button based on blocking errors
//     listing.status = evalReport.statusOutcome;
//     listing.canApprove = evalReport.isValid;
//     listing.latestValidationId = savedValidation._id;
//     await listing.save();

//     const updatedVersion = await computeProductVersion(listingId);
//     reviewDoc.productVersion = updatedVersion;
//     await reviewDoc.save();

//     const updatedReviewScreen = buildReviewScreenPayload({
//         listing,
//         product,
//         validationReport: savedValidation,
//         reviewDoc,
//     });
//     updatedReviewScreen.productVersion = updatedVersion;

//     res.status(200).json({
//         message: evalReport.isValid
//             ? "Edit saved and validated. Listing is ready for approval."
//             : `Edit saved, but ${evalReport.blockingErrorCount} blocking error(s) still prevent approval.`,
//         review: updatedReviewScreen,
//     });
// });

// // 4. GET FINAL SUMMARY BEFORE SELLER CONFIRMS APPROVAL (FR-REV-008)
// export const getPreApprovalSummary = asyncHandler(async (req, res) => {
//     const { listingId } = req.params;

//     const listing = await AmazonListing.findById(listingId);
//     if (!listing) {
//         return res.status(404).json({ error: "Amazon listing not found." });
//     }

//     const product = await Product.findById(listing.productId);
//     const reviewDoc = await SellerReview.findOne({ listingId }).sort({ createdAt: -1 });
//     const productVersion = await computeProductVersion(listingId);

//     const summary = buildApprovalSummary({
//         listing,
//         product,
//         reviewDoc: reviewDoc || { productVersion },
//     });
//     summary.productVersion = productVersion;

//     res.status(200).json(summary);
// });

// // 5. EXPLICIT SELLER APPROVAL OR REJECTION (FR-REV-007 & AMZ-REV-01)
// export const submitSellerDecision = asyncHandler(async (req, res) => {
//     const { listingId } = req.params;
//     const { decision, rejectionReason } = req.body; // "APPROVED" or "REJECTED"

//     if (!["APPROVED", "REJECTED"].includes(decision)) {
//         return res.status(400).json({ error: "Decision must be either 'APPROVED' or 'REJECTED'." });
//     }

//     const listing = await AmazonListing.findById(listingId).populate("latestValidationId");
//     if (!listing) {
//         return res.status(404).json({ error: "Amazon listing not found." });
//     }

//     // FR-REV-006 & AMZ-REV-01 Pre-condition check: Block approval if blocking errors remain
//     if (decision === "APPROVED") {
//         const hasBlockingErrors =
//             !listing.canApprove ||
//             listing.status !== "READY_FOR_REVIEW" ||
//             (listing.latestValidationId && listing.latestValidationId.blockingErrorCount > 0);

//         if (hasBlockingErrors) {
//             return res.status(403).json({
//                 error: "Approval is blocked because this listing still has unresolved validation errors.",
//                 status: listing.status,
//                 blockingErrorCount: listing.latestValidationId?.blockingErrorCount || 1,
//             });
//         }
//     }

//     const product = await Product.findById(listing.productId);
//     const productVersion = await computeProductVersion(listingId);

//     let reviewDoc = await SellerReview.findOne({
//         listingId,
//         approvalStatus: "IN_REVIEW",
//     });

//     if (!reviewDoc) {
//         reviewDoc = new SellerReview({
//             workspaceId: listing.workspaceId,
//             listingId: listing._id,
//             corrections: [],
//         });
//     }

//     // FR-REV-008: Capture final summary snapshot at time of approval
//     const finalSummary = buildApprovalSummary({ listing, product, reviewDoc });
//     finalSummary.productVersion = productVersion;

//     // FR-REV-007: Record explicit approver, timestamp, and product version
//     reviewDoc.decision = decision;
//     reviewDoc.approvalStatus = decision;
//     reviewDoc.reviewedBy = req.user._id;
//     reviewDoc.reviewedAt = new Date();
//     reviewDoc.productVersion = productVersion;
//     reviewDoc.finalSummarySnapshot = finalSummary;

//     if (decision === "REJECTED") {
//         reviewDoc.rejectionReason = rejectionReason || "Rejected by seller during review.";
//     }

//     await reviewDoc.save();

//     // Post-condition (AMZ-REV-01): Release product for Amazon submission or mark rejected
//     listing.status = decision === "APPROVED" ? "APPROVED" : "REJECTED";
//     await listing.save();

//     res.status(200).json({
//         message:
//             decision === "APPROVED"
//                 ? "Listing explicitly approved and released for Amazon submission."
//                 : "Listing rejected and held from submission.",
//         reviewAudit: {
//             reviewId: reviewDoc._id,
//             listingId: listing._id,
//             decision: reviewDoc.decision,
//             approvedBy: req.user._id,
//             reviewedAt: reviewDoc.reviewedAt,
//             productVersion: reviewDoc.productVersion,
//         },
//         listing,
//     });
// });

import { AmazonListing } from "../models/AmazonListing.js";
import { Product } from "../models/Product.js";
import { ValidationResult } from "../models/ValidationResult.js";
import { SellerReview } from "../models/SellerReview.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { validateCandidatePayload } from "../services/validationService.js";
import {
  buildReviewScreenPayload,
  buildApprovalSummary,
  getOriginalShopifyValue,
} from "../services/sellerReviewService.js";

// Helper: Calculate current product version from validation/review history
const computeProductVersion = async (listingId) => {
  const validationCount = await ValidationResult.countDocuments({ listingId });
  const minor = Math.max(0, validationCount - 1);
  return `v1.${minor}`;
};

// 1. GET SELLER REVIEW QUEUE (Listings ready for review or needing seller input)
export const getReviewQueue = asyncHandler(async (req, res) => {
  const { workspaceId, status } = req.query;

  if (!workspaceId) {
    return res.status(400).json({ error: "Workspace ID is required." });
  }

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

  const listings = await AmazonListing.find(filter)
    .populate("productId", "title sku imageUrl price")
    .populate(
      "latestValidationId",
      "isValid blockingErrorCount warningCount validatedAt"
    )
    .sort({ updatedAt: -1 });

  res.status(200).json({
    total: listings.length,
    queue: listings,
  });
});

// 2. GET SINGLE LISTING REVIEW SCREEN DATA (FR-REV-001 through FR-REV-004)
export const getListingReviewDetails = asyncHandler(async (req, res) => {
  const { listingId } = req.params;

  const listing = await AmazonListing.findById(listingId).populate(
    "latestValidationId"
  );
  if (!listing) {
    return res.status(404).json({ error: "Amazon listing not found." });
  }

  const product = await Product.findById(listing.productId);
  const reviewDoc = await SellerReview.findOne({ listingId }).sort({
    createdAt: -1,
  });
  const productVersion = await computeProductVersion(listingId);

  const reviewPayload = buildReviewScreenPayload({
    listing,
    product,
    validationReport: listing.latestValidationId,
    reviewDoc: reviewDoc || { productVersion },
  });

  reviewPayload.productVersion = productVersion;

  res.status(200).json(reviewPayload);
});

// 3. SAVE SELLER EDIT SEPARATELY & AUTO RE-VALIDATE (FR-REV-005 & FR-REV-006)
export const saveSellerFieldEdit = asyncHandler(async (req, res) => {
  const { listingId } = req.params;
  const { field, newValue, label } = req.body;

  if (!field || newValue === undefined) {
    return res
      .status(400)
      .json({ error: "Both 'field' and 'newValue' are required." });
  }

  const sanitizedValue =
    typeof newValue === "string" ? newValue.trim() : newValue;

  const listing = await AmazonListing.findById(listingId);
  if (!listing) {
    return res.status(404).json({ error: "Amazon listing not found." });
  }

  const product = await Product.findById(listing.productId);
  const currentVersion = await computeProductVersion(listingId);

  // Find active IN_REVIEW draft, or carry forward corrections from prior review cycle
  let reviewDoc = await SellerReview.findOne({
    listingId,
    approvalStatus: "IN_REVIEW",
  });

  if (!reviewDoc) {
    const previousDoc = await SellerReview.findOne({ listingId }).sort({
      createdAt: -1,
    });
    reviewDoc = new SellerReview({
      workspaceId: listing.workspaceId,
      listingId: listing._id,
      corrections: previousDoc?.corrections
        ? previousDoc.corrections.map((c) => ({ ...c.toObject() }))
        : [],
      decision: "PENDING",
      approvalStatus: "IN_REVIEW",
      productVersion: currentVersion,
    });
  }

  // FR-REV-005: Preserve Shopify original value & AI suggestion separately from seller edit
  const existingCorrIndex = reviewDoc.corrections.findIndex(
    (c) => c.field === field
  );
  const shopifyVal =
    existingCorrIndex >= 0
      ? reviewDoc.corrections[existingCorrIndex].shopifyValue
      : getOriginalShopifyValue(product, field);

  const aiVal =
    existingCorrIndex >= 0
      ? reviewDoc.corrections[existingCorrIndex].aiSuggestedValue
      : listing.candidatePayload?.[field] ?? null;

  const correctionRecord = {
    field,
    label: label || field.replace(/_/g, " "),
    shopifyValue: shopifyVal,
    aiSuggestedValue: aiVal,
    sellerCorrectedValue: sanitizedValue,
    editedBy: req.user._id,
    editedAt: new Date(),
  };

  if (existingCorrIndex >= 0) {
    reviewDoc.corrections[existingCorrIndex] = correctionRecord;
  } else {
    reviewDoc.corrections.push(correctionRecord);
  }

  // Update effective candidatePayload for validation & submission
  listing.candidatePayload = {
    ...listing.candidatePayload,
    [field]: sanitizedValue,
  };
  listing.markModified("candidatePayload");

  // FR-REV-006: Re-validate automatically after seller edit
  const evalReport = await validateCandidatePayload({
    candidatePayload: listing.candidatePayload,
    productType: listing.productType,
    marketplaceId: listing.marketplaceId,
    aiConfidenceScores: listing.aiConfidenceScores,
    checkAmazonApi: false,
  });

  const savedValidation = await ValidationResult.create({
    listingId: listing._id,
    workspaceId: listing.workspaceId,
    ...evalReport,
    triggeredBy: "SELLER_EDIT",
  });

  // Update listing state & lock/unlock Approve button based on blocking errors
  listing.status = evalReport.statusOutcome;
  listing.canApprove = evalReport.isValid;
  listing.latestValidationId = savedValidation._id;
  await listing.save();

  const updatedVersion = await computeProductVersion(listingId);
  reviewDoc.productVersion = updatedVersion;
  await reviewDoc.save();

  const updatedReviewScreen = buildReviewScreenPayload({
    listing,
    product,
    validationReport: savedValidation,
    reviewDoc,
  });
  updatedReviewScreen.productVersion = updatedVersion;

  res.status(200).json({
    message: evalReport.isValid
      ? "Edit saved and validated. Listing is ready for approval."
      : `Edit saved, but ${evalReport.blockingErrorCount} blocking error(s) still prevent approval.`,
    review: updatedReviewScreen,
  });
});

// 4. GET FINAL SUMMARY BEFORE SELLER CONFIRMS APPROVAL (FR-REV-008)
export const getPreApprovalSummary = asyncHandler(async (req, res) => {
  const { listingId } = req.params;

  const listing = await AmazonListing.findById(listingId);
  if (!listing) {
    return res.status(404).json({ error: "Amazon listing not found." });
  }

  const product = await Product.findById(listing.productId);
  const reviewDoc = await SellerReview.findOne({ listingId }).sort({
    createdAt: -1,
  });
  const productVersion = await computeProductVersion(listingId);

  const summary = buildApprovalSummary({
    listing,
    product,
    reviewDoc: reviewDoc || { productVersion },
  });
  summary.productVersion = productVersion;

  res.status(200).json(summary);
});

// 5. EXPLICIT SELLER APPROVAL OR REJECTION (FR-REV-007 & AMZ-REV-01)
export const submitSellerDecision = asyncHandler(async (req, res) => {
  const { listingId } = req.params;
  const { decision, rejectionReason } = req.body; // "APPROVED" or "REJECTED"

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

  // FR-REV-006 & AMZ-REV-01 Pre-condition check: Block approval if blocking errors remain
  if (decision === "APPROVED") {
    const hasBlockingErrors =
      !listing.canApprove ||
      listing.status !== "READY_FOR_REVIEW" ||
      (listing.latestValidationId &&
        listing.latestValidationId.blockingErrorCount > 0);

    if (hasBlockingErrors) {
      return res.status(403).json({
        error:
          "Approval is blocked because this listing still has unresolved validation errors.",
        status: listing.status,
        blockingErrorCount:
          listing.latestValidationId?.blockingErrorCount || 1,
      });
    }
  }

  const product = await Product.findById(listing.productId);
  const productVersion = await computeProductVersion(listingId);

  let reviewDoc = await SellerReview.findOne({
    listingId,
    approvalStatus: "IN_REVIEW",
  });

  if (!reviewDoc) {
    const previousDoc = await SellerReview.findOne({ listingId }).sort({
      createdAt: -1,
    });
    reviewDoc = new SellerReview({
      workspaceId: listing.workspaceId,
      listingId: listing._id,
      corrections: previousDoc?.corrections
        ? previousDoc.corrections.map((c) => ({ ...c.toObject() }))
        : [],
    });
  }

  // FR-REV-008: Capture final summary snapshot at time of approval
  const finalSummary = buildApprovalSummary({ listing, product, reviewDoc });
  finalSummary.productVersion = productVersion;

  // FR-REV-007: Record explicit approver, timestamp, and product version
  reviewDoc.decision = decision;
  reviewDoc.approvalStatus = decision;
  reviewDoc.reviewedBy = req.user._id;
  reviewDoc.reviewedAt = new Date();
  reviewDoc.productVersion = productVersion;
  reviewDoc.finalSummarySnapshot = finalSummary;

  if (decision === "REJECTED") {
    reviewDoc.rejectionReason =
      rejectionReason || "Rejected by seller during review.";
  }

  await reviewDoc.save();

  // Post-condition (AMZ-REV-01): Release product for Amazon submission or mark rejected
  listing.status = decision === "APPROVED" ? "APPROVED" : "REJECTED";
  await listing.save();

  res.status(200).json({
    message:
      decision === "APPROVED"
        ? "Listing explicitly approved and released for Amazon submission."
        : "Listing rejected and held from submission.",
    reviewAudit: {
      reviewId: reviewDoc._id,
      listingId: listing._id,
      decision: reviewDoc.decision,
      approvedBy: req.user._id,
      reviewedAt: reviewDoc.reviewedAt,
      productVersion: reviewDoc.productVersion,
    },
    listing,
  });
});