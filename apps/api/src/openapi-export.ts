/** Writes docs/api/openapi.json and a Postman collection generated from the same route table. */
import fs from "node:fs";
import path from "node:path";
import { openapi, ROUTES } from "./openapi";

// Run from apps/api (npm run openapi -w apps/api).
const out = path.resolve(process.cwd(), "../../docs/api");
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "openapi.json"), JSON.stringify(openapi, null, 2));

const folders = new Map<string, any[]>();
for (const [method, p, tag, summary, , example] of ROUTES) {
  const url = p.replace(/\{(\w+)\}/g, ":$1");
  const item = {
    name: summary,
    request: {
      method: method.toUpperCase(),
      header: [{ key: "Content-Type", value: "application/json" }, ...(p.includes("webhooks") ? [{ key: "X-Signature", value: "{{asnSignature}}" }] : [])],
      auth: p.startsWith("/auth/login") || p.startsWith("/auth/refresh") || p.includes("webhooks") ? { type: "noauth" } : undefined,
      url: { raw: `{{baseUrl}}${url}`, host: ["{{baseUrl}}"], path: url.split("/").filter(Boolean), variable: [...p.matchAll(/\{(\w+)\}/g)].map((m) => ({ key: m[1], value: "" })) },
      ...(example ? { body: { mode: "raw", raw: JSON.stringify(example, null, 2) } } : {}),
    },
    ...(p === "/auth/login" ? { event: [{ listen: "test", script: { exec: ["const d = pm.response.json().data;", "pm.collectionVariables.set('accessToken', d.accessToken);", "pm.collectionVariables.set('refreshToken', d.refreshToken);"] } }] } : {}),
  };
  folders.set(tag, [...(folders.get(tag) ?? []), item]);
}
const collection = {
  info: { name: "SupplySphere API v1", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json", description: "Generated from src/openapi.ts. Run 'Auth / Log in' first; the token is stored automatically." },
  auth: { type: "bearer", bearer: [{ key: "token", value: "{{accessToken}}", type: "string" }] },
  variable: [{ key: "baseUrl", value: "http://localhost:4000/api/v1" }, { key: "accessToken", value: "" }, { key: "refreshToken", value: "" }, { key: "asnSignature", value: "" }],
  item: [...folders.entries()].map(([name, item]) => ({ name, item })),
};
fs.writeFileSync(path.join(out, "SupplySphere.postman_collection.json"), JSON.stringify(collection, null, 2));
console.log(`Wrote ${ROUTES.length} routes to ${out}`);
