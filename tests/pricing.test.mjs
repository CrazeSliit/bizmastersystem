import assert from "node:assert/strict";
import test from "node:test";
import { calculate, anniversary, money } from "../lib/pricing.ts";
test("Large exact monetary amounts preserve their last cent", () => {
  assert.equal(money("987654321012345.67"), "LKR 987,654,321,012,345.67");
});
const item = { quantity: "1", price: "1", taxRate: "10", discount: "0", percentage: false };
test("T09 Exact document discount distribution and tax", () => {
  const result = calculate([item, item, item], "1", "50");
  assert.deepEqual(
    result.items.map((i) => i.allocated),
    ["0.33", "0.34", "0.33"],
  );
  assert.equal(result.total, "2.21");
  assert.equal(result.advance, "1.11");
  assert.equal(
    calculate([{ ...item, quantity: "2.5", discount: "10", percentage: true }]).total,
    "2.48",
  );
  for (const change of [{ quantity: "0" }, { discount: "1.01" }, { price: "-1" }, { taxRate: "101" }])
    assert.throws(() => calculate([{ ...item, ...change }]));
});
test("T22 Calendar anniversary stays anchored across leap years and month ends", () => {
  assert.equal(anniversary("2024-02-29", 12, 1), "2025-02-28");
  assert.equal(anniversary("2024-02-29", 12, 4), "2028-02-29");
  assert.equal(anniversary("2024-01-31", 1, 2), "2024-03-31");
});
