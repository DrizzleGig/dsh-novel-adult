/**
 * Typert remote 契约：成人向写作面板。
 * client.js 里有一份镜像，两边必须保持一致（改这里就要同步改那边）。
 */

const scalar = (validate) => ({
  parse(value) {
    validate(value);
    return value;
  },
  safeParse(value) {
    try {
      validate(value);
      return { success: true, data: value };
    } catch (error) {
      return { success: false, error };
    }
  },
});

const sessionIdSchema = scalar((v) => {
  if (typeof v !== "string" || v.length === 0) throw new Error("sessionId must be a non-empty string");
});
const jsonObjectSchema = scalar((v) => {
  if (v === null || typeof v !== "object" || Array.isArray(v)) throw new Error("options must be a JSON object");
});
const resultSchema = scalar((v) => {
  if (v === null || typeof v !== "object") throw new Error("result must be a JSON object");
});

const codec = (typeSymbol, schema) => ({ mode: "strict", typeSymbol, create: () => schema });
const param = (name, schema) => ({ name, wire: name, source: "json", codec: codec(name, schema) });

const invocation = (method, params) => ({
  id: `dsh-novel-adult#adultPanel/${method}`,
  namespace: "adultPanel",
  service: "adultPanel",
  method,
  invocation: { kind: "direct" },
  parameters: [param("sessionId", sessionIdSchema), ...params],
  result: codec("AdultResult", resultSchema),
});

export const DESCRIPTORS = [
  invocation("status", []),
  invocation("setMode", [param("options", jsonObjectSchema)]),
  invocation("setConsent", [param("options", jsonObjectSchema)]),
  invocation("listProfiles", []),
  invocation("importSamples", [param("options", jsonObjectSchema)]),
  invocation("saveProfile", [param("options", jsonObjectSchema)]),
  invocation("deleteProfile", [param("options", jsonObjectSchema)]),
  invocation("selectProfile", [param("options", jsonObjectSchema)]),
  invocation("previewPrompt", []),
  invocation("syncStatus", [param("options", jsonObjectSchema)]),
  invocation("setTurn", [param("options", jsonObjectSchema)]),
  invocation("useRevision", [param("options", jsonObjectSchema)]),
  invocation("reviewText", [param("options", jsonObjectSchema)]),
];

/** 面板对外暴露的方法名（client 侧用来校验镜像是否漏项）。 */
export const METHODS = DESCRIPTORS.map((descriptor) => descriptor.method);
