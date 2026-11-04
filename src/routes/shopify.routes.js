import { Router } from "express";
import { authShopify, callbackShopify } from "../controllers/shopify.controller.js";
import { fetchShopifyProducts, importSelectedProducts } from "../controllers/shopifyImport.controller.js";

const router = Router();

router.route("/auth").get(authShopify);
router.route("/callback").get(callbackShopify);
// Baqi purane routes ke sath inhein add karein:
router.route("/display-products").get(fetchShopifyProducts);
router.route("/start-import").post(importSelectedProducts);

export default router;