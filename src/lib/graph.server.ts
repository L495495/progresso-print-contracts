// Server-only Microsoft Graph transactional email provider.
// Uses OAuth2 client credentials to obtain an access token and POSTs
// to /v1.0/users/{sender}/sendMail. Never logs tokens, secrets or
// attachment bytes. Only 202 Accepted is treated as success.

export type GraphAttachment = {
  filename: string;
  contentBase64: string;
  contentType: string;
};

export type GraphSendInput = {
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  attachments?: GraphAttachment[];
};

export type GraphEnv = {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  senderEmail: string;
};

export type GraphSendResult = {
  ok: true;
  provider: "microsoft_graph";
  status: 202;
  requestId: string | null;
};

export class GraphEnvError extends Error {
  readonly missing: string[];
  constructor(missing: string[]) {
    super(`Microsoft Graph não configurado. Variáveis ausentes: ${missing.join(", ")}`);
    this.name = "GraphEnvError";
    this.missing = missing;
  }
}

export class GraphSendError extends Error {
  readonly status: number;
  readonly requestId: string | null;
  readonly code: string | null;
  constructor(params: { status: number; code: string | null; requestId: string | null; message: string }) {
    super(params.message);
    this.name = "GraphSendError";
    this.status = params.status;
    this.requestId = params.requestId;
    this.code = params.code;
  }
}

// 25 MB is Graph's inline attachment limit; we cap far below.
export const GRAPH_MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

export function loadGraphEnv(source: Record<string, string | undefined> = process.env): GraphEnv {
  const tenantId = source.MICROSOFT_TENANT_ID?.trim();
  const clientId = source.MICROSOFT_CLIENT_ID?.trim();
  const clientSecret = source.MICROSOFT_CLIENT_SECRET?.trim();
  const senderEmail = source.MICROSOFT_SENDER_EMAIL?.trim();
  const missing: string[] = [];
  if (!tenantId) missing.push("MICROSOFT_TENANT_ID");
  if (!clientId) missing.push("MICROSOFT_CLIENT_ID");
  if (!clientSecret) missing.push("MICROSOFT_CLIENT_SECRET");
  if (!senderEmail) missing.push("MICROSOFT_SENDER_EMAIL");
  if (missing.length > 0) throw new GraphEnvError(missing);
  return {
    tenantId: tenantId!,
    clientId: clientId!,
    clientSecret: clientSecret!,
    senderEmail: senderEmail!,
  };
}

// Cache tokens per process; expiresAt is unix ms.
type CachedToken = { accessToken: string; expiresAt: number };
const tokenCache = new Map<string, CachedToken>();

function tokenCacheKey(env: GraphEnv): string {
  return `${env.tenantId}:${env.clientId}`;
}

export function __resetGraphTokenCache(): void {
  tokenCache.clear();
}

export async function getGraphAccessToken(
  env: GraphEnv,
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now,
): Promise<string> {
  const key = tokenCacheKey(env);
  const cached = tokenCache.get(key);
  if (cached && cached.expiresAt - 60_000 > now()) {
    return cached.accessToken;
  }

  const url = `https://login.microsoftonline.com/${encodeURIComponent(env.tenantId)}/oauth2/v2.0/token`;
  const body = new URLSearchParams({
    client_id: env.clientId,
    client_secret: env.clientSecret,
    scope: "https://graph.microsoft.com/.default",
    grant_type: "client_credentials",
  });

  const res = await fetchImpl(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });

  if (!res.ok) {
    // Do NOT log the response body verbatim — may echo client_id. Log status only.
    const errCode = safeErrorCode(await safeReadJson(res));
    throw new GraphSendError({
      status: res.status,
      code: errCode,
      requestId: res.headers.get("request-id"),
      message: `Falha ao obter token Microsoft Graph (HTTP ${res.status}${errCode ? ` · ${errCode}` : ""}).`,
    });
  }

  const json = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
    token_type?: string;
  };
  if (!json.access_token || typeof json.expires_in !== "number") {
    throw new GraphSendError({
      status: res.status,
      code: "invalid_token_response",
      requestId: res.headers.get("request-id"),
      message: "Resposta do endpoint de token sem access_token/expires_in.",
    });
  }

  tokenCache.set(key, {
    accessToken: json.access_token,
    expiresAt: now() + json.expires_in * 1000,
  });
  return json.access_token;
}

async function safeReadJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function safeErrorCode(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  if (typeof p.error === "string") return p.error;
  const err = p.error as Record<string, unknown> | undefined;
  if (err && typeof err.code === "string") return err.code;
  return null;
}

export function buildGraphSendMailPayload(input: GraphSendInput, env: GraphEnv): Record<string, unknown> {
  const totalAttachmentBytes = (input.attachments ?? []).reduce(
    (n, a) => n + Math.ceil((a.contentBase64.length * 3) / 4),
    0,
  );
  if (totalAttachmentBytes > GRAPH_MAX_ATTACHMENT_BYTES) {
    throw new GraphSendError({
      status: 0,
      code: "attachment_too_large",
      requestId: null,
      message: `Anexo excede ${GRAPH_MAX_ATTACHMENT_BYTES} bytes (soma dos anexos ≈ ${totalAttachmentBytes} bytes).`,
    });
  }

  const message: Record<string, unknown> = {
    subject: input.subject,
    body: { contentType: "HTML", content: input.html },
    toRecipients: [{ emailAddress: { address: input.to } }],
    from: { emailAddress: { address: env.senderEmail } },
    sender: { emailAddress: { address: env.senderEmail } },
  };
  if (input.replyTo) {
    message.replyTo = [{ emailAddress: { address: input.replyTo } }];
  }
  if (input.attachments && input.attachments.length > 0) {
    message.attachments = input.attachments.map((a) => ({
      "@odata.type": "#microsoft.graph.fileAttachment",
      name: a.filename,
      contentType: a.contentType,
      contentBytes: a.contentBase64,
    }));
  }
  return { message, saveToSentItems: true };
}

export async function sendGraphEmail(
  input: GraphSendInput,
  opts: { env?: GraphEnv; fetchImpl?: typeof fetch; now?: () => number } = {},
): Promise<GraphSendResult> {
  const env = opts.env ?? loadGraphEnv();
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;

  const accessToken = await getGraphAccessToken(env, fetchImpl, now);
  const payload = buildGraphSendMailPayload(input, env);

  const url = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(env.senderEmail)}/sendMail`;
  const res = await fetchImpl(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  const requestId =
    res.headers.get("request-id") ?? res.headers.get("client-request-id") ?? null;

  if (res.status === 202) {
    return { ok: true, provider: "microsoft_graph", status: 202, requestId };
  }

  const errBody = await safeReadJson(res);
  const code = safeErrorCode(errBody);
  throw new GraphSendError({
    status: res.status,
    code,
    requestId,
    message: `Microsoft Graph recusou o envio (HTTP ${res.status}${code ? ` · ${code}` : ""}).`,
  });
}