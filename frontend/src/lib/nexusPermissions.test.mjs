import test from "node:test";
import assert from "node:assert/strict";

import { isNexusGlobalOwner, nexusBusinessAccess } from "./nexusPermissions.mjs";

test("workers can load operational widgets only for explicitly allowed ERP sections", () => {
  const access = nexusBusinessAccess({
    is_worker: true,
    role: "worker",
    allowed_sections: ["stock", "grv", "invoices", "customers", "orders"],
  });

  assert.deepEqual(access, {
    owner: false,
    stock: true,
    production: false,
    grvs: true,
  });
});

test("financial business summaries are reserved for an active owner role", () => {
  assert.equal(nexusBusinessAccess({ is_worker: true, is_owner: false }).owner, false);
  assert.equal(nexusBusinessAccess({ role: "owner", is_worker: true }).owner, true);
});

test("NEXUS access is limited to the primary Super IQ-FOAM owner, regardless of active company", () => {
  assert.equal(isNexusGlobalOwner({
    is_primary_owner: true,
    is_owner: true,
    is_worker: false,
    company_ids: ["superiqfoam", "imraan-plastics"],
    _active_company_id: "imraan-plastics",
  }), true);
  assert.equal(isNexusGlobalOwner({
    is_primary_owner: true,
    is_owner: false,
    company_ids: ["superiqfoam"],
  }), false);
  assert.equal(isNexusGlobalOwner({ is_primary_owner: false, company_ids: ["superiqfoam"] }), false);
  assert.equal(isNexusGlobalOwner({ is_primary_owner: true, is_worker: true, company_ids: ["superiqfoam"] }), false);
  assert.equal(isNexusGlobalOwner({ is_primary_owner: true, company_ids: ["imraan-plastics"] }), false);
});
