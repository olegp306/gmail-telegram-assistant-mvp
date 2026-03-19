import { google } from "googleapis";
import type { OAuth2Client } from "google-auth-library";

export const GMAIL_SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.send",
];

export function createOAuthClient(opts: {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  refreshToken: string;
}): OAuth2Client {
  const oauth2Client = new google.auth.OAuth2(
    opts.clientId,
    opts.clientSecret,
    opts.redirectUri
  );

  // Providing a refresh token lets googleapis automatically refresh access tokens.
  oauth2Client.setCredentials({ refresh_token: opts.refreshToken });
  return oauth2Client;
}

