// Server-only helpers for Ploomes CRM API.
// Docs: https://developers.ploomes.com/
const PLOOMES_BASE = "https://public-api2.ploomes.com";

function getKey(): string {
  const key = process.env.PLOOMES_USER_KEY;
  if (!key) throw new Error("PLOOMES_USER_KEY não configurado.");
  return key;
}

async function ploomesFetch(path: string, init?: RequestInit): Promise<unknown> {
  const url = `${PLOOMES_BASE}${path}`;
  const method = init?.method ?? "GET";
  const bodyPreview =
    typeof init?.body === "string" ? init.body.slice(0, 500) : "(no body)";
  console.log(`[ploomes] → ${method} ${url} body=${bodyPreview}`);
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "User-Key": getKey(),
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  console.log(
    `[ploomes] ← ${method} ${url} status=${res.status} body=${text.slice(0, 500)}`,
  );
  if (!res.ok) {
    throw new Error(`Ploomes ${res.status} em ${method} ${path}: ${text.slice(0, 300)}`);
  }
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`Ploomes resposta inválida: ${text.slice(0, 200)}`);
  }
}

export type PloomesContact = {
  Id: number;
  Name?: string;
  Email?: string | null;
  CNPJ?: string | null;
};

export async function findContactByCnpj(cnpj: string): Promise<PloomesContact | null> {
  const filter = encodeURIComponent(`CNPJ eq '${cnpj}'`);
  const j = (await ploomesFetch(`/Contacts?$filter=${filter}&$top=1`)) as {
    value?: PloomesContact[];
  };
  return j.value?.[0] ?? null;
}

export async function createContact(input: {
  name: string;
  cnpj: string;
  email?: string | null;
  city?: string | null;
  street?: string | null;
  neighborhood?: string | null;
  zip?: string | null;
  stateShort?: string | null;
}): Promise<PloomesContact> {
  const body: Record<string, unknown> = {
    Name: input.name,
    CNPJ: input.cnpj,
    TypeId: 2, // 2 = Pessoa Jurídica no Ploomes
  };
  if (input.email) body.Email = input.email;
  if (input.street) body.StreetAddress = input.street;
  if (input.neighborhood) body.Neighborhood = input.neighborhood;
  if (input.zip) body.ZipCode = input.zip;
  const j = (await ploomesFetch(`/Contacts`, {
    method: "POST",
    body: JSON.stringify(body),
  })) as { value?: PloomesContact[] };
  const created = j.value?.[0];
  if (!created) throw new Error("Ploomes não retornou contato criado.");
  return created;
}

export async function upsertContact(input: {
  name: string;
  cnpj: string;
  email?: string | null;
  street?: string | null;
  neighborhood?: string | null;
  zip?: string | null;
}): Promise<PloomesContact> {
  const existing = await findContactByCnpj(input.cnpj);
  if (existing) return existing;
  return createContact(input);
}

export type PloomesDeal = { Id: number; Title?: string };

export async function createDeal(input: {
  contactId: number;
  title: string;
  pipelineName?: string;
}): Promise<PloomesDeal> {
  // O usuário pediu pipeline "Contratos"; o Ploomes usa PipelineId numérico.
  // Como não temos o Id, criamos o deal só com ContactId + Title.
  // O pipeline padrão do usuário será usado; ajuste depois em /admin/integracoes.
  const body = {
    Title: input.title,
    ContactId: input.contactId,
  };
  const j = (await ploomesFetch(`/Deals`, {
    method: "POST",
    body: JSON.stringify(body),
  })) as { value?: PloomesDeal[] };
  const created = j.value?.[0];
  if (!created) throw new Error("Ploomes não retornou deal criado.");
  return created;
}

// ---------------- Documentos (templates) ----------------

export type PloomesDocument = { Id: number; Name?: string };

// ID fixo do template "template_locacao_padrao" no Ploomes.
export const CONTRACT_TEMPLATE_ID = 40136140;

