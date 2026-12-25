export const getAmazonEnvironment = () =>
    String(process.env.AMAZON_ENV || "sandbox").trim().toLowerCase() === "production"
        ? "production"
        : "sandbox";

export const getAmazonBaseUrl = () =>
    getAmazonEnvironment() === "sandbox"
        ? "https://sandbox.sellingpartnerapi-na.amazon.com"
        : "https://sellingpartnerapi-na.amazon.com";

let cachedToken = null;
let cachedTokenExpiresAt = 0;

// Exchange global SP-API refresh token for a short-lived access token
export const getGlobalAccessToken = async () => {
    if (cachedToken && Date.now() < cachedTokenExpiresAt) {
        return {
            accessToken: cachedToken,
            expiresIn: Math.floor((cachedTokenExpiresAt - Date.now()) / 1000),
        };
    }

    const { AMAZON_REFRESH_TOKEN, AMAZON_CLIENT_ID, AMAZON_CLIENT_SECRET } = process.env;

    if (!AMAZON_REFRESH_TOKEN || !AMAZON_CLIENT_ID || !AMAZON_CLIENT_SECRET) {
        throw new Error(
            "Amazon SP-API credentials are missing from server environment variables."
        );
    }

    const params = new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: AMAZON_REFRESH_TOKEN,
        client_id: AMAZON_CLIENT_ID,
        client_secret: AMAZON_CLIENT_SECRET,
    });

    const response = await fetch("https://api.amazon.com/auth/o2/token", {
        method: "POST",
        headers: {
            "Content-Type": "application/x-www-form-urlencoded",
        },
        body: params.toString(),
        signal: AbortSignal.timeout(25000),
    });

    let data = {};
    try {
        data = await response.json();
    } catch {
        data = {};
    }

    if (!response.ok || !data.access_token) {
        throw new Error(data.error_description || "Amazon access token fetch failed.");
    }

    const expiresIn = Number(data.expires_in) || 3600;
    cachedToken = data.access_token;
    cachedTokenExpiresAt = Date.now() + Math.max(expiresIn - 60, 60) * 1000;

    return {
        accessToken: data.access_token,
        expiresIn,
    };
};