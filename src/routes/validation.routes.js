import { Router } from "express";
import {
    runWorkspaceValidation,
    validateSingleListing,
    updateFieldAndRevalidate,
    getListingValidationReport,
    getWorkspaceValidationOverview,
} from "../controllers/validation.controller.js";
import { verifyJWT } from "../middleware/auth.middleware.js";

const router = Router();

// All validation routes are protected
router.use(verifyJWT);

// Batch validation for workspace (AMZ-VAL-01)
router.route("/run").post(runWorkspaceValidation);

// Workspace metrics & filtered queue
router.route("/overview").get(getWorkspaceValidationOverview);

// Single listing validation & report
router.route("/listings/:listingId/validate").post(validateSingleListing);
router.route("/listings/:listingId/report").get(getListingValidationReport);

// FR-VAL-006: Seller edits a field -> automatic dependency re-validation
router.route("/listings/:listingId/edit").patch(updateFieldAndRevalidate);

export default router;