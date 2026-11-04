import { Router } from "express";
import { connectAmazonSandbox, getAmazonStatus } from "../controllers/amazon.controller.js";

const router = Router();

// Direct POST request instead of OAuth redirect
router.route("/connect").post(connectAmazonSandbox);
router.route("/status").get(getAmazonStatus);

export default router;