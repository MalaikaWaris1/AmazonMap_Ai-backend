import { Router } from "express";
import {
    registerUser,
    loginUser,
    logoutUser,
    googleLogin,
    forgotPassword,
    resetPassword,
    updateProfile,
    changePassword,
} from "../controllers/auth.controller.js";
import { verifyJWT } from "../middleware/auth.middleware.js";
import { createRateLimiter } from "../middleware/rateLimit.middleware.js";

const router = Router();

const loginLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: "Too many login attempts. Please try again in 15 minutes.",
});

const forgotPasswordLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: "Too many password reset requests. Please try again in 15 minutes.",
});

// Public authentication routes
router.route("/register").post(registerUser);
router.route("/login").post(loginLimiter, loginUser);
router.route("/google").post(googleLogin);
router.route("/forgot-password").post(forgotPasswordLimiter, forgotPassword);
router.route("/reset-password/:token").put(resetPassword);
// Protected authentication routes
router.route("/logout").post(verifyJWT, logoutUser);
router.route("/profile").patch(verifyJWT, updateProfile);
router.route("/change-password").patch(verifyJWT, changePassword);

export default router;