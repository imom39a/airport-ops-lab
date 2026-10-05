import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateCustomerContracts } from "../../scripts/generate-customer-contracts.ts";

function assertReferencesResolve(document: Record<string, unknown>) {
  const walk = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    if ("$ref" in value) {
      const ref = String(value.$ref);
      assert.ok(ref.startsWith("#/"), `Expected a bundled reference: ${ref}`);
      let target: unknown = document;
      for (const part of ref.slice(2).split("/")) {
        assert.ok(target && typeof target === "object", `Unresolved reference: ${ref}`);
        target = (target as Record<string, unknown>)[part.replace(/~1/g, "/").replace(/~0/g, "~")];
      }
      assert.notEqual(target, undefined, `Unresolved reference: ${ref}`);
    }
    for (const child of Object.values(value)) walk(child);
  };
  walk(document);
}

test("contract generation validates examples before publishing deterministic schema and protocol artifacts", async () => {
  const output = await mkdtemp(join(tmpdir(), "customer-contract-artifacts-"));
  try {
    await assert.rejects(generateCustomerContracts(output, { examples: { localEdit: { operationId: "invalid", actionGate: "board" } } }));
    assert.deepEqual(await readdir(output), [], "Invalid executable examples cannot publish partial artifacts.");
    const generated = await generateCustomerContracts(output);
    assert.deepEqual(generated.files.sort(), ["events.sse", "examples.json", "openapi.json", "schema.json"]);
    const schema = JSON.parse(await readFile(join(output, "schema.json"), "utf8"));
    assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
    assert.equal(schema.$defs.LocalEditRequest.additionalProperties, false);
    assertReferencesResolve(schema);
    const openapi = JSON.parse(await readFile(join(output, "openapi.json"), "utf8"));
    assert.equal(openapi.openapi, "3.1.0");
    assertReferencesResolve(openapi);
    assert.ok(openapi.paths["/api/v1/platform/workspaces/{workspaceId}/customer-schema/edits"].post.responses["201"]);
    assert.ok(openapi.paths["/api/v1/platform/workspaces/{workspaceId}/customer-schema/field-catalog"].get.responses["200"]);
    assert.equal(schema.$defs.CustomerFieldCatalog.additionalProperties, false);
    const catalogFields = schema.$defs.CustomerFieldCatalog.properties.fields;
    const catalogFieldArray = catalogFields.$ref ? catalogFields.$ref.slice(2).split("/").reduce((node: any, part: string) => node[part], schema) : catalogFields;
    assert.equal(catalogFieldArray.maxItems, 200);
    const before = await readFile(join(output, "examples.json"), "utf8");
    const examples = JSON.parse(before).examples;
    await assert.rejects(generateCustomerContracts(output, { examples: { snapshotEvent: { ...examples.snapshotEvent.value, id: "different-generation-cursor" } } }));
    assert.equal(await readFile(join(output, "examples.json"), "utf8"), before);
    assert.equal((await generateCustomerContracts(output, { check: true })).exampleCount, generated.exampleCount);
    assert.equal(await readFile(join(output, "examples.json"), "utf8"), before);
  } finally { await rm(output, { recursive: true, force: true }); }
});
