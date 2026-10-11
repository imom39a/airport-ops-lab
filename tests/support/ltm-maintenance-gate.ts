import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { customerProjectionSchema, customerSchemaContextSchema, gateScopePayloadSchema, type FieldDefinition } from "@airline/contracts";
import { ltmEnvironmentFixture, operationsPath } from "./ltm-environment-fixture.js";
import { taskMutation } from "./agent-task-fixture.js";
import { gateTaskPermissions, gateTaskConstraints } from "./agent-gate-fixture.js";

/** Named public setup for separately retained local and delegated effects. */
export async function maintenanceGateSetup(fixture: Awaited<ReturnType<typeof ltmEnvironmentFixture>>, runId: string) {
  const actor = await fixture.client("facilitator"),
    admin = await fixture.client("administrator"),
    workspaceId = fixture.resources.workspaces.operations.workspaceId,
    tenantId = fixture.resources.tenantId;
  const schemaRoot = `${operationsPath}/platform/workspaces/${workspaceId}/customer-schema`,
    params = new URLSearchParams({
      runId,
      namespace: `synthetic:${runId}`
    }),
    selected = (route: string) => `${schemaRoot}/${route}?${params}`;
  const permissions = ["customer.assistance.read", "customer.assistance.write", "customer.assistance.ai"];
  for (const id of permissions) {
    const result = await admin.client.request(schemaRoot + "/registry", {
      id,
      label: id
    }, {
      headers: admin.headers
    });
    assert.equal(result.status, 201, JSON.stringify(result.body));
  }
  const namespace = `custom.${tenantId}`,
    field: FieldDefinition = {
      fieldId: `${namespace}.passengerLeg.assistance-owner`,
      namespace,
      tenantId,
      entityKind: "passengerLeg",
      definitionRevision: 1,
      label: "Assistance owner",
      meaning: "Synthetic local coordination assignment.",
      owner: "local",
      localScope: "tenant",
      type: {
        kind: "reference",
        targetKinds: ["staffActor"],
        namespace: "tenant-staff",
        cardinality: "one",
        lifecycle: "unavailable-on-missing"
      },
      nullable: true,
      applicability: {
        airlines: ["LTM"],
        stations: ["JFK"],
        workspaceIds: []
      },
      permissions: {
        read: [permissions[0]!],
        write: [permissions[1]!],
        search: [],
        export: [],
        ai: [permissions[2]!]
      },
      dependencies: [],
      lifecycle: "active"
    };
  const published = await admin.client.request(selected("publish"), {
    expectedActiveRevision: 0,
    bundle: {
      contractVersion: 1,
      tenantId,
      bundleId: "ltm-maintenance-assistance",
      revision: 1,
      fields: [field],
      forms: [],
      layouts: [],
      packs: [],
      mappings: []
    }
  }, {
    headers: admin.headers
  });
  assert.equal(published.status, 201, JSON.stringify(published.body));
  for (const account of [actor, admin]) {
    const result = await admin.client.request(selected("grants"), {
      actorId: account.actorId,
      permissions: ["schema.preview", "staff.reference.read", ...permissions],
      airlines: ["LTM"],
      stations: ["JFK"]
    }, {
      headers: admin.headers
    });
    assert.equal(result.status, 201, JSON.stringify(result.body));
  }
  const context = customerSchemaContextSchema.parse((await actor.client.request(selected("context"))).body);
  const query = {
    contractVersion: 1,
    kind: "passengerLeg",
    fields: {
      required: [field.fieldId],
      optional: []
    },
    filters: [],
    sorts: [],
    limit: 100,
    reader: {
      versions: [1],
      features: []
    }
  };
  async function row(passengerLegId: string) {
    let cursor: string | undefined;
    for (let page = 0; page < 16; page++) {
      const reply = await actor.client.request(selected("query"), {
        ...query,
        ...(cursor ? {
          cursor
        } : {})
      }, {
        headers: actor.headers
      });
      assert.equal(reply.status, 200, JSON.stringify(reply.body));
      const projection = customerProjectionSchema.parse(reply.body),
        found = projection.records.find(row => row.record.id === passengerLegId);
      if (found) return found;
      assert.ok(projection.nextCursor);
      cursor = projection.nextCursor;
    }
    throw Error("Exact canonical passenger leg was absent.");
  }
  const target = {
      kind: "workspace",
      tenantId,
      workspaceId
    },
    installed = await taskMutation(admin.client, "/agent-installations", {
      contractVersion: 1,
      requestId: randomUUID(),
      authorityTarget: target,
      profileId: "gate-operations.v1",
      profileVersion: 1
    });
  assert.equal(installed.status, 201, JSON.stringify(installed.body));
  const enabled = await taskMutation(admin.client, `/agent-installations/${installed.body.id}`, {
    contractVersion: 1,
    requestId: randomUUID(),
    expectedRevision: installed.body.revision,
    enabled: true
  }, "PATCH");
  assert.equal(enabled.status, 200, JSON.stringify(enabled.body));
  const grant = await taskMutation(admin.client, `/agent-installations/${installed.body.id}/grants/${actor.actorId}`, {
    contractVersion: 1,
    requestId: randomUUID(),
    expectedRevision: 0,
    permissions: gateTaskPermissions,
    domainConstraints: gateTaskConstraints
  }, "PUT");
  assert.equal(grant.status, 200, JSON.stringify(grant.body));
  async function create(remedy: "resolveSyntheticHold" | "assignAssistanceOwner") {
    const response = await actor.client.request("/api/v1/app/agent-tasks/scopes", {
      contractVersion: 1,
      profileId: "gate-operations.v1",
      authorityTarget: target,
      payload: {
        workspaceId,
        runId,
        flightLegId: "leg-102-20261004",
        passengerLegId: "pax-003-leg-102"
      }
    }, {
      headers: actor.headers
    });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const scope = response.body.scope ?? response.body;
    gateScopePayloadSchema.parse(scope.payload);
    const reply = await taskMutation(actor.client, "/agent-tasks", {
      contractVersion: 1,
      requestId: randomUUID(),
      installationId: installed.body.id,
      authorityTarget: target,
      profileId: "gate-operations.v1",
      scope,
      goal: "Apply the separately approved synthetic remedy.",
      recipeId: "gate.single-exception.v1",
      recipeVersion: 1,
      recipeInput: {
        requestedRemedies: [remedy]
      },
      mode: "resolve",
      mandate: {
        durationSeconds: 1800,
        allowedEffects: [`gate.${remedy}`]
      }
    });
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    return reply.body;
  }
  return {
    actor,
    admin,
    context,
    field,
    row,
    selected,
    create
  };
}