// Campo customizado do produto no documento onde vai o número de série.
export const SERIAL_FIELD_KEY =
  "document_product_832074BA-1D9C-45DF-A409-486A2361B715";

export type DocumentEquipment = { name: string; serial_number: string };

export type PloomesProduct = { Id: number; Name?: string };

/** Busca o produto no Ploomes pelo nome exato. Lança se não existir. */
export async function resolveProductByName(name: string): Promise<PloomesProduct> {
  const clean = name.trim();
  if (!clean) throw new Error("Equipamento sem nome não pode ser vinculado.");
  const qs = new URLSearchParams({
    $filter: `Name eq '${clean.replace(/'/g, "''")}'`,
    $top: "1",
  });
  const j = (await ploomesFetch(`/Products?${qs.toString()}`)) as {
    value?: PloomesProduct[];
  };
  const found = j.value?.[0];
  if (!found?.Id) {
    throw new Error(`Produto não encontrado no Ploomes: "${clean}".`);
  }
  return found;
}

/** Resolve todos os produtos ANTES de qualquer mutação no Ploomes. */
export async function resolveProducts(
  equipment: DocumentEquipment[],
): Promise<PloomesProduct[]> {
  const out: PloomesProduct[] = [];
  for (const item of equipment) {
    if (!item.serial_number?.trim()) {
      throw new Error(
        `Equipamento "${item.name}" sem número de série não pode ser vinculado.`,
      );
    }
    out.push(await resolveProductByName(item.name));
  }
  return out;
}

