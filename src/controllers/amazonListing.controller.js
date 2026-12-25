import { AmazonListing } from "../models/AmazonListing.js";
import { ValidationResult } from "../models/ValidationResult.js";
import { SellerReview } from "../models/SellerReview.js";
import { SubmissionJob } from "../models/SubmissionJob.js";
import { ListingStatusHistory } from "../models/ListingStatusHistory.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import {
  ensureWorkspaceAccess,
  isValidObjectId,
} from "../utils/workspaceAccess.js";
import {
  buildSpApiListingPayload,
  submitToAmazonSpApiSandbox,
  checkAmazonProcessingResult,
} from "../services/amazonListingService.js";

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

// Record status transition in ListingStatusHistory (FR-LIST-007)
const logStatusTransition = async ({
  workspaceId,
  listingId,
  jobId = null,
  attemptNumber = 1,
  oldStatus,
  newStatus,
  issues = [],
  note = "",
  changedBy = null,
  changedByRole = null,
}) => {
  return await ListingStatusHistory.create({
    workspaceId,
    listingId,
    jobId,
    attemptNumber,
    oldStatus,
    newStatus,
    issues,
    note,
    changedBy,
    changedByRole,
    changedAt: new Date(),
  });
};

// Helper to handle double-click idempotency race condition (Mongo E11000)
const createJobWithIdempotency = async (jobData, idempotencyKey) => {
  try {
    const job = await SubmissionJob.create(jobData);
    return { job, replayed: false };
  } catch (err) {
    if (err?.code === 11000) {
      const existing = await SubmissionJob.findOne({ idempotencyKey });
      if (existing) {
        return { job: existing, replayed: true };
      }
    }
    throw err;
  }
};

