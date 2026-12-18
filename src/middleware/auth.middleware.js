import jwt from "jsonwebtoken";
import { User } from "../models/User.js";
import { asyncHandler } from "../utils/asyncHandler.js";

// Verify JWT from HTTP-only cookie or Authorization Bearer header
export const verifyJWT = asyncHandler(async (req, res, next) => {
    try {
        const authHeader = req.header("Authorization");
        const bearerToken = authHeader?.startsWith("Bearer ")
            ? authHeader.slice(7).trim()
            : null;
        const token = req.cookies?.accessToken || bearerToken;

        if (!token) {
            return res.status(401).json({ error: "Unauthorized request" });
        }

        const decodedToken = jwt.verify(token, process.env.ACCESS_TOKEN_SECRET);
        const user = await User.findById(decodedToken?._id).select(
            "-password -refreshToken -forgotPasswordToken -forgotPasswordExpiry"
        );

        if (!user) {
            return res.status(401).json({ error: "Invalid access token" });
        }

        req.user = user;
        next();
    } catch (error) {
        const message =
            error?.name === "TokenExpiredError"
                ? "Access token expired. Please log in again."
                : "Invalid access token";
        return res.status(401).json({ error: message });
    }
});