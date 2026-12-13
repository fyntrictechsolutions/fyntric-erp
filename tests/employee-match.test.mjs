// Unit tests for linking a hired candidate to an existing employee. Run with: npm run test:unit
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { decideLink, emailVariants, employeeFillPatch, employeeLabel, matchEmployeesByEmail } from "../src/lib/employeeMatch.ts";

const staff = [
  { id: "e1", fullName: "Asha", employeeCode: "FT-001", email: "Asha@Fyntric.in ", status: "active" },
  { id: "e2", fullName: "Asha (left)", employeeCode: "FT-002", email: "asha@fyntric.in", status: "exited" },
  { id: "e3", fullName: "Ravi", employeeCode: "FT-003", email: "ravi@fyntric.in", status: "active" },
  { id: "e4", fullName: "Ravi K", employeeCode: "FT-004", email: "", accountEmail: "RAVI@fyntric.in", status: "on_leave" },
];

describe("matching a candidate's email to employees", () => {
  test("one match: case and spaces ignored, exited employees skipped", () => {
    const d = decideLink(matchEmployeesByEmail(staff, "  asha@FYNTRIC.in"));
    assert.equal(d.kind, "one");
    assert.equal(d.employee.id, "e1");
    assert.equal(employeeLabel(d.employee), "Asha (FT-001)");
  });
  test("several matches: email and sign-in email both count", () => {
    const d = decideLink(matchEmployeesByEmail(staff, "ravi@fyntric.in"));
    assert.equal(d.kind, "many");
    assert.deepEqual(d.employees.map(employeeLabel), ["Ravi (FT-003)", "Ravi K (FT-004)"]);
  });
  test("no match: unknown email, empty email, or only an exited record", () => {
    assert.equal(decideLink(matchEmployeesByEmail(staff, "new@fyntric.in")).kind, "none");
    assert.equal(decideLink(matchEmployeesByEmail(staff, "")).kind, "none");
    assert.equal(decideLink(matchEmployeesByEmail([staff[1]], "asha@fyntric.in")).kind, "none");
  });
  test("a record found by both email and sign-in email counts once", () => {
    const one = [{ id: "x", email: "a@b.c", accountEmail: "A@B.C", status: "active" }];
    assert.equal(decideLink(matchEmployeesByEmail([...one, ...one], "a@b.c")).kind, "one");
  });
  test("lookup variants: lower case plus the stored spelling", () => {
    assert.deepEqual(emailVariants(" Asha@Fyntric.in "), ["asha@fyntric.in", "Asha@Fyntric.in"]);
    assert.deepEqual(emailVariants("a@b.c"), ["a@b.c"]);
  });
});

describe("filling the existing employee", () => {
  const offer = { designation: "Developer", department: "Tech", joiningDate: "2026-12-15", phone: "999", dateOfBirth: "2000-01-01", address: "Kozhikode" };
  test("only empty fields are filled, plus candidateId", () => {
    const emp = { id: "e1", designation: "Designer", department: "", phone: null, accountId: "u1", status: "active", employeeCode: "FT-001" };
    assert.deepEqual(employeeFillPatch(emp, offer, "c1"), {
      department: "Tech", joiningDate: "2026-12-15", phone: "999", dateOfBirth: "2000-01-01", address: "Kozhikode", candidateId: "c1",
    });
  });
  test("nothing is overwritten and nothing else is written", () => {
    const full = { id: "e1", ...offer, designation: "Lead", candidateId: "old" };
    assert.deepEqual(employeeFillPatch(full, { ...offer, status: "exited", accountId: "x", employeeCode: "Z" }, "c1"), {});
  });
  test("empty offer values don't blank anything", () => {
    assert.deepEqual(employeeFillPatch({ id: "e1" }, { designation: "", phone: null }, "c1"), { candidateId: "c1" });
  });
});
