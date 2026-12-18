import { Router } from "express";
import {
    registerUser,
    loginUser,
    logoutUser,
    googleLogin,
    forgotPassword,
    resetPassword,
} from "../controllers/auth.controller.js";
import { verifyJWT } from "../middleware/auth.middleware.js";

const router = Router();

// Public authentication routes
router.route("/register").post(registerUser);
router.route("/login").post(loginUser);
router.route("/google").post(googleLogin);
router.route("/forgot-password").post(forgotPassword);
router.route("/reset-password/:token").put(resetPassword);

// Protected authentication routes
router.route("/logout").post(verifyJWT, logoutUser);

export default router;