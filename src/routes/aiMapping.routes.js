import { Router } from "express";
import { verifyJWT } from "../middleware/auth.middleware.js";
import {
    getAiServiceHealth,
    runAiMapping,
    getAiMappingStatus,
    listAiMappings,
    getAiMappingDetail,
    saveAiMapping,
    removePendingProduct
} from "../controllers/aiMapping.controller.js";

const router = Router();

// Mapping uses the GPU, so every AI route needs a logged-in user.
router.use(verifyJWT);

// Is the Colab model server reachable?
router.route("/health").get(getAiServiceHealth);

// Start mapping imported products (returns 202, runs in the background)
router.route("/run").post(runAiMapping);

// Progress counts for the dashboard
router.route("/status").get(getAiMappingStatus);

// Product table with mapping status badges
router.route("/list").get(listAiMappings);

// Single product: Shopify view + generated Amazon listing, and manual edit / approve
router.route("/:productId")
    .get(getAiMappingDetail)
    .put(saveAiMapping)
    .delete(removePendingProduct);

export default router;