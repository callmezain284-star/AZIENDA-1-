import assert from "node:assert/strict";
import test from "node:test";
import { downloadOrderDraftThenSubmit } from "./orderSubmission.mjs";

test("order submission continues when downloading the draft fails", async () => {
  const downloadError = new Error("Download blocked");
  let submitted = false;
  let reportedError = null;

  const result = await downloadOrderDraftThenSubmit(
    async () => { throw downloadError; },
    async () => {
      submitted = true;
      return { reference: "ORD-1" };
    },
    (error) => { reportedError = error; },
  );

  assert.equal(submitted, true);
  assert.equal(reportedError, downloadError);
  assert.deepEqual(result, { reference: "ORD-1" });
});
