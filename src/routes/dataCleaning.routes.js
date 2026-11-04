import { Router } from "express";
import { 
    executeDataCleaningPipeline, 
    getHealthAuditMetrics, 
    compareProductDetail, 
    fetchInspectedProductsList,
    saveSingleCleanedProduct
} from "../controllers/dataCleaning.controller.js";

const router = Router();

// Run pipeline manually/automatically on imported store assets
router.route("/analyze").post(executeDataCleaningPipeline);

// Analytics API for graphs
router.route("/dashboard-metrics").get(getHealthAuditMetrics);

// Product lists matching badge conditions & visual search parameters
router.route("/list").get(fetchInspectedProductsList);

// Target and operate on single item preview comparison overlay
router.route("/compare/:productId")
    .get(compareProductDetail)
    .put(saveSingleCleanedProduct);

export default router;