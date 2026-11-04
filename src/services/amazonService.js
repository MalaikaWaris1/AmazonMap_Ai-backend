export const getAmazonBaseUrl = () => {
    return process.env.AMAZON_ENV === "sandbox"
        ? "https://sandbox.sellingpartnerapi-na.amazon.com"
        : "https://sellingpartnerapi-na.amazon.com";
};

// Global Refresh Token ko Access Token mein badalna
export const getGlobalAccessToken = async () => {
    const url = "https://api.amazon.com/auth/o2/token";

    const params = new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: process.env.AMAZON_REFRESH_TOKEN,
        client_id: process.env.AMAZON_CLIENT_ID,
        client_secret: process.env.AMAZON_CLIENT_SECRET,
    });

    const response = await fetch(url, {
        method: "POST",
        headers: {
            "Content-Type": "application/x-www-form-urlencoded",
        },
        body: params.toString(),
    });

    const data = await response.json();

    if (!response.ok) {
        throw new Error(data.error_description || "Sandbox Access Token fetch failed");
    }

    return {
        accessToken: data.access_token,
        expiresIn: data.expires_in,
    };
};