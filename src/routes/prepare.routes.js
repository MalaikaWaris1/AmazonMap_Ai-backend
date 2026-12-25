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
  publishReadyListings,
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
router.route("/publish").post(publishReadyListings);

export default router;