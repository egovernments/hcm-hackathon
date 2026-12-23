// What the data service's tables hold: no personal details, exact sums, no order that would tell when a visit was made.
import assert from "node:assert/strict"; import { test } from "node:test"; import { shape } from "../reporting.mjs";
const col = (name, type) => ({ name, type });
test("personal details stay behind; whether there is a phone number, and the age band, come instead", () => {
  const s = shape("fact_individual", [col("id", "VARCHAR"), col("mobilenumber", "VARCHAR"), col("dateofbirth", "DATE")], "w");
  assert.equal(s.create, '"id" Nullable(String), "has_mobile" Nullable(Bool), "age_band" Nullable(String)');
  assert.ok(!/"mobilenumber"|"dateofbirth"/.test(s.create + s.select));
});
test("single visits lose their order, other tables keep theirs", () => {
  assert.match(shape("fact_task", [col("id", "VARCHAR")], "w").order, /ORDER BY md5/); assert.equal(shape("fact_stock_day", [col("id", "VARCHAR")], "w").order, "");
});
test("fractions that are added up are decimals; an unknown type stops the load", () => {
  assert.match(shape("fact_performance", [col("target_people", "DOUBLE")], "w").create, /Decimal\(18, 6\)/);
  assert.throws(() => shape("fact_x", [col("a", "BLOB")], "w"), /fact_x.a BLOB/);
});
