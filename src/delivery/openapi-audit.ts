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

/** What a document holds, so that "no finding" can be told from "nothing to check". */
export interface Coverage {
  title: string; version: string; openapi: string;
  /** How often each check had something to look at. 0: it says nothing about this document. */
  looked_at: Record<string, number>;
  operations: number;
  /** Parts that nobody has checked: references to other files, and callbacks or webhooks, with their places. */
  not_checked: string[];
}

type Json = Record<string, unknown>;
const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];

export const auditOpenApi = (document: unknown): Finding[] => examineOpenApi(document).findings;

/** The findings, and what they rest on. */
export function examineOpenApi(document: unknown): { findings: Finding[]; coverage: Coverage } {
  if (!isObject(document) || typeof document["openapi"] !== "string" || !document["openapi"].startsWith("3.") || !isObject(document["paths"])) {
    throw new Error("not an OpenAPI 3.x document: it needs an openapi version and paths");
  }
  const findings: Finding[] = [];
  const looked = Object.fromEntries(Object.keys(CHECKS).map((id) => [id, 0]));
  const look = (check: string) => { looked[check]!++; };
  const unchecked = new Set<string>();
  /** Something in another file. It is not here, so nothing may be said about it. */
  const elsewhere = (value: unknown, at: string): boolean => {
    if (!isObject(value) || typeof value["$ref"] !== "string" || value["$ref"].startsWith("#/")) return false;
    unchecked.add(`${at}: ${value["$ref"]}`);
    return true;
  };
  const components = isObject(document["components"]) ? document["components"] : {};
  const schemes = isObject(components["securitySchemes"]) ? components["securitySchemes"] : {};
  let operations = 0;
  const add = (check: string, location: string, message: string) => findings.push({ check, location, message });
  const seen = new Map<string, string>();

  for (const [path, entry] of Object.entries(document["paths"])) {
    const item = resolve(document, entry);
    if (elsewhere(item, `path ${path}`) || !isObject(item)) continue;
    for (const method of METHODS) {
      const operation = item[method];
      if (!isObject(operation)) continue;
      const at = `${method.toUpperCase()} ${path}`;
      operations++;
      for (const check of ["OA-01", "OA-02", "OA-06"]) look(check);
      if (operation["callbacks"] !== undefined) unchecked.add(`${at}: callbacks`);

      const id = operation["operationId"];
      if (typeof id !== "string" || !id) add("OA-01", at, "no operationId");
      else if (seen.has(id)) add("OA-01", at, `operationId "${id}" is already used by ${seen.get(id)}`);
      else seen.set(id, at);

      const responses = isObject(operation["responses"]) ? operation["responses"] : {};
      if (!Object.keys(responses).some((code) => /^([45]|default$)/.test(code))) add("OA-02", at, "no 4xx, 5xx or default response");
      for (const [code, value] of Object.entries(responses)) {
        const response = resolve(document, value);
        if (elsewhere(response, `${at}, response ${code}`)) continue;
        if (/^2/.test(code) && isObject(response) && isObject(response["content"])) look("OA-03");
        if (/^2/.test(code) && isObject(response) && lacksSchema(response["content"])) add("OA-03", at, `response ${code} has content without a schema`);
      }

      const body = resolve(document, operation["requestBody"]);
      const bodyElsewhere = elsewhere(body, `${at}, request body`);
      if (isObject(body) && !bodyElsewhere) look("OA-04");
      if (isObject(body) && !bodyElsewhere && (!isObject(body["content"]) || lacksSchema(body["content"]))) add("OA-04", at, "request body has no schema");

      const parameters = [item["parameters"], operation["parameters"]].flatMap((list) => (Array.isArray(list) ? list : []))
        .map((parameter) => resolve(document, parameter)).filter(isObject);
      // One that stands in another file could be the one that seems to be missing.
      const allHere = parameters.filter((parameter) => elsewhere(parameter, `${at}, parameter`)).length === 0;
      if (method === "post" && allHere) look("OA-05");
      if (method === "post" && allHere && !parameters.some((p) => p["in"] === "header" && String(p["name"]).toLowerCase() === "idempotency-key")) {
        add("OA-05", at, "a repeated request is not covered: no Idempotency-Key header");
      }
      if (operation["security"] === undefined && document["security"] === undefined) add("OA-06", at, "no security requirement, not even an explicit empty one");
      for (const name of requiredSchemes(operation["security"] ?? document["security"])) {
        if (!Object.hasOwn(schemes, name)) add("OA-06", at, `security scheme "${name}" is ${UNDECLARED}`);
      }
      for (const [, name] of path.matchAll(/\{([^}]+)\}/g)) {
        if (!allHere) continue;
        look("OA-07");
        if (!parameters.some((p) => p["in"] === "path" && p["name"] === name && p["required"] === true)) {
          add("OA-07", at, `path parameter "${name}" is not declared as required`);
        }
      }
    }
  }
  for (const { ref, location } of references(document)) {
    if (ref === "#") continue;
    if (!ref.startsWith("#/")) { unchecked.add(`${location}: ${ref}`); continue; }
    look("OA-08");
    if (resolve(document, { $ref: ref }) === undefined) add("OA-08", location, `${ref} does not exist`);
  }
  if (isObject(document["webhooks"]) && Object.keys(document["webhooks"]).length > 0) unchecked.add("webhooks");
  const info = isObject(document["info"]) ? document["info"] : {};
  return {
    findings: findings.sort((a, b) => compare(a.check, b.check) || compare(a.location, b.location) || compare(a.message, b.message)),
    coverage: { title: String(info["title"] ?? "without a title"), version: String(info["version"] ?? "without a version"), openapi: document["openapi"], looked_at: looked, operations, not_checked: distinct([...unchecked]) },
  };
}

