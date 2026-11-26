import { Router } from "express";
import {
    submitApprovedListing,
    pollListingStatus,
    reopenListingForCorrection,
    getListingSubmissionHistory,
    getWorkspaceListingsOverview,
} from "../controllers/amazonListing.controller.js";
import { verifyJWT } from "../middleware/auth.middleware.js";

const router = Router();

// All Amazon Listing submission routes are protected
router.use(verifyJWT);

// Workspace publishing queue & counts
router.route("/overview").get(getWorkspaceListingsOverview);

// FR-LIST-001, FR-LIST-002, FR-LIST-006: Submit approved listing with idempotency key
router.route("/submit/:listingId").post(submitApprovedListing);

// FR-LIST-004: Poll Amazon SP-API processing status (SUBMITTED -> PROCESSING -> LISTED / ACTION_REQUIRED)
router.route("/status/:listingId").get(pollListingStatus);

// FR-LIST-005: Reopen ACTION_REQUIRED listing so it must go through edit -> validation -> approval again
router.route("/reopen/:listingId").post(reopenListingForCorrection);

// FR-LIST-007: Complete attempt & status transition audit history
router.route("/history/:listingId").get(getListingSubmissionHistory);

export default router;