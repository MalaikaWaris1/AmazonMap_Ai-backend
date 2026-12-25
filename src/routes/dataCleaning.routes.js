import { Router } from "express";
import { verifyJWT } from "../middleware/auth.middleware.js";
import {
  executeDataCleaningPipeline,
  getHealthAuditMetrics,
  compareProductDetail,
  fetchInspectedProductsList,
  saveSingleCleanedProduct,
} from "../controllers/dataCleaning.controller.js";

const router = Router();

router.use(verifyJWT);

router.route("/analyze").post(executeDataCleaningPipeline);
router.route("/dashboard-metrics").get(getHealthAuditMetrics);
router.route("/list").get(fetchInspectedProductsList);
router
  .route("/compare/:productId")
  .get(compareProductDetail)
  .put(saveSingleCleanedProduct);

export default router;