/** The end of a finding that the standard itself asks for. */
const UNDECLARED = "not declared under components/securitySchemes";
/** Asked for by OpenAPI 3.x itself. Everything else is our advice, and a report says so. */
export const isMandatory = ({ check, message }: Finding): boolean => check === "OA-07" || check === "OA-08" || (check === "OA-01" && message !== "no operationId") || (check === "OA-06" && message.endsWith(UNDECLARED));

const requiredSchemes = (security: unknown): string[] => [...new Set((Array.isArray(security) ? security : []).filter(isObject).flatMap((entry) => Object.keys(entry)))];

/** The same reference in one operation is found twice, at the operation and at its place in the document. The first says more. */
const distinct = (places: string[]): string[] => {
  const named = places.filter((place) => !place.startsWith("#"));
  return [...named, ...places.filter((place) => place.startsWith("#") && !named.some((other) => other.slice(other.lastIndexOf(": ")) === place.slice(place.lastIndexOf(": "))))].sort();
};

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
    current = ref.slice(2).split("/").map((part) => decoded(part).replaceAll("~1", "/").replaceAll("~0", "~"))
      .reduce<unknown>((node, key) => ((isObject(node) || Array.isArray(node)) && Object.hasOwn(node, key) ? (node as Json)[key] : undefined), document);
  }
  return current;
}

/** A reference is a URI, so a brace in a path may be written as %7B. */
function decoded(part: string): string {
  try { return decodeURIComponent(part); } catch { return part; }
}

/** Every reference and its place. What stands in an example is data of the customer and refers to nothing. */
function references(node: unknown, location = "#"): { ref: string; location: string }[] {
  if (Array.isArray(node)) return node.flatMap((item, index) => references(item, `${location}/${index}`));
  if (!isObject(node)) return [];
  return Object.entries(node).flatMap(([key, value]) =>
    key === "example" && !location.endsWith("/properties") ? [] : key === "$ref" && typeof value === "string" ? [{ ref: value, location }] : references(value, `${location}/${key}`));
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
