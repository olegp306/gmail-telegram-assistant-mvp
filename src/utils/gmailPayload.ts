import { base64UrlDecodeToString } from "./base64url";
import { EmailAddressHeader } from "../types";

export function getHeaderValue(
  headers: Array<{ name?: string; value?: string }> | undefined,
  name: string
): string | undefined {
  if (!headers) return undefined;
  const h = headers.find(
    (x) => (x.name ?? "").toLowerCase() === name.toLowerCase()
  );
  return h?.value;
}

export function parseSingleEmailAddress(headerValue?: string): EmailAddressHeader {
  if (!headerValue) return {};
  // Examples: "Name <email@domain>" or "email@domain"
  const angle = headerValue.match(/<([^>]+)>/);
  if (angle?.[1]) {
    const email = angle[1].trim();
    const name = headerValue.replace(angle[0], "").trim().replace(/^"|"$/g, "");
    return { name: name || undefined, email, raw: headerValue };
  }
  // Fallback to last token that looks like an email
  const emailMatch = headerValue.match(
    /([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i
  );
  if (emailMatch?.[1]) {
    return { email: emailMatch[1], raw: headerValue };
  }
  return { raw: headerValue };
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<\/?[^>]+(>|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeBodyData(data?: string): string | null {
  if (!data) return null;
  try {
    return base64UrlDecodeToString(data);
  } catch {
    return null;
  }
}

function findBestTextPart(payload: any): {
  text: string | null;
  html: string | null;
} {
  const parts: any[] = payload?.parts ?? [];
  const mimeType: string | undefined = payload?.mimeType;
  const bodyData: string | undefined = payload?.body?.data;

  // Leaf part
  if ((!parts || parts.length === 0) && mimeType) {
    if (mimeType === "text/plain") {
      return { text: decodeBodyData(bodyData), html: null };
    }
    if (mimeType === "text/html") {
      return { text: null, html: decodeBodyData(bodyData) };
    }
  }

  // Multipart: search recursively
  for (const p of parts) {
    const result = findBestTextPart(p);
    if (result.text) return result;
  }
  for (const p of parts) {
    const result = findBestTextPart(p);
    if (result.html) return result;
  }

  return { text: null, html: null };
}

export function parseGmailFullMessage(msg: any): {
  messageId: string;
  threadId: string;
  from: EmailAddressHeader;
  subject: string;
  date?: string;
  messageIdHeader?: string;
  references?: string;
  inReplyTo?: string;
  bodyText: string;
} {
  const headers = msg?.payload?.headers as any[] | undefined;
  const fromHeader = getHeaderValue(headers, "From");
  const subject = getHeaderValue(headers, "Subject") ?? "(no subject)";
  const date = getHeaderValue(headers, "Date");
  const messageIdHeader = getHeaderValue(headers, "Message-ID");
  const references = getHeaderValue(headers, "References");
  const inReplyTo = getHeaderValue(headers, "In-Reply-To");

  const bodyParts = findBestTextPart(msg?.payload);
  const text = bodyParts.text ?? (bodyParts.html ? stripHtml(bodyParts.html) : null);

  return {
    messageId: msg.id,
    threadId: msg.threadId,
    from: parseSingleEmailAddress(fromHeader),
    subject,
    date,
    messageIdHeader,
    references,
    inReplyTo,
    bodyText: (text ?? "").trim(),
  };
}

