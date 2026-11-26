import { AmazonListing } from "../models/AmazonListing.js";
import { ValidationResult } from "../models/ValidationResult.js";
import { SellerReview } from "../models/SellerReview.js";
import { SubmissionJob } from "../models/SubmissionJob.js";
import { ListingStatusHistory } from "../models/ListingStatusHistory.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import {
    buildSpApiListingPayload,
    submitToAmazonSpApiSandbox,
    checkAmazonProcessingResult,
} from "../services/amazonListingService.js";

// Helper: Record status transition in ListingStatusHistory (FR-LIST-007)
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
        changedAt: new Date(),
    });
};

// 1. SUBMIT APPROVED LISTING TO AMAZON SP-API (FR-LIST-001 to FR-LIST-004, FR-LIST-006)
export const submitApprovedListing = asyncHandler(async (req, res) => {
    const { listingId } = req.params;

    const listing = await AmazonListing.findById(listingId);
    if (!listing) {
        return res.status(404).json({ error: "Amazon listing not found." });
    }

    // FR-LIST-001: Gatekeeper check — Only seller-approved AND validation-passed listings allowed
    const latestValidation = await ValidationResult.findById(listing.latestValidationId);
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
            error: "Submission blocked: Listing must pass validation with zero blocking errors and have explicit seller approval.",
            currentStatus: listing.status,
            isValidated: latestValidation?.isValid ?? false,
            hasExplicitApproval: Boolean(latestApproval),
        });
    }

    // FR-LIST-006: Idempotency key per approved product version to prevent duplicate clicks
    const approvedVersion = latestApproval.productVersion || "v1.0";
    const idempotencyKey = `${listing._id.toString()}_${approvedVersion}_${latestApproval._id.toString()}`;

    const existingJob = await SubmissionJob.findOne({ idempotencyKey });
    if (existingJob) {
        return res.status(200).json({
            message: "Duplicate submission prevented via idempotency key. Returning existing submission job.",
            idempotentReplay: true,
            job: existingJob,
            listing,
        });
    }

    // Count previous attempts for history tracking (FR-LIST-003 & FR-LIST-007)
    const previousAttempts = await SubmissionJob.countDocuments({ listingId: listing._id });
    const attemptNumber = previousAttempts + 1;

    // FR-LIST-002: Build exact payload from approved product version
    const spApiPayload = buildSpApiListingPayload({
        approvedPayload: listing.candidatePayload,
        productType: listing.productType,
        marketplaceId: listing.marketplaceId,
    });

    // Submit to Amazon SP-API Sandbox
    const submissionResponse = await submitToAmazonSpApiSandbox({
        sku: listing.sku,
        marketplaceId: listing.marketplaceId,
        spApiPayload,
    });

    const previousStatus = listing.status;

    // FR-LIST-003: Record SKU, productType, marketplaceId, and timestamp for every attempt
    const job = await SubmissionJob.create({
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
        responseMessage: submissionResponse.responseMessage,
        submittedBy: req.user._id,
        submittedAt: new Date(),
    });

    // FR-LIST-004: Record SUBMITTED first, then transition to PROCESSING (never LISTED immediately)
    await logStatusTransition({
        workspaceId: listing.workspaceId,
        listingId: listing._id,
        jobId: job._id,
        attemptNumber,
        oldStatus: previousStatus,
        newStatus: "SUBMITTED",
        note: `Attempt #${attemptNumber} submitted to Amazon SP-API (ID: ${job.spApiSubmissionId}).`,
        changedBy: req.user._id,
    });

    job.jobStatus = "PROCESSING";
    await job.save();

    listing.status = "PROCESSING";
    listing.latestSubmissionJobId = job._id;
    listing.amazonIssues = [];
    await listing.save();

    await logStatusTransition({
        workspaceId: listing.workspaceId,
        listingId: listing._id,
        jobId: job._id,
        attemptNumber,
        oldStatus: "SUBMITTED",
        newStatus: "PROCESSING",
        note: "Amazon SP-API accepted payload; awaiting catalog processing result.",
        changedBy: req.user._id,
    });

    res.status(202).json({
        message: "Listing submitted to Amazon SP-API and is currently PROCESSING.",
        job,
        listing,
    });
});

