const RESEND_URL = "https://api.resend.com/emails";
const FROM = "Contratos Progresso Print <faturamento@progressoprint.com.br>";
const REPLY_TO = "faturamento@progressoprint.com.br";

export type SendEmailInput = {
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  attachments?: { filename: string; content: string; contentType?: string }[];
};

export async function sendResendEmail(input: SendEmailInput): Promise<{ id: string }> {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error("RESEND_API_KEY não configurada");

  const payload: Record<string, unknown> = {
    from: FROM,
    to: [input.to],
    subject: input.subject,
    html: input.html,
    reply_to: input.replyTo ?? REPLY_TO,
  };
  if (input.text) payload.text = input.text;
  if (input.attachments && input.attachments.length > 0) {
    payload.attachments = input.attachments.map((a) => ({
      filename: a.filename,
      content: a.content,
      ...(a.contentType ? { content_type: a.contentType } : {}),
    }));
  }

  const res = await fetch(RESEND_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Resend ${res.status}: ${body}`);
  }
  const json = (await res.json()) as { id: string };
  return json;
}