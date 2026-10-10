import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { administrationLab, adminRoot, modelFixture } from "../support/administration-agent-fixture.js";
import { administrationModelConfiguration } from "../../apps/service/src/agents/administration-model.js";

test("the example selects OpenRouter GPT-6 Luna without including a model key", async () => {
  const example = await readFile(".env.example", "utf8");
  assert.match(example, /^OPS_ADMIN_AGENT_MODEL=openai\/gpt-6-luna$/m);
  assert.match(example, /^OPENROUTER_API_KEY=$/m);
  const config = administrationModelConfiguration({ OPENROUTER_API_KEY: "Synthetic-model-key", OPS_ADMIN_AGENT_MODEL: "openai/gpt-6-luna" });
  assert.equal(config?.model, "openai/gpt-6-luna");
  assert.equal(config?.endpoint, "https://openrouter.ai/api/v1/chat/completions");
});

for (const model of ["openai/gpt-6-luna", "openai/gpt-4.1-mini"]) {
  test(`${model} plans through the HTTP provider and preserves approved originals after restart`, async t => {
    const provider = await modelFixture(); t.after(() => provider.close());
    const lab = await administrationLab(t, { administrationAgentModel: { endpoint: provider.endpoint, apiKey: provider.apiKey, model } });
    provider.enqueue({ intents: [{ kind: "create-tenant", name: "Luna Example Air" }] });
    const input = { requestId: randomUUID(), installationId: lab.installationId, goal: "Create tenant Luna Example Air." };
    const planned = await lab.client.request(`${adminRoot}/agent-tasks`, input, { headers: lab.headers });
    assert.equal(planned.status, 201, JSON.stringify(planned.body));
    assert.equal(planned.body.status, "awaiting-approval");
    assert.equal(planned.body.steps.length, 1);
    assert.equal(lab.service.store.get("SELECT 1 FROM tenants WHERE name='Luna Example Air'"), undefined);
    assert.equal(provider.requests.length, 1);
    const request = provider.requests[0]!;
    assert.equal(request.model, model);
    assert.equal(request.reasoning_effort, model === "openai/gpt-6-luna" ? "none" : undefined);
    assert.deepEqual(request.tool_choice, { type: "function", function: { name: "propose_administration" } });
    assert.equal(request.max_tokens, 1800);
    assert.equal(request.parallel_tool_calls, false);
    assert.equal(request.temperature, undefined);
    const approved = await lab.client.request(`${adminRoot}/agent-tasks/${planned.body.id}/approve`, { requestId: randomUUID(), expectedRevision: planned.body.revision, planDigest: planned.body.planDigest }, { headers: lab.headers });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    assert.equal(approved.body.receipts.length, 0);
    assert.equal(lab.service.store.get("SELECT 1 FROM tenants WHERE name='Luna Example Air'"), undefined);
    const executed = await lab.client.request(`${adminRoot}/agent-tasks/${planned.body.id}/execute`, { expectedRevision: approved.body.revision, planDigest: approved.body.planDigest, secrets: [] }, { headers: lab.headers });
    assert.equal(executed.status, 200, JSON.stringify(executed.body));
    assert.equal(executed.body.status, "completed");
    assert.equal(executed.body.receipts.length, 1);
    await lab.restart();
    const recovered = await lab.client.request(`${adminRoot}/agent-tasks`, input, { headers: lab.headers });
    assert.equal(recovered.status, 201, JSON.stringify(recovered.body));
    assert.equal(recovered.body.id, executed.body.id);
    assert.deepEqual(recovered.body.receipts, executed.body.receipts);
    assert.equal(provider.requests.length, 1, "Original recovery must not repeat the model call.");
    assert.equal(lab.service.store.get<{ count: number }>("SELECT COUNT(*) AS count FROM tenants WHERE name='Luna Example Air'")!.count, 1);
    const failedInput = { ...input, requestId: randomUUID(), goal: "Create tenant Unavailable Air." };
    const failed = await lab.client.request(`${adminRoot}/agent-tasks`, failedInput, { headers: lab.headers });
    assert.equal(failed.status, 503, JSON.stringify(failed.body));
    assert.equal(failed.body.error.code, "ADMIN_MODEL_UNAVAILABLE");
    assert.equal(provider.requests.length, 2);
    assert.equal(provider.requests[1]!.reasoning_effort, model === "openai/gpt-6-luna" ? "none" : undefined);
    assert.equal(lab.service.store.get("SELECT 1 FROM tenants WHERE name='Unavailable Air'"), undefined);
    const blocked = await lab.client.request(`${adminRoot}/agent-tasks`, failedInput, { headers: lab.headers });
    assert.equal(blocked.status, 201, JSON.stringify(blocked.body));
    assert.equal(blocked.body.status, "blocked");
    assert.deepEqual(blocked.body.steps, []); assert.deepEqual(blocked.body.receipts, []);
    assert.equal(provider.requests.length, 2, "Recovering the failed request must not call the provider again.");
    assert.equal(lab.service.store.get<{ count: number }>("SELECT COUNT(*) AS count FROM administration_workflows")!.count, 2);
    assert.equal(lab.service.store.get<{ count: number }>("SELECT COUNT(*) AS count FROM agent_actions")!.count, 1);
  });
}