/** PATCH /Documents({id}) vinculando produtos + número de série. */
export async function linkDocumentProducts(
  documentId: number,
  equipment: DocumentEquipment[],
  products: PloomesProduct[],
): Promise<void> {
  const body = {
    Id: documentId,
    Sections: [
      {
        Code: 0,
        Total: 0,
        Products: equipment.map((item, index) => ({
          ProductId: products[index].Id,
          Ordination: index,
          Total: null,
          Parts: [],
          OtherProperties: [
            {
              FieldKey: SERIAL_FIELD_KEY,
              StringValue: item.serial_number.trim(),
            },
          ],
        })),
      },
    ],
  };
  await ploomesFetch(`/Documents(${documentId})`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

/** PATCH vazio força o Ploomes a regenerar o PDF com os produtos já vinculados. */
export async function regenerateDocument(documentId: number): Promise<void> {
  await ploomesFetch(`/Documents(${documentId})`, {
    method: "PATCH",
    body: JSON.stringify({}),
  });
}

export async function generateDocumentFromTemplate(input: {
  dealId: number;
  contactId: number;
  title?: string;
  equipment?: DocumentEquipment[];
}): Promise<PloomesDocument> {
  const equipment = input.equipment ?? [];
  // 2) Produtos resolvidos ANTES de criar o documento.
  const products = equipment.length ? await resolveProducts(equipment) : [];
  const body: Record<string, unknown> = {
    TemplateId: CONTRACT_TEMPLATE_ID,
    DealId: input.dealId,
    ContactId: input.contactId,
  };
  if (input.title) body.Name = input.title;
  const j = (await ploomesFetch("/Documents", {
    method: "POST",
    body: JSON.stringify(body),
  })) as { value?: PloomesDocument[] } | PloomesDocument;
  const created =
    (j as { value?: PloomesDocument[] }).value?.[0] ??
    ((j as PloomesDocument).Id ? (j as PloomesDocument) : null);
  if (!created) throw new Error("Ploomes não retornou documento gerado.");
  if (equipment.length) {
    await linkDocumentProducts(created.Id, equipment, products);
    await regenerateDocument(created.Id);
  }
  return created;
}

export async function generatePloomesDocument(
  dealId: number,
  contactId?: number,
  equipment: DocumentEquipment[] = [],
): Promise<number> {
  // Produtos resolvidos antes de qualquer mutação.
  const products = equipment.length ? await resolveProducts(equipment) : [];
  const body: Record<string, unknown> = {
    TemplateId: CONTRACT_TEMPLATE_ID,
    DealId: dealId,
  };
  if (contactId) body.ContactId = contactId;
  const json = await ploomesFetch("/Documents", {
    method: "POST",
    body: JSON.stringify(body),
  });
  const docId =
    (json as { value?: { Id?: number }[]; Id?: number }).value?.[0]?.Id ??
    (json as { Id?: number }).Id;
  if (!docId) {
    throw new Error(
      `Ploomes não retornou documento gerado. Resposta: ${JSON.stringify(json).slice(0, 300)}`,
    );
  }
  if (equipment.length) {
    await linkDocumentProducts(docId, equipment, products);
    await regenerateDocument(docId);
  }
  return docId;
}

// ---------------- Download do binário do documento ----------------
//
// A documentação pública do Ploomes (https://developers.ploomes.com/?lang=en)
// lista para Documents apenas GET/POST/PATCH/DELETE (OData padrão). Não existe
// endpoint documentado do tipo `/Documents({id})/$value`; portanto NÃO
// inventamos rota. A estratégia é: buscar a entidade Document via GET
// `/Documents?$filter=Id eq {id}&$top=1` e procurar por campos que exponham a
// URL ou o caminho do arquivo gerado. A API real retorna 400 para
// `$expand=Attachments` em Documents, então não usamos expand aqui. Se nada
// for encontrado, registramos apenas os *nomes* dos campos vistos (nunca
// conteúdo/chaves) e deixamos claro qual dado/endpoint está faltando.

export type DocumentBinary = {
  filename: string;
  contentBase64: string;
  contentType: string;
};

export type DocumentBinaryResult =
  | { ok: true; binary: DocumentBinary; fieldSource: string }
  | {
      ok: false;
      reason: string;
      fieldsSeen: string[];
      attachmentFields: string[];
      documentSnapshot?: Record<string, unknown>;
      attachmentSnapshot?: Record<string, unknown>;
    };

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB
const DEFAULT_DOCUMENT_POLL_ATTEMPTS = 6;
const DEFAULT_DOCUMENT_POLL_INITIAL_DELAY_MS = 1_000;
const DEFAULT_DOCUMENT_POLL_MAX_DELAY_MS = 8_000;

const CANDIDATE_URL_FIELDS = [
  "DocumentUrl",
  "Url",
  "PdfUrl",
  "FileUrl",
  "DownloadUrl",
  "PublicUrl",
  "Link",
  "AttachmentUrl",
  "FilePath",
  "Path",
];

// Snapshot primitive/scalar values from a Ploomes object for diagnostic
// logging. Skips very long strings (likely base64/HTML) and nested objects.
function snapshotPrimitives(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === null) { out[k] = null; continue; }
    const t = typeof v;
    if (t === "number" || t === "boolean") { out[k] = v; continue; }
    if (t === "string") {
      const s = v as string;
      out[k] = s.length > 200 ? `${s.slice(0, 60)}…(len=${s.length})` : s;
      continue;
    }
    if (Array.isArray(v)) { out[k] = `array(len=${v.length})`; continue; }
    if (t === "object") { out[k] = `object(keys=${Object.keys(v as object).length})`; continue; }
  }
  return out;
}

function sanitizeFilename(name: string): string {
  const cleaned = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  return (cleaned || "Contrato").slice(0, 80);
}

function classifyContentType(ct: string): { ok: boolean; ext: "pdf" | "docx" | null } {
  const c = ct.toLowerCase();
  if (c.includes("application/pdf")) return { ok: true, ext: "pdf" };
  if (
    c.includes("officedocument.wordprocessingml") ||
    c.includes("application/msword")
  ) {
    return { ok: true, ext: "docx" };
  }
  return { ok: false, ext: null };
}