// 1. SUBMIT APPROVED LISTING TO AMAZON SP-API (FR-LIST-001 to FR-LIST-004, FR-LIST-006)
export const submitApprovedListing = asyncHandler(async (req, res) => {
  const { listingId } = req.params;

  if (!isValidObjectId(listingId)) {
    return res.status(400).json({ error: "A valid listing ID is required." });
  }

  const listing = await AmazonListing.findById(listingId);
  if (!listing) {
    return res.status(404).json({ error: "Amazon listing not found." });
  }

  const workspace = await ensureWorkspaceAccess(listing.workspaceId, req, res);
  if (!workspace) return;

  const actorRole = resolveActorRole(workspace, req);

  // FR-LIST-001: Gatekeeper check
  const latestValidation = listing.latestValidationId
    ? await ValidationResult.findById(listing.latestValidationId)
    : null;
  const latestApproval = await SellerReview.findOne({
    listingId: listing._id,
    decision: "APPROVED",
  }).sort({ reviewedAt: -1 });

  if (
    listing.status !== "APPROVED" ||
    !listing.canApprove ||
    !latestValidation ||
    !latestValidation.isValid ||
    latestValidation.blockingErrorCount > 0 ||
    !latestApproval
  ) {
    return res.status(403).json({
      error:
        "Submission blocked: Listing must pass validation with zero blocking errors and have explicit seller approval.",
      currentStatus: listing.status,
      isValidated: latestValidation?.isValid ?? false,
      hasExplicitApproval: Boolean(latestApproval),
    });
  }

  // FR-LIST-006: Idempotency key per approved product version
  const approvedVersion = latestApproval.productVersion || "v1.0";
  const idempotencyKey = `${listing._id.toString()}_${approvedVersion}_${latestApproval._id.toString()}`;

  const existingJob = await SubmissionJob.findOne({ idempotencyKey });
  if (existingJob) {
    return res.status(200).json({
      message:
        "Duplicate submission prevented via idempotency key. Returning existing submission job.",
      idempotentReplay: true,
      job: existingJob,
      listing,
    });
  }

  const previousAttempts = await SubmissionJob.countDocuments({
    listingId: listing._id,
  });
  const attemptNumber = previousAttempts + 1;

  // FR-LIST-002: Build official SP-API payload from approved candidatePayload
  const spApiPayload = buildSpApiListingPayload({
    approvedPayload: listing.candidatePayload,
    productType: listing.productType,
    marketplaceId: listing.marketplaceId,
  });

  const submissionResponse = await submitToAmazonSpApiSandbox({
    sku: listing.sku,
    marketplaceId: listing.marketplaceId,
    spApiPayload,
  });

  // Transient timeout / network / 429 / 5xx / auth error:
  // Keep listing APPROVED and do NOT consume idempotencyKey
  if (submissionResponse.retryable) {
    return res.status(submissionResponse.httpStatus || 504).json({
      error: submissionResponse.responseMessage,
      message: submissionResponse.responseMessage,
      retryable: true,
      sandboxMeta: submissionResponse.sandboxMeta,
      issues: submissionResponse.issues || [],
      listing,
    });
  }

  const previousStatus = listing.status;

  // Real rejection from Amazon SP-API Sandbox (e.g., 200 + INVALID, 400, 422)
  if (!submissionResponse.accepted) {
    const { job: failedJob, replayed } = await createJobWithIdempotency(
      {
        workspaceId: listing.workspaceId,
        listingId: listing._id,
        reviewId: latestApproval._id,
        idempotencyKey,
        attemptNumber,
        productVersion: approvedVersion,
        sku: listing.sku,
        productType: listing.productType,
        marketplaceId: listing.marketplaceId,
        spApiSubmissionId: submissionResponse.spApiSubmissionId,
        jobStatus: "ACTION_REQUIRED",
        submittedPayload: spApiPayload,
        amazonIssues: submissionResponse.issues || [],
        responseMessage: submissionResponse.responseMessage,
        submittedBy: req.user._id,
        submittedByRole: actorRole,
        submittedAt: new Date(),
        completedAt: new Date(),
      },
      idempotencyKey
    );

    if (replayed) {
      return res.status(200).json({
        message:
          "Duplicate submission prevented via idempotency key. Returning existing submission job.",
        idempotentReplay: true,
        job: failedJob,
        listing,
      });
    }

    await logStatusTransition({
      workspaceId: listing.workspaceId,
      listingId: listing._id,
      jobId: failedJob._id,
      attemptNumber,
      oldStatus: previousStatus,
      newStatus: "SUBMITTED",
      note: `Attempt #${attemptNumber} sent to Amazon SP-API Sandbox (ID: ${failedJob.spApiSubmissionId}).`,
      changedBy: req.user._id,
      changedByRole: actorRole,
    });

    listing.status = "ACTION_REQUIRED";
    listing.canApprove = false;
    listing.latestSubmissionJobId = failedJob._id;
    listing.amazonIssues = submissionResponse.issues || [];
    await listing.save();

    await logStatusTransition({
      workspaceId: listing.workspaceId,
      listingId: listing._id,
      jobId: failedJob._id,
      attemptNumber,
      oldStatus: "SUBMITTED",
      newStatus: "ACTION_REQUIRED",
      issues: submissionResponse.issues || [],
      note: submissionResponse.responseMessage,
      changedBy: req.user._id,
      changedByRole: actorRole,
    });

    return res.status(422).json({
      error: submissionResponse.responseMessage,
      message: submissionResponse.responseMessage,
      sandboxMeta: submissionResponse.sandboxMeta,
      issues: submissionResponse.issues || [],
      job: failedJob,
      listing,
    });
  }

  // Accepted by SP-API Sandbox (or explicit static-sandbox fallback)
  const { job, replayed } = await createJobWithIdempotency(
    {
      workspaceId: listing.workspaceId,
      listingId: listing._id,
      reviewId: latestApproval._id,
      idempotencyKey,
      attemptNumber,
      productVersion: approvedVersion,
      sku: listing.sku,
      productType: listing.productType,
      marketplaceId: listing.marketplaceId,
      spApiSubmissionId: submissionResponse.spApiSubmissionId,
      jobStatus: "SUBMITTED",
      submittedPayload: spApiPayload,
      amazonIssues: submissionResponse.warnings || [],
      responseMessage: submissionResponse.responseMessage,
      submittedBy: req.user._id,
      submittedByRole: actorRole,
      submittedAt: new Date(),
    },
    idempotencyKey
  );

  if (replayed) {
    return res.status(200).json({
      message:
        "Duplicate submission prevented via idempotency key. Returning existing submission job.",
      idempotentReplay: true,
      job,
      listing,
    });
  }

  await logStatusTransition({
    workspaceId: listing.workspaceId,
    listingId: listing._id,
    jobId: job._id,
    attemptNumber,
    oldStatus: previousStatus,
    newStatus: "SUBMITTED",
    note: `Attempt #${attemptNumber} submitted to Amazon SP-API (ID: ${job.spApiSubmissionId}).`,
    changedBy: req.user._id,
    changedByRole: actorRole,
  });

  job.jobStatus = "PROCESSING";
  await job.save();

  listing.status = "PROCESSING";
  listing.latestSubmissionJobId = job._id;
  listing.amazonIssues = submissionResponse.warnings || [];
  await listing.save();

  await logStatusTransition({
    workspaceId: listing.workspaceId,
    listingId: listing._id,
    jobId: job._id,
    attemptNumber,
    oldStatus: "SUBMITTED",
    newStatus: "PROCESSING",
    note: submissionResponse.responseMessage,
    changedBy: req.user._id,
    changedByRole: actorRole,
  });

  res.status(202).json({
    message: submissionResponse.responseMessage,
    sandboxMeta: submissionResponse.sandboxMeta,
    job,
    listing,
  });
});

