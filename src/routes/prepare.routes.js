import { Router } from "express";
import { verifyJWT } from "../middleware/auth.middleware.js";
import {
  getPrepareOverview,
  runPreparePipeline,
  getPrepareStatus,
  getPrepareProductDetail,
  savePrepareAnswers,
  remapSingleProduct,
  sendToSellerReview,
  
} from "../controllers/prepare.controller.js";

const router = Router();

router.use(verifyJWT);

router.route("/overview").get(getPrepareOverview);
router.route("/run").post(runPreparePipeline);
router.route("/status").get(getPrepareStatus);
router.route("/products/:productId").get(getPrepareProductDetail);
router.route("/products/:productId/answers").patch(savePrepareAnswers);
router.route("/products/:productId/re-map").post(remapSingleProduct);
router.route("/review").post(sendToSellerReview);
// Disabled: bypassed Seller Review approval and marked listings SUBMITTED directly.
// Use /api/v1/seller-review and /api/v1/amazon-listings instead.
router.route("/publish").post((req, res) => {
  return res.status(410).json({
    error: "Direct publishing from /prepare/publish is disabled. Use Seller Review and Amazon Listings instead.",
    code: "ENDPOINT_DISABLED",
  });
});

export default router;