// 2. POLL AMAZON PROCESSING STATUS (FR-LIST-004, FR-LIST-005, FR-LIST-007)
export const pollListingStatus = asyncHandler(async (req, res) => {
    const { listingId } = req.params;

    const listing = await AmazonListing.findById(listingId);
    if (!listing) {
        return res.status(404).json({ error: "Amazon listing not found." });
    }

    const job = await SubmissionJob.findById(listing.latestSubmissionJobId);
    if (!job) {
        return res.status(404).json({ error: "No submission job found for this listing." });
    }

    // If already resolved (LISTED or ACTION_REQUIRED), return current state
    if (["LISTED", "ACTION_REQUIRED"].includes(job.jobStatus)) {
        return res.status(200).json({
            message: `Listing status is ${listing.status}.`,
            listing,
            job,
        });
    }

    // Check Amazon SP-API Sandbox processing outcome
    const outcome = await checkAmazonProcessingResult({
        job,
        approvedPayload: listing.candidatePayload,
    });

    const oldStatus = listing.status;

    job.jobStatus = outcome.finalStatus;
    job.responseMessage = outcome.responseMessage;
    job.amazonIssues = outcome.issues;
    job.completedAt = new Date();
    await job.save();

    listing.status = outcome.finalStatus;
    listing.amazonIssues = outcome.issues;

    // FR-LIST-005: If Amazon reported issues (ACTION_REQUIRED), lock approval so seller must re-validate & re-approve after fixing
    if (outcome.finalStatus === "ACTION_REQUIRED") {
        listing.canApprove = false;
    }

    await listing.save();

    await logStatusTransition({
        workspaceId: listing.workspaceId,
        listingId: listing._id,
        jobId: job._id,
        attemptNumber: job.attemptNumber,
        oldStatus,
        newStatus: outcome.finalStatus,
        issues: outcome.issues,
        note: outcome.responseMessage,
        changedBy: req.user._id,
    });

    res.status(200).json({
        message:
            outcome.finalStatus === "LISTED"
                ? "Success! Amazon confirmed the listing is now LISTED."
                : "Amazon reported issues. Status set to ACTION_REQUIRED.",
        listing,
        job,
    });
});

// 3. REOPEN ACTION_REQUIRED LISTING FOR CONTROLLED CORRECTION (FR-LIST-005 & AMZ-LST-01 Alt #3)
export const reopenListingForCorrection = asyncHandler(async (req, res) => {
    const { listingId } = req.params;

    const listing = await AmazonListing.findById(listingId);
    if (!listing) {
        return res.status(404).json({ error: "Amazon listing not found." });
    }

    if (listing.status !== "ACTION_REQUIRED") {
        return res.status(400).json({
            error: "Only listings in 'ACTION_REQUIRED' status can be reopened for correction.",
        });
    }

    const oldStatus = listing.status;

    // Send back to VALIDATION_FAILED so seller must edit, re-validate, and explicitly re-approve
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
    });

    res.status(200).json({
        message: "Listing reopened for correction. Edit the flagged fields, re-validate, and approve again before resubmitting.",
        listing,
    });
});

// 4. GET COMPLETE LISTING SUBMISSION & STATUS HISTORY (FR-LIST-007)
export const getListingSubmissionHistory = asyncHandler(async (req, res) => {
    const { listingId } = req.params;

    const listing = await AmazonListing.findById(listingId);
    if (!listing) {
        return res.status(404).json({ error: "Amazon listing not found." });
    }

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

// 5. GET WORKSPACE AMAZON LISTINGS OVERVIEW (Dashboard Queue)
export const getWorkspaceListingsOverview = asyncHandler(async (req, res) => {
    const { workspaceId, status } = req.query;

    if (!workspaceId) {
        return res.status(400).json({ error: "Workspace ID is required." });
    }

    const trackedStatuses = ["APPROVED", "SUBMITTED", "PROCESSING", "LISTED", "ACTION_REQUIRED"];

    const [approvedCount, processingCount, listedCount, actionRequiredCount] = await Promise.all([
        AmazonListing.countDocuments({ workspaceId, status: "APPROVED" }),
        AmazonListing.countDocuments({ workspaceId, status: { $in: ["SUBMITTED", "PROCESSING"] } }),
        AmazonListing.countDocuments({ workspaceId, status: "LISTED" }),
        AmazonListing.countDocuments({ workspaceId, status: "ACTION_REQUIRED" }),
    ]);

    const filter = {
        workspaceId,
        status: status && trackedStatuses.includes(status) ? status : { $in: trackedStatuses },
    };

    const listings = await AmazonListing.find(filter)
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