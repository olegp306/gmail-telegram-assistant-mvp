import dotenv from "dotenv";
import express from "express";
import { google } from "googleapis";
import fs from "fs";
import path from "path";
import { GMAIL_SCOPES } from "../src/services/gmail/gmailOAuth";

dotenv.config();

const clientId = process.env.GMAIL_OAUTH_CLIENT_ID;
const clientSecret = process.env.GMAIL_OAUTH_CLIENT_SECRET;
const redirectUri = process.env.GMAIL_OAUTH_REDIRECT_URI;

if (!clientId || !clientSecret || !redirectUri) {
  throw new Error(
    "Missing env vars. Need GMAIL_OAUTH_CLIENT_ID, GMAIL_OAUTH_CLIENT_SECRET, GMAIL_OAUTH_REDIRECT_URI."
  );
}

const dataDir = process.env.DATA_DIR ?? "data";
const port = Number(new URL(redirectUri).port || 3000);
const redirectPath = new URL(redirectUri).pathname || "/oauth2callback";

const oauth2Client = new google.auth.OAuth2(
  clientId,
  clientSecret,
  redirectUri
);

const app = express();

app.get(redirectPath, async (req, res) => {
  const code = req.query.code as string | undefined;
  if (!code) {
    res.status(400).send("Missing code in OAuth callback.");
    return;
  }

  try {
    const { tokens } = await oauth2Client.getToken(code);
    const refreshToken = tokens.refresh_token;
    if (!refreshToken) {
      // Some providers only show refresh_token once; prompt consent may need to be retried.
      res.status(500).send("No refresh_token returned. Try again with prompt=consent.");
      return;
    }

    fs.mkdirSync(dataDir, { recursive: true });
    const outPath = path.join(dataDir, "gmail-refresh-token.json");
    fs.writeFileSync(outPath, JSON.stringify({ refreshToken }, null, 2), "utf8");

    console.log("\n==== Gmail refresh_token obtained ====");
    console.log(refreshToken);
    console.log("Saved to:", outPath);
    console.log("Set it as GMAIL_REFRESH_TOKEN in your .env");

    res.status(200).send(
      "Success! You can close this tab. The refresh_token was printed to the console."
    );
  } catch (err: any) {
    console.error(err);
    res.status(500).send("OAuth token exchange failed. Check console logs.");
  } finally {
    // Best-effort shutdown after callback.
    setTimeout(() => process.exit(0), 500);
  }
});

app.listen(port, () => {
  const url = oauth2Client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: GMAIL_SCOPES,
  });

  console.log("Open this URL in your browser to authorize Gmail:");
  console.log(url);
  console.log(`Waiting for callback at: http://localhost:${port}${redirectPath}`);
});