export async function downloadBinary(
  url: string,
  useKey: boolean,
): Promise<{ bytes: Uint8Array; contentType: string; status: number }> {
  const headers: Record<string, string> = { Accept: "*/*" };
  // Só anexamos User-Key quando o host é da API do Ploomes; URLs assinadas
  // (ex.: S3/Azure) já vêm autenticadas na querystring.
  const isPloomesHost = /(^|\.)ploomes\.com$/i.test(new URL(url).hostname);
  if (useKey && isPloomesHost) headers["User-Key"] = getKey();
  const res = await fetch(url, { headers, redirect: "follow" });
  const contentType = res.headers.get("content-type") ?? "";
  const contentLengthHeader = res.headers.get("content-length");
  const declared = contentLengthHeader ? parseInt(contentLengthHeader, 10) : 0;
  if (declared && declared > MAX_ATTACHMENT_BYTES) {
    throw new Error(
      `arquivo excede 10 MB (Content-Length=${declared} bytes)`,
    );
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ao baixar binário`);
  }
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new Error(`arquivo excede 10 MB (${buf.byteLength} bytes)`);
  }
  return { bytes: buf, contentType, status: res.status };
}

function toBase64(bytes: Uint8Array): string {
  // nodejs_compat está habilitado no Worker → Buffer disponível.
  return Buffer.from(bytes).toString("base64");
}

export async function probePloomesDocumentShape(
  documentId: number,
): Promise<{
  found: boolean;
  fieldsSeen: string[];
  attachmentsCount: number;
  attachmentFields: string[];
}> {
  const qs = new URLSearchParams({
    $filter: `Id eq ${documentId}`,
    $top: "1",
  });
  const json = (await ploomesFetch(
    `/Documents?${qs.toString()}`,
  )) as { value?: Record<string, unknown>[] };
  const doc = json.value?.[0];
  if (!doc) {
    return { found: false, fieldsSeen: [], attachmentsCount: 0, attachmentFields: [] };
  }
  return {
    found: true,
    fieldsSeen: Object.keys(doc),
    attachmentsCount: 0,
    attachmentFields: [],
  };
}

async function wait(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function shouldRetryDocumentBinary(result: DocumentBinaryResult): boolean {
  if (result.ok) return false;
  return (
    result.reason.includes("não encontrado") ||
    result.reason.includes("Nenhum campo com URL/binário")
  );
}

async function fetchPloomesDocumentBinaryOnce(
  documentId: number,
  clientName: string,
): Promise<DocumentBinaryResult> {
  // A API real do Ploomes retorna 400 quando pedimos $expand=Attachments em
  // /Documents; o binário do PDF vem no próprio campo DocumentUrl (Azure Blob
  // com SAS). Portanto pedimos apenas o filtro + $top=1.
  const qs = new URLSearchParams({
    $filter: `Id eq ${documentId}`,
    $top: "1",
  });
  const path = `/Documents?${qs.toString()}`;

  let json: { value?: Record<string, unknown>[] };
  try {
    json = (await ploomesFetch(path)) as { value?: Record<string, unknown>[] };
  } catch (e) {
    return {
      ok: false,
      reason: `GET /Documents falhou: ${(e as Error).message}`,
      fieldsSeen: [],
      attachmentFields: [],
    };
  }

  const doc = json.value?.[0];
  if (!doc) {
    return {
      ok: false,
      reason: `Documento Id=${documentId} não encontrado em GET /Documents`,
      fieldsSeen: [],
      attachmentFields: [],
    };
  }

  const fieldsSeen = Object.keys(doc);
  const attachmentFields: string[] = [];
  console.log(
    `[ploomes] Document ${documentId} shape fields=${JSON.stringify(fieldsSeen)}`,
  );

  const safeName = sanitizeFilename(clientName);
  const tryFields: { source: string; obj: Record<string, unknown> }[] = [
    { source: "Document", obj: doc },
  ];

  for (const { source, obj } of tryFields) {
    for (const key of CANDIDATE_URL_FIELDS) {
      const v = obj[key];
      if (typeof v !== "string") continue;
      if (!/^https?:\/\//i.test(v)) continue;
      try {
        const { bytes, contentType, status } = await downloadBinary(v, true);
        const check = classifyContentType(contentType);
        // PDF magic signature: %PDF-
        const looksLikePdf =
          check.ext === "pdf" &&
          bytes.byteLength >= 5 &&
          bytes[0] === 0x25 &&
          bytes[1] === 0x50 &&
          bytes[2] === 0x44 &&
          bytes[3] === 0x46 &&
          bytes[4] === 0x2d;
        // DOCX = ZIP: PK\x03\x04
        const looksLikeDocx =
          check.ext === "docx" &&
          bytes.byteLength >= 4 &&
          bytes[0] === 0x50 &&
          bytes[1] === 0x4b &&
          bytes[2] === 0x03 &&
          bytes[3] === 0x04;
        console.log(
          `[ploomes] tentativa download ${source}.${key} status=${status} content-type=${contentType} bytes=${bytes.byteLength} ok=${check.ok} magic=${looksLikePdf || looksLikeDocx}`,
        );
        if (!check.ok) continue;
        if (check.ext === "pdf" && !looksLikePdf) continue;
        if (check.ext === "docx" && !looksLikeDocx) continue;
        return {
          ok: true,
          binary: {
            filename: `Contrato-${safeName}.${check.ext}`,
            contentBase64: toBase64(bytes),
            contentType,
          },
          fieldSource: `${source}.${key}`,
        };
      } catch (e) {
        console.log(
          `[ploomes] falha ao baixar via ${source}.${key}: ${(e as Error).message}`,
        );
      }
    }
  }

  return {
    ok: false,
    reason:
      "Nenhum campo com URL/binário PDF ou DOCX encontrado na resposta do Ploomes /Documents. Verifique se DocumentUrl foi populado.",
    fieldsSeen,
    attachmentFields,
    documentSnapshot: snapshotPrimitives(doc),
    attachmentSnapshot: undefined,
  };
}

export async function fetchPloomesDocumentBinary(
  documentId: number,
  clientName: string,
  options: { maxAttempts?: number; initialDelayMs?: number; maxDelayMs?: number } = {},
): Promise<DocumentBinaryResult> {
  const maxAttempts = Math.max(1, Math.floor(options.maxAttempts ?? DEFAULT_DOCUMENT_POLL_ATTEMPTS));
  const initialDelayMs = Math.max(0, options.initialDelayMs ?? DEFAULT_DOCUMENT_POLL_INITIAL_DELAY_MS);
  const maxDelayMs = Math.max(initialDelayMs, options.maxDelayMs ?? DEFAULT_DOCUMENT_POLL_MAX_DELAY_MS);
  let delayMs = initialDelayMs;
  let last: DocumentBinaryResult | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const result = await fetchPloomesDocumentBinaryOnce(documentId, clientName);
    if (result.ok) return result;
    last = result;
    if (!shouldRetryDocumentBinary(result) || attempt === maxAttempts) break;
    console.log(
      `[ploomes] DocumentUrl indisponível para Document ${documentId}; tentativa ${attempt}/${maxAttempts}, aguardando ${delayMs}ms`,
    );
    await wait(delayMs);
    delayMs = Math.min(maxDelayMs, Math.max(1, delayMs * 2));
  }

  if (last && !last.ok && shouldRetryDocumentBinary(last)) {
    return {
      ...last,
      reason: `DocumentUrl/PDF real não ficou disponível após ${maxAttempts} tentativa(s). ${last.reason}`,
    };
  }
  return last ?? {
    ok: false,
    reason: "Falha inesperada ao buscar documento Ploomes.",
    fieldsSeen: [],
    attachmentFields: [],
  };
}