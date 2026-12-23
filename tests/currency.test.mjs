// Unit tests for currencies on quotes, invoices and payments. Run with: npm run test:unit
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { currencyOf, formatMoney, inBase, isForeign, toBase } from "../src/lib/currency.ts";

const nb = (s) => s.replace(/\u00a0/g, " ");

describe("currencies", () => {
  test("records without a currency are in rupees, formatted as before", () => {
    assert.equal(currencyOf({}), "INR");
    assert.equal(currencyOf({ currency: "XYZ" }), "INR");
    assert.equal(formatMoney(150000), "₹1,50,000");
    assert.equal(formatMoney(150000.4, "INR"), "₹1,50,000");
    assert.equal(formatMoney(null), "—");
  });
  test("foreign amounts use their own sign, grouping and decimals", () => {
    assert.equal(formatMoney(2500, "USD"), "$2,500");
    assert.equal(formatMoney(2500.5, "USD"), "$2,500.50");
    assert.equal(nb(formatMoney(20.5, "KWD")), "KWD 20.500");
    assert.equal(nb(formatMoney(1250.125, "KWD")), "KWD 1,250.125");
    assert.equal(nb(formatMoney(150000, "AED")), "AED 150,000");
    assert.equal(formatMoney(900, "EUR"), "€900");
  });
  test("reports turn foreign amounts into rupees with the record's rate", () => {
    assert.equal(isForeign("USD"), true);
    assert.equal(toBase(100, { currency: "USD", fxRate: 85.5 }), 8550);
    assert.equal(toBase(100, { currency: "INR", fxRate: 85.5 }), 100);
    assert.equal(toBase(100, { currency: "USD" }), 0);
    const inv = inBase({ currency: "KWD", fxRate: 280, total: 1000, amount: 900, balance: 500, status: "partial" });
    assert.deepEqual([inv.total, inv.amount, inv.balance, inv.status], [280000, 252000, 140000, "partial"]);
    const rupees = { total: 5 };
    assert.equal(inBase(rupees), rupees);
  });
});
