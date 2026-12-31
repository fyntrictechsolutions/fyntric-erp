// Unit tests for team birthday reminders. Run with: npm run test:unit
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { missingBirthdays, nextBirthday, upcomingBirthdays } from "../src/lib/birthdays.ts";

describe("birthdays", () => {
  test("next birthday this year, next year, and 29 February", () => {
    assert.equal(nextBirthday("1995-12-31", "2026-12-31"), "2026-12-31");
    assert.equal(nextBirthday("1995-01-03", "2026-12-31"), "2027-01-03");
    assert.equal(nextBirthday("1996-02-29", "2027-02-01"), "2027-02-28");
    assert.equal(nextBirthday("1996-02-29", "2028-02-01"), "2028-02-29");
    assert.equal(nextBirthday("", "2026-12-31"), null);
    assert.equal(nextBirthday("not a date", "2026-12-31"), null);
  });

  test("lists today and the next 7 days across the new year, soonest first, skipping people who left", () => {
    const people = [
      { id: "a", dateOfBirth: "1990-01-05", status: "active" },
      { id: "b", dateOfBirth: "1998-12-31", status: "notice" },
      { id: "c", dateOfBirth: "1990-01-08", status: "active" },
      { id: "d", dateOfBirth: "1990-01-02", status: "exited" },
      { id: "e", dateOfBirth: null, status: "active" },
    ];
    const got = upcomingBirthdays(people, "2026-12-31");
    assert.deepEqual(got.map((b) => [b.person.id, b.on, b.inDays, b.turns]), [
      ["b", "2026-12-31", 0, 28],
      ["a", "2027-01-05", 5, 37],
    ]);
  });

  test("missing dates of birth", () => {
    const people = [{ id: "a", dateOfBirth: "1990-01-05" }, { id: "b", dateOfBirth: "" }, { id: "c" }, { id: "d", status: "exited" }];
    assert.deepEqual(missingBirthdays(people).map((p) => p.id), ["b", "c"]);
  });
});