// 2. POLL AMAZON PROCESSING STATUS
export const pollListingStatus = asyncHandler(async (req, res) => {
  const { listingId } = req.params;

  if (!isValidObjectId(listingId)) {
    return res.status(400).json({ error: "A valid listing ID is required." });
  }

  const listing = await AmazonListing.findById(listingId);
  if (!listing) {
    return res.status(404).json({ error: "Amazon listing not found." });
  }

  const workspace = await ensureWorkspaceAccess(listing.workspaceId, req, res);
  if (!workspace) return;

  const actorRole = resolveActorRole(workspace, req);

  const job = await SubmissionJob.findById(listing.latestSubmissionJobId);
  if (!job) {
    return res
      .status(404)
      .json({ error: "No submission job found for this listing." });
  }

  if (["LISTED", "ACTION_REQUIRED"].includes(job.jobStatus)) {
    return res.status(200).json({
      message: job.responseMessage || `Listing status is ${listing.status}.`,
      listing,
      job,
    });
  }

  const outcome = await checkAmazonProcessingResult({
    job,
    approvedPayload: listing.candidatePayload,
  });

  // Transient timeout / network / 429 / 5xx / auth error:
  // Keep status as PROCESSING so the seller can retry polling directly
  if (outcome.retryable) {
    job.responseMessage = outcome.responseMessage;
    await job.save();

    return res.status(outcome.httpStatus || 504).json({
      error: outcome.responseMessage,
      message: outcome.responseMessage,
      retryable: true,
      sandboxMeta: outcome.sandboxMeta,
      listing,
      job,
    });
  }

  const oldStatus = listing.status;

  job.jobStatus = outcome.finalStatus;
  job.responseMessage = outcome.responseMessage;
  job.amazonIssues = outcome.issues || [];
  job.completedAt = new Date();
  await job.save();

  listing.status = outcome.finalStatus;
  listing.amazonIssues = outcome.issues || [];

  if (outcome.finalStatus === "ACTION_REQUIRED") {
    listing.canApprove = false;
  }

  await listing.save();

  if (oldStatus !== outcome.finalStatus) {
    await logStatusTransition({
      workspaceId: listing.workspaceId,
      listingId: listing._id,
      jobId: job._id,
      attemptNumber: job.attemptNumber,
      oldStatus,
      newStatus: outcome.finalStatus,
      issues: outcome.issues || [],
      note: outcome.responseMessage,
      changedBy: req.user._id,
      changedByRole: actorRole,
    });
  }

  res.status(200).json({
    message: outcome.responseMessage,
    sandboxMeta: outcome.sandboxMeta,
    listing,
    job,
  });
});

