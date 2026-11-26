import { Router } from "express";
import {
    getReviewQueue,
    getListingReviewDetails,
    saveSellerFieldEdit,
    getPreApprovalSummary,
    submitSellerDecision,
} from "../controllers/sellerReview.controller.js";
import { verifyJWT } from "../middleware/auth.middleware.js";

const router = Router();

// All Seller Review endpoints require authenticated user (for FR-REV-007 approver tracking)
router.use(verifyJWT);

// Workspace review queue
router.route("/queue").get(getReviewQueue);

// Single listing non-technical review screen data (FR-REV-001 to FR-REV-004)
router.route("/listings/:listingId").get(getListingReviewDetails);

// Seller edits a field via plain form control -> separate save + auto re-validation (FR-REV-005 & FR-REV-006)
router.route("/listings/:listingId/edit").patch(saveSellerFieldEdit);

// Final summary of key values before confirming approval (FR-REV-008)
router.route("/listings/:listingId/summary").get(getPreApprovalSummary);

// Explicit seller approval / rejection recording approver, timestamp & version (FR-REV-007 & AMZ-REV-01)
router.route("/listings/:listingId/decision").post(submitSellerDecision);

export default router;