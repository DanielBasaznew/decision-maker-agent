/**
 * A small readiness check for an OpenAPI 3.x description, given as parsed JSON. It is the reproducible evidence behind
 * the spec-readiness-audit product. It reads only the document: it calls no API and judges no business logic.
 */
export interface Finding {
  check: string;
  location: string;
  message: string;
}

export const CHECKS: Record<string, string> = {
  "OA-01": "Every operation has a unique operationId",
  "OA-02": "Every operation documents at least one error response",
  "OA-03": "Every success response with content has a schema",
  "OA-04": "Every request body has a schema",
  "OA-05": "Every POST documents an Idempotency-Key header, so a retry is safe",
  "OA-06": "Every operation states its security, or inherits it",
  "OA-07": "Every path parameter is declared, and is required",
  "OA-08": "Every local $ref points to something that exists",
};

type Json = Record<string, unknown>;
const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];

export function auditOpenApi(document: unknown): Finding[] {
  if (!isObject(document) || typeof document["openapi"] !== "string" || !document["openapi"].startsWith("3.") || !isObject(document["paths"])) {
    throw new Error("not an OpenAPI 3.x document: it needs an openapi version and paths");
  }
  const findings: Finding[] = [];
  const add = (check: string, location: string, message: string) => findings.push({ check, location, message });
  const seen = new Map<string, string>();

  for (const [path, item] of Object.entries(document["paths"])) {
    if (!isObject(item)) continue;
    for (const method of METHODS) {
      const operation = item[method];
      if (!isObject(operation)) continue;
      const at = `${method.toUpperCase()} ${path}`;

      const id = operation["operationId"];
      if (typeof id !== "string" || !id) add("OA-01", at, "no operationId");
      else if (seen.has(id)) add("OA-01", at, `operationId "${id}" is already used by ${seen.get(id)}`);
      else seen.set(id, at);

      const responses = isObject(operation["responses"]) ? operation["responses"] : {};
      if (!Object.keys(responses).some((code) => /^([45]|default$)/.test(code))) add("OA-02", at, "no 4xx, 5xx or default response");
      for (const [code, value] of Object.entries(responses)) {
        const response = resolve(document, value);
        if (/^2/.test(code) && isObject(response) && lacksSchema(response["content"])) add("OA-03", at, `response ${code} has content without a schema`);
      }

      const body = resolve(document, operation["requestBody"]);
      if (isObject(body) && (!isObject(body["content"]) || lacksSchema(body["content"]))) add("OA-04", at, "request body has no schema");

      const parameters = [item["parameters"], operation["parameters"]].flatMap((list) => (Array.isArray(list) ? list : []))
        .map((parameter) => resolve(document, parameter)).filter(isObject);
      if (method === "post" && !parameters.some((p) => p["in"] === "header" && String(p["name"]).toLowerCase() === "idempotency-key")) {
        add("OA-05", at, "a repeated request is not covered: no Idempotency-Key header");
      }
      if (operation["security"] === undefined && document["security"] === undefined) add("OA-06", at, "no security requirement, not even an explicit empty one");
      for (const [, name] of path.matchAll(/\{([^}]+)\}/g)) {
        if (!parameters.some((p) => p["in"] === "path" && p["name"] === name && p["required"] === true)) {
          add("OA-07", at, `path parameter "${name}" is not declared as required`);
        }
      }
    }
  }
  for (const { ref, location } of localRefs(document)) {
    if (resolve(document, { $ref: ref }) === undefined) add("OA-08", location, `${ref} does not exist`);
  }
  return findings.sort((a, b) => compare(a.check, b.check) || compare(a.location, b.location) || compare(a.message, b.message));
}

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function lacksSchema(content: unknown): boolean {
  return isObject(content) && Object.values(content).some((media) => !isObject(media) || media["schema"] === undefined);
}

/** Follows local references. Returns undefined when the target is missing or the references form a loop. */
function resolve(document: Json, value: unknown): unknown {
  let current = value;
  for (let hops = 0; isObject(current) && typeof current["$ref"] === "string"; hops++) {
    const ref = current["$ref"];
    if (!ref.startsWith("#/")) return current;
    if (hops > 20) return undefined;
    current = ref.slice(2).split("/").map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"))
      .reduce<unknown>((node, key) => (isObject(node) && Object.hasOwn(node, key) ? node[key] : undefined), document);
  }
  return current;
}

function localRefs(node: unknown, location = "#"): { ref: string; location: string }[] {
  if (Array.isArray(node)) return node.flatMap((item, index) => localRefs(item, `${location}/${index}`));
  if (!isObject(node)) return [];
  return Object.entries(node).flatMap(([key, value]) =>
    key === "$ref" && typeof value === "string" ? (value.startsWith("#/") ? [{ ref: value, location }] : []) : localRefs(value, `${location}/${key}`));
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
