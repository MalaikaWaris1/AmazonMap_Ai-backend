import { AmazonListing } from "../models/AmazonListing.js";
import { ValidationResult } from "../models/ValidationResult.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { validateCandidatePayload } from "../services/validationService.js";

// 1. VALIDATE ALL CANDIDATE LISTINGS IN WORKSPACE (FR-VAL-001)
export const runWorkspaceValidation = asyncHandler(async (req, res) => {
    const { workspaceId, checkAmazonApi = false } = req.body;

    if (!workspaceId) {
        return res.status(400).json({ error: "Workspace ID is required." });
    }

    // Pre-condition (AMZ-VAL-01): Fetch TRANSFORMED or previously failed listings
    const listings = await AmazonListing.find({
        workspaceId,
        status: { $in: ["TRANSFORMED", "VALIDATION_FAILED"] },
    });

    if (listings.length === 0) {
        return res.status(404).json({
            error: "No candidate listings found in TRANSFORMED or VALIDATION_FAILED state.",
        });
    }

    let readyForReviewCount = 0;
    let validationFailedCount = 0;
    const results = [];

    for (const listing of listings) {
        const evalReport = await validateCandidatePayload({
            candidatePayload: listing.candidatePayload,
            productType: listing.productType,
            marketplaceId: listing.marketplaceId,
            aiConfidenceScores: listing.aiConfidenceScores,
            checkAmazonApi,
        });

        // FR-VAL-008: Store validation result with timestamp & schema version
        const savedResult = await ValidationResult.create({
            listingId: listing._id,
            workspaceId: listing.workspaceId,
            ...evalReport,
            triggeredBy: "INITIAL_PIPELINE",
        });

        // FR-VAL-005: Update listing state & lock approval if blocking errors exist
        listing.status = evalReport.statusOutcome;
        listing.canApprove = evalReport.isValid;
        listing.latestValidationId = savedResult._id;
        await listing.save();

        if (evalReport.isValid) {
            readyForReviewCount++;
        } else {
            validationFailedCount++;
        }

        results.push({
            listingId: listing._id,
            sku: listing.sku,
            status: listing.status,
            canApprove: listing.canApprove,
            blockingErrorCount: evalReport.blockingErrorCount,
            warningCount: evalReport.warningCount,
        });
    }

    res.status(200).json({
        message: "Workspace validation complete.",
        summary: {
            totalValidated: listings.length,
            readyForReview: readyForReviewCount,
            validationFailed: validationFailedCount,
        },
        results,
    });
});

// 2. VALIDATE / RE-CHECK SINGLE LISTING
export const validateSingleListing = asyncHandler(async (req, res) => {
    const { listingId } = req.params;
    const { checkAmazonApi = false } = req.body;

    const listing = await AmazonListing.findById(listingId);
    if (!listing) {
        return res.status(404).json({ error: "Amazon candidate listing not found." });
    }

    const evalReport = await validateCandidatePayload({
        candidatePayload: listing.candidatePayload,
        productType: listing.productType,
        marketplaceId: listing.marketplaceId,
        aiConfidenceScores: listing.aiConfidenceScores,
        checkAmazonApi,
    });

    const savedResult = await ValidationResult.create({
        listingId: listing._id,
        workspaceId: listing.workspaceId,
        ...evalReport,
        triggeredBy: "MANUAL_RECHECK",
    });

    listing.status = evalReport.statusOutcome;
    listing.canApprove = evalReport.isValid;
    listing.latestValidationId = savedResult._id;
    await listing.save();

    res.status(200).json({
        message: `Validation complete: ${listing.status}`,
        listing,
        validationResult: savedResult,
    });
});

// 3. SELLER EDIT FIELD & AUTO RE-VALIDATE DEPENDENCIES (FR-VAL-006)
export const updateFieldAndRevalidate = asyncHandler(async (req, res) => {
    const { listingId } = req.params;
    const { updatedFields, productType, checkAmazonApi = false } = req.body;

    if (!updatedFields || typeof updatedFields !== "object") {
        return res.status(400).json({ error: "updatedFields object is required." });
    }

    const listing = await AmazonListing.findById(listingId);
    if (!listing) {
        return res.status(404).json({ error: "Amazon candidate listing not found." });
    }

    // Merge seller edits into candidatePayload
    listing.candidatePayload = {
        ...listing.candidatePayload,
        ...updatedFields,
    };

    if (productType) {
        listing.productType = productType.toUpperCase();
    }

    // Mark modified so Mongoose persists Mixed type updates reliably
    listing.markModified("candidatePayload");

    // Stimulus: Seller changes a value -> Response: Re-validate field & all dependent rules
    const evalReport = await validateCandidatePayload({
        candidatePayload: listing.candidatePayload,
        productType: listing.productType,
        marketplaceId: listing.marketplaceId,
        aiConfidenceScores: listing.aiConfidenceScores,
        checkAmazonApi,
    });

    const savedResult = await ValidationResult.create({
        listingId: listing._id,
        workspaceId: listing.workspaceId,
        ...evalReport,
        triggeredBy: "SELLER_EDIT",
    });

    // Update gate status automatically
    listing.status = evalReport.statusOutcome;
    listing.canApprove = evalReport.isValid;
    listing.latestValidationId = savedResult._id;
    await listing.save();

    res.status(200).json({
        message: evalReport.isValid
            ? "All blocking errors resolved. Listing is now READY_FOR_REVIEW."
            : `Re-validated after edit. ${evalReport.blockingErrorCount} blocking error(s) remaining.`,
        listing,
        validationResult: savedResult,
    });
});

// 4. GET LATEST VALIDATION REPORT & AUDIT HISTORY (FR-VAL-008)
export const getListingValidationReport = asyncHandler(async (req, res) => {
    const { listingId } = req.params;

    const listing = await AmazonListing.findById(listingId).populate("latestValidationId");
    if (!listing) {
        return res.status(404).json({ error: "Amazon candidate listing not found." });
    }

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
    });
});

// 5. GET WORKSPACE VALIDATION METRICS & LISTINGS FILTERED BY STATUS
export const getWorkspaceValidationOverview = asyncHandler(async (req, res) => {
    const { workspaceId, status } = req.query;

    if (!workspaceId) {
        return res.status(400).json({ error: "Workspace ID is required." });
    }

    const [totalTransformed, totalFailed, totalReady] = await Promise.all([
        AmazonListing.countDocuments({ workspaceId, status: "TRANSFORMED" }),
        AmazonListing.countDocuments({ workspaceId, status: "VALIDATION_FAILED" }),
        AmazonListing.countDocuments({ workspaceId, status: "READY_FOR_REVIEW" }),
    ]);

    const filter = { workspaceId };
    if (status) {
        filter.status = status;
    }

    const listings = await AmazonListing.find(filter)
        .populate("latestValidationId")
        .sort({ updatedAt: -1 });

    res.status(200).json({
        metrics: {
            pendingValidation: totalTransformed,
            validationFailed: totalFailed,
            readyForReview: totalReady,
        },
        listings,
    });
});