// 3. REOPEN ACTION_REQUIRED LISTING FOR CONTROLLED CORRECTION
export const reopenListingForCorrection = asyncHandler(async (req, res) => {
  const { listingId } = req.params;

  if (!isValidObjectId(listingId)) {
    return res.status(400).json({ error: "A valid listing ID is required." });
  }

  const listing = await AmazonListing.findById(listingId);
  if (!listing) {
    return res.status(404).json({ error: "Amazon listing not found." });
  }

  const workspace = await ensureWorkspaceAccess(listing.workspaceId, req, res);
  if (!workspace) return;

  const actorRole = resolveActorRole(workspace, req);

  if (listing.status !== "ACTION_REQUIRED") {
    return res.status(400).json({
      error:
        "Only listings in 'ACTION_REQUIRED' status can be reopened for correction.",
    });
  }

  const oldStatus = listing.status;

  listing.status = "VALIDATION_FAILED";
  listing.canApprove = false;
  await listing.save();

  await logStatusTransition({
    workspaceId: listing.workspaceId,
    listingId: listing._id,
    jobId: listing.latestSubmissionJobId,
    oldStatus,
    newStatus: "VALIDATION_FAILED",
    issues: listing.amazonIssues,
    note: "Reopened by seller to resolve Amazon issues. Requires re-validation and explicit re-approval before resubmission.",
    changedBy: req.user._id,
    changedByRole: actorRole,
  });

  res.status(200).json({
    message:
      "Listing reopened for correction. Fix flagged fields, re-validate, and approve again before resubmitting.",
    listing,
  });
});

// 4. GET COMPLETE LISTING SUBMISSION & STATUS HISTORY
export const getListingSubmissionHistory = asyncHandler(async (req, res) => {
  const { listingId } = req.params;

  if (!isValidObjectId(listingId)) {
    return res.status(400).json({ error: "A valid listing ID is required." });
  }

  const listing = await AmazonListing.findById(listingId);
  if (!listing) {
    return res.status(404).json({ error: "Amazon listing not found." });
  }

  const workspace = await ensureWorkspaceAccess(listing.workspaceId, req, res);
  if (!workspace) return;

  const [attempts, statusHistory] = await Promise.all([
    SubmissionJob.find({ listingId }).sort({ attemptNumber: -1 }),
    ListingStatusHistory.find({ listingId })
      .populate("changedBy", "fullName email")
      .sort({ changedAt: -1 }),
  ]);

  res.status(200).json({
    listingId: listing._id,
    sku: listing.sku,
    currentStatus: listing.status,
    totalAttempts: attempts.length,
    attempts,
    statusHistory,
  });
});

// 5. GET WORKSPACE AMAZON LISTINGS OVERVIEW
export const getWorkspaceListingsOverview = asyncHandler(async (req, res) => {
  const { workspaceId, status } = req.query;

  const workspace = await ensureWorkspaceAccess(workspaceId, req, res);
  if (!workspace) return;

  const trackedStatuses = [
    "APPROVED",
    "SUBMITTED",
    "PROCESSING",
    "LISTED",
    "ACTION_REQUIRED",
  ];

  const [approvedCount, processingCount, listedCount, actionRequiredCount] =
    await Promise.all([
      AmazonListing.countDocuments({ workspaceId, status: "APPROVED" }),
      AmazonListing.countDocuments({
        workspaceId,
        status: { $in: ["SUBMITTED", "PROCESSING"] },
      }),
      AmazonListing.countDocuments({ workspaceId, status: "LISTED" }),
      AmazonListing.countDocuments({ workspaceId, status: "ACTION_REQUIRED" }),
    ]);

  let statusFilter = { $in: trackedStatuses };
  if (status === "PROCESSING") {
    statusFilter = { $in: ["SUBMITTED", "PROCESSING"] };
  } else if (status && trackedStatuses.includes(status)) {
    statusFilter = status;
  }

  const listings = await AmazonListing.find({
    workspaceId,
    status: statusFilter,
  })
    .populate("productId", "title sku imageUrl cleanedData")
    .populate("latestSubmissionJobId")
    .sort({ updatedAt: -1 });

  res.status(200).json({
    metrics: {
      readyToSubmit: approvedCount,
      inProgress: processingCount,
      listed: listedCount,
      actionRequired: actionRequiredCount,
    },
    listings,
  });
});