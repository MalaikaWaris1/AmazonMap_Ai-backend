// import { Router } from "express";
// import {
//     getRuleSets,
//     transformSinglePayload,
//     transformBatchPayloads,
//     runWorkspaceRuleTransformation,
// } from "../controllers/ruleTransform.controller.js";
// import { verifyJWT } from "../middleware/auth.middleware.js";

// const router = Router();

// router.use(verifyJWT);

// router.route("/rulesets").get(getRuleSets);
// router.route("/transform").post(transformSinglePayload);
// router.route("/transform/batch").post(transformBatchPayloads);

// // Full Pipeline Bridge: Product (AI Mapping) -> Rule Engine -> AmazonListing (TRANSFORMED)
// router.route("/run-workspace").post(runWorkspaceRuleTransformation);

// export default router;


import { Router } from "express";
import {
    getRuleSets,
    transformSinglePayload,
    transformBatchPayloads,
    runWorkspaceRuleTransformation,
    completeUnresolvedFields,
} from "../controllers/ruleTransform.controller.js";
import { verifyJWT } from "../middleware/auth.middleware.js";

const router = Router();

router.use(verifyJWT);

router.route("/rulesets").get(getRuleSets);
router.route("/transform").post(transformSinglePayload);
router.route("/transform/batch").post(transformBatchPayloads);

// Full Pipeline Bridge: Product (AI Mapping) -> Rule Engine -> AmazonListing (TRANSFORMED)
router.route("/run-workspace").post(runWorkspaceRuleTransformation);

// Merchant Completion: Fill missing/unresolved attributes & re-normalize via rule engine
router.route("/listings/:listingId/complete").patch(completeUnresolvedFields);

export default router;