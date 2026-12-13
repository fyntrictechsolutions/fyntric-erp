// Checks firestore.rules against the role matrix using the local Firebase emulators.
// Run with: npm run test:rules
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { initializeApp as initAdmin } from "firebase-admin/app";
import { getAuth as adminAuth } from "firebase-admin/auth";
import { getFirestore as adminDb } from "firebase-admin/firestore";
import { deleteApp, initializeApp } from "firebase/app";
import { connectAuthEmulator, createUserWithEmailAndPassword, getAuth } from "firebase/auth";
import { connectStorageEmulator, deleteObject, getBytes, getStorage, ref, uploadBytes } from "firebase/storage";
import {
  addDoc, collection, connectFirestoreEmulator, deleteDoc, doc, getDoc, getDocs, getFirestore, query, serverTimestamp, setDoc, Timestamp, updateDoc, where,
} from "firebase/firestore";

import { decideLink, emailVariants, employeeFillPatch, employeeLabel, matchEmployeesByEmail } from "../src/lib/employeeMatch.ts";

const PROJECT = "demo-fyntric";
process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= "127.0.0.1:9099";
const adminApp = initAdmin({ projectId: PROJECT }, "admin");
const admin = adminDb(adminApp);

const ROLES = ["admin", "project_manager", "hr_manager", "sales", "staff", "client", "investor", "viewer", "pending"];
/** role -> { uid, db } */
const users = {};
const apps = [];

async function signUp(role, email = `${role}-${Date.now()}@test.dev`) {
  const app = initializeApp({ apiKey: "demo", projectId: PROJECT, storageBucket: `${PROJECT}.appspot.com` }, `u-${role}-${Math.random()}`);
  apps.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
  const storage = getStorage(app);
  connectStorageEmulator(storage, "127.0.0.1", 9199);
  const cred = await createUserWithEmailAndPassword(auth, email, "secret123");
  return { uid: cred.user.uid, db, auth, email, storage };
}

const allowed = (p) => p.then(() => true, (e) => (/permission-denied|storage\/unauthorized/.test(String(e.code)) ? false : Promise.reject(e)));

before(async () => {
  for (const role of ROLES) {
    users[role] = await signUp(role);
    // Every user registers themselves as pending (allowed by the rules)...
    await setDoc(doc(users[role].db, "users", users[role].uid), { email: role, displayName: role, role: "pending", active: true });
    // ...then an "admin" sets the real role (seeded directly, bypassing rules).
    await admin.doc(`users/${users[role].uid}`).update({ role, ...(role === "client" ? { clientId: "c1" } : {}) });
  }
  await admin.doc("clients/c1").set({ name: "Acme", userId: users.sales.uid });
  await admin.doc("clients/c2").set({ name: "Other", userId: users.sales.uid });
  await admin.doc("projects/p1").set({ name: "Acme site", clientId: "c1", userId: users.project_manager.uid });
  await admin.doc("projects/p2").set({ name: "Other app", clientId: "c2", userId: users.project_manager.uid });
  await admin.doc("invoices/i1").set({ clientId: "c1", total: 100, status: "sent", userId: users.sales.uid });
  await admin.doc("leave/l1").set({ status: "pending", userId: users.staff.uid, reason: "x" });
  await admin.doc("expenses/e1").set({ status: "pending", amount: 10, userId: users.staff.uid });
  await admin.doc("attendance/a1").set({ date: "2026-11-11", checkIn: "09:00", workMode: "office", userId: users.staff.uid });
  await admin.doc("purchases/b1").set({ billNumber: "B1", total: 118, amount: 100, userId: users.admin.uid });
  await admin.doc("estimates/est1").set({ leadId: "x", status: "draft", userId: users.sales.uid });
});

after(async () => {
  await Promise.all(apps.map((a) => deleteApp(a)));
});

describe("users", () => {
  test("cannot register yourself with a role other than pending", async () => {
    const u = await signUp("sneaky");
    assert.equal(await allowed(setDoc(doc(u.db, "users", u.uid), { role: "admin", active: true })), false);
  });
  test("cannot promote yourself", async () => {
    assert.equal(await allowed(updateDoc(doc(users.staff.db, "users", users.staff.uid), { role: "admin" })), false);
  });
  test("can rename yourself", async () => {
    assert.equal(await allowed(updateDoc(doc(users.staff.db, "users", users.staff.uid), { displayName: "Staff Person" })), true);
  });
  test("admin can assign roles to others but not change their own", async () => {
    assert.equal(await allowed(updateDoc(doc(users.admin.db, "users", users.viewer.uid), { role: "viewer" })), true);
    assert.equal(await allowed(updateDoc(doc(users.admin.db, "users", users.admin.uid), { role: "staff" })), false);
  });
  test("only admin lists users", async () => {
    assert.equal(await allowed(getDocs(collection(users.admin.db, "users"))), true);
    assert.equal(await allowed(getDocs(collection(users.hr_manager.db, "users"))), false);
  });
});

describe("hiring, salaries and exits", () => {
  test("HR and admin manage candidates; others can't see them", async () => {
    const hr = users.hr_manager;
    const ref = await addDoc(collection(hr.db, "candidates"), { fullName: "C", email: "c@test.dev", userId: hr.uid });
    assert.equal(await allowed(updateDoc(doc(hr.db, "candidates", ref.id), { stage: "interviewing", "interviews.phase1": { status: "passed" } })), true);
    for (const r of ["project_manager", "staff", "investor", "viewer"]) assert.equal(await allowed(getDocs(collection(users[r].db, "candidates"))), false, r);
  });
  test("aptitude papers (with answer keys) are HR and admin only", async () => {
    const hr = users.hr_manager;
    const paper = { title: "Set A", durationMin: 60, questions: [{ id: "q1", section: "S", text: "?", options: ["a", "b"], answer: 1 }], userId: hr.uid };
    assert.equal(await allowed(setDoc(doc(hr.db, "exams", "set-a"), paper)), true);
    assert.equal(await allowed(getDoc(doc(users.admin.db, "exams", "set-a"))), true);
    for (const r of ["project_manager", "sales", "staff", "client", "investor", "viewer"]) assert.equal(await allowed(getDoc(doc(users[r].db, "exams", "set-a"))), false, r);
    const anonApp = initializeApp({ apiKey: "demo", projectId: PROJECT }, `anon-exam-${Math.random()}`);
    apps.push(anonApp);
    const anon = getFirestore(anonApp);
    connectFirestoreEmulator(anon, "127.0.0.1", 8080);
    assert.equal(await allowed(getDoc(doc(anon, "exams", "set-a"))), false);
  });
  test("a candidate takes an online test by link: start once, save until time runs out", async () => {
    const hr = users.hr_manager;
    const anonApp = initializeApp({ apiKey: "demo", projectId: PROJECT }, `anon-invite-${Math.random()}`);
    apps.push(anonApp);
    const anon = getFirestore(anonApp);
    connectFirestoreEmulator(anon, "127.0.0.1", 8080);
    const token = "examtoken0123456789abcdefghijkl";
    const invite = {
      paperId: "set-a", title: "Set A", candidateId: "c1", candidateName: "C", companyName: "F", durationMin: 60, instructions: "",
      questions: [{ id: "q1", section: "S", text: "?", options: [{ i: 0, text: "a" }, { i: 1, text: "b" }] }],
      status: "invited", expiresAt: Timestamp.fromMillis(Date.now() + 864e5), startedAt: null, submittedAt: null, answers: {}, tabSwitches: 0, createdAt: 1,
    };
    // Only HR/admin create links, with a long token, and a new link can't carry answers.
    assert.equal(await allowed(setDoc(doc(users.staff.db, "examInvites", token), invite)), false);
    assert.equal(await allowed(setDoc(doc(hr.db, "examInvites", "short"), invite)), false);
    assert.equal(await allowed(setDoc(doc(hr.db, "examInvites", token), { ...invite, answers: { q1: 1 } })), false);
    assert.equal(await allowed(setDoc(doc(hr.db, "examInvites", token), invite)), true);
    // The candidate opens it by link but can't list links.
    assert.equal(await allowed(getDoc(doc(anon, "examInvites", token))), true);
    assert.equal(await allowed(getDocs(collection(anon, "examInvites"))), false);
    assert.equal(await allowed(getDocs(collection(users.staff.db, "examInvites"))), false);
    // No answering before starting, no back-dated start, no changing the questions.
    assert.equal(await allowed(updateDoc(doc(anon, "examInvites", token), { answers: { q1: 1 } })), false);
    assert.equal(await allowed(updateDoc(doc(anon, "examInvites", token), { status: "started", startedAt: Timestamp.fromMillis(Date.now() + 36e5) })), false);
    assert.equal(await allowed(updateDoc(doc(anon, "examInvites", token), { status: "started", startedAt: serverTimestamp(), durationMin: 600 })), false);
    assert.equal(await allowed(updateDoc(doc(anon, "examInvites", token), { status: "started", startedAt: serverTimestamp() })), true);
    // Starting again (resetting the clock) is refused.
    assert.equal(await allowed(updateDoc(doc(anon, "examInvites", token), { status: "started", startedAt: serverTimestamp() })), false);
    // Saving answers works; changing the questions or hiding tab switches doesn't.
    assert.equal(await allowed(updateDoc(doc(anon, "examInvites", token), { answers: { q1: 1 }, tabSwitches: 1 })), true);
    assert.equal(await allowed(updateDoc(doc(anon, "examInvites", token), { tabSwitches: 0 })), false);
    assert.equal(await allowed(updateDoc(doc(anon, "examInvites", token), { questions: [] })), false);
    assert.equal(await allowed(updateDoc(doc(anon, "examInvites", token), { answers: { q1: 0 }, status: "submitted", submittedAt: serverTimestamp() })), true);
    // After submitting, nothing changes.
    assert.equal(await allowed(updateDoc(doc(anon, "examInvites", token), { answers: { q1: 1 } })), false);
    // Once the time is over, saving is refused even if never submitted.
    const late = "examtoken-late-0123456789abcdefg";
    await admin.doc(`examInvites/${late}`).set({ ...invite, expiresAt: new Date(Date.now() + 864e5), status: "started", startedAt: new Date(Date.now() - 61 * 60_000) });
    assert.equal(await allowed(updateDoc(doc(anon, "examInvites", late), { answers: { q1: 1 } })), false);
    // An expired link can't be started.
    const old = "examtoken-old-0123456789abcdefgh";
    await admin.doc(`examInvites/${old}`).set({ ...invite, expiresAt: new Date(Date.now() - 1000) });
    assert.equal(await allowed(updateDoc(doc(anon, "examInvites", old), { status: "started", startedAt: serverTimestamp() })), false);
    // HR can withdraw links.
    assert.equal(await allowed(deleteDoc(doc(hr.db, "examInvites", old))), true);
  });
  test("salaries and exits: HR and admin only", async () => {
    assert.equal(await allowed(setDoc(doc(users.hr_manager.db, "salaries", "emp1"), { current: { total: 50000 } })), true);
    assert.equal(await allowed(getDoc(doc(users.admin.db, "salaries", "emp1"))), true);
    for (const r of ["staff", "project_manager", "investor", "viewer"]) assert.equal(await allowed(getDoc(doc(users[r].db, "salaries", "emp1"))), false, r);
    assert.equal(await allowed(setDoc(doc(users.hr_manager.db, "exits", "emp1"), { status: "requested" })), true);
    assert.equal(await allowed(setDoc(doc(users.staff.db, "exits", "emp1"), { status: "withdrawn" })), false);
  });
  test("employees submit, cancel and withdraw their own resignation", async () => {
    const staff = users.staff;
    await admin.doc(`users/${staff.uid}`).update({ employeeId: "empS" });
    const own = doc(staff.db, "exits", "empS");
    const base = { employeeId: "empS", employeeName: "S", status: "requested", source: "self", receivedOn: "2026-11-23", requestedLastDay: null, reason: "Moving", userId: staff.uid, userName: "S", submittedAt: Date.now(), createdAt: Date.now(), updatedAt: Date.now() };
    // The 24-hour cool-off can't be skipped, and nobody files for someone else.
    assert.equal(await allowed(setDoc(own, { ...base, sendAt: Date.now() + 1000 })), false);
    assert.equal(await allowed(setDoc(doc(staff.db, "exits", "emp1"), { ...base, employeeId: "emp1", sendAt: Date.now() + 864e5 + 60000 })), false);
    assert.equal(await allowed(setDoc(own, { ...base, sendAt: Date.now() + 864e5 + 60000, checklist: [] })), false);
    assert.equal(await allowed(setDoc(own, { ...base, sendAt: Date.now() + 864e5 + 60000 })), true);
    assert.equal(await allowed(getDoc(own)), true);
    assert.equal(await allowed(getDoc(doc(staff.db, "exits", "emp1"))), false);
    assert.equal(await allowed(updateDoc(own, { status: "processing" })), false);
    // Cancel during the cool-off.
    assert.equal(await allowed(deleteDoc(own)), true);
    // After the cool-off: no deleting, but withdrawing works until HR processes it.
    await admin.doc("exits/empS").set({ ...base, sendAt: Date.now() - 1000 });
    assert.equal(await allowed(deleteDoc(own)), false);
    assert.equal(await allowed(updateDoc(own, { status: "withdrawn", withdrawnOn: "2026-11-24", withdrawnBy: "S", updatedAt: Date.now() })), true);
    assert.equal(await allowed(setDoc(own, { ...base, sendAt: Date.now() + 864e5 + 60000 })), true);
    await admin.doc("exits/empS").update({ status: "processing" });
    assert.equal(await allowed(updateDoc(own, { status: "withdrawn", updatedAt: Date.now() })), false);
    // Other staff can't see it.
    assert.equal(await allowed(getDoc(doc(users.sales.db, "exits", "empS"))), false);
  });
  test("files: HR uploads; others can't read", async () => {
    const hr = users.hr_manager;
    assert.equal(await allowed(addDoc(collection(hr.db, "files"), { ownerId: "x", data: "data:,hi", userId: hr.uid })), true);
    assert.equal(await allowed(getDocs(collection(users.staff.db, "files"))), false);
  });
  test("HR can invite a hire only as Other Staff, and create their employee record but not edit it", async () => {
    const hr = users.hr_manager;
    assert.equal(await allowed(setDoc(doc(hr.db, "invites", "hire@test.dev"), { email: "hire@test.dev", role: "staff" })), true);
    assert.equal(await allowed(setDoc(doc(hr.db, "invites", "boss@test.dev"), { email: "boss@test.dev", role: "admin" })), false);
    const emp = await addDoc(collection(hr.db, "employees"), { fullName: "Hire", designation: "Dev", userId: hr.uid });
    assert.equal(await allowed(updateDoc(doc(hr.db, "employees", emp.id), { designation: "CEO" })), false);
    assert.equal(await allowed(updateDoc(doc(hr.db, "employees", emp.id), { fullName: "Renamed" })), false);
  });
});

describe("linking a hire to an existing employee", () => {
  // Same lookup as findEmployeesByEmail in src/lib/team.ts, run as HR against the emulator.
  async function lookup(db, email) {
    const col = collection(db, "employees");
    const variants = emailVariants(email);
    const [a, b] = await Promise.all([
      getDocs(query(col, where("email", "in", variants))),
      getDocs(query(col, where("accountEmail", "in", variants))),
    ]);
    return decideLink(matchEmployeesByEmail([...a.docs, ...b.docs].map((d) => ({ id: d.id, ...d.data() })), email));
  }
  const tag = Date.now();

  test("one match: HR finds the record by email in any case and fills only its empty fields", async () => {
    const hr = users.hr_manager;
    await admin.doc(`employees/one-${tag}`).set({
      fullName: "Asha", employeeCode: "FT-010", email: `asha-${tag}@test.dev`, accountEmail: `asha-${tag}@test.dev`,
      accountId: "acc1", status: "active", designation: "Designer", phone: "", userId: users.admin.uid,
    });
    await admin.doc(`employees/gone-${tag}`).set({ fullName: "Asha old", email: `asha-${tag}@test.dev`, status: "exited", userId: users.admin.uid });
    const d = await lookup(hr.db, `  Asha-${tag}@Test.dev `);
    assert.equal(d.kind, "one");
    assert.equal(d.employee.id, `one-${tag}`);
    assert.equal(employeeLabel(d.employee), "Asha (FT-010)");
    const patch = employeeFillPatch(d.employee, { designation: "Developer", phone: "999", department: "Tech", joiningDate: "2026-12-15" }, "cand1");
    assert.deepEqual(patch, { phone: "999", department: "Tech", joiningDate: "2026-12-15", candidateId: "cand1" });
    const ref = doc(hr.db, "employees", `one-${tag}`);
    assert.equal(await allowed(updateDoc(ref, { ...patch, updatedAt: Date.now() })), true);
    // Filled fields, attendance/sign-in/status/code fields stay out of HR's reach.
    assert.equal(await allowed(updateDoc(ref, { designation: "Developer" })), false);
    assert.equal(await allowed(updateDoc(ref, { phone: "111" })), false);
    for (const f of ["accountId", "accountEmail", "status", "employeeCode"]) assert.equal(await allowed(updateDoc(ref, { [f]: "x" })), false, f);
    assert.equal(await allowed(updateDoc(ref, { candidateId: "other" })), false);
    const cand = await addDoc(collection(hr.db, "candidates"), { fullName: "Asha", email: `asha-${tag}@test.dev`, userId: hr.uid, employeeId: null });
    assert.equal(await allowed(updateDoc(cand, { stage: "hired", hiredEmployeeId: `one-${tag}`, linkedExisting: true, convertedAt: 1, convertedBy: "HR" })), true);
    // The link can't go in employeeId: that is the record's owner.
    assert.equal(await allowed(updateDoc(cand, { employeeId: `one-${tag}` })), false);
  });

  test("several matches: the lookup lists them all and nothing is created", async () => {
    await admin.doc(`employees/dup1-${tag}`).set({ fullName: "Ravi", employeeCode: "FT-011", email: `ravi-${tag}@test.dev`, status: "active", userId: users.admin.uid });
    await admin.doc(`employees/dup2-${tag}`).set({ fullName: "Ravi K", employeeCode: "FT-012", accountEmail: `ravi-${tag}@test.dev`, status: "active", userId: users.admin.uid });
    const d = await lookup(users.hr_manager.db, `ravi-${tag}@test.dev`);
    assert.equal(d.kind, "many");
    assert.deepEqual(d.employees.map(employeeLabel).sort(), ["Ravi (FT-011)", "Ravi K (FT-012)"]);
  });

  test("no match: admins and HR run the lookup and get none", async () => {
    for (const r of ["admin", "hr_manager"]) assert.equal((await lookup(users[r].db, `nobody-${tag}@test.dev`)).kind, "none", r);
    for (const r of ["staff", "sales"]) assert.equal(await allowed(lookup(users[r].db, `nobody-${tag}@test.dev`)), false, r);
  });
});

describe("payroll", () => {
  const slip = (uid, accountId, status = "draft") => ({ employeeId: "emp1", month: "2026-11", accountId, status, gross: 1000, net: 900, userId: uid });
  test("HR and admin prepare payslips; staff can't", async () => {
    assert.equal(await allowed(setDoc(doc(users.hr_manager.db, "payroll", "emp1_2026-11"), slip(users.hr_manager.uid, users.staff.uid))), true);
    assert.equal(await allowed(setDoc(doc(users.staff.db, "payroll", "emp2_2026-11"), slip(users.staff.uid, users.staff.uid))), false);
    assert.equal(await allowed(setDoc(doc(users.admin.db, "payroll", "emp3_2026-11"), slip(users.admin.uid, users.sales.uid, "paid"))), true);
  });
  test("people see only their own payslips, and only once paid", async () => {
    assert.equal(await allowed(getDoc(doc(users.staff.db, "payroll", "emp1_2026-11"))), false);
    await updateDoc(doc(users.hr_manager.db, "payroll", "emp1_2026-11"), { status: "paid" });
    assert.equal(await allowed(getDoc(doc(users.staff.db, "payroll", "emp1_2026-11"))), true);
    assert.equal(await allowed(getDoc(doc(users.sales.db, "payroll", "emp1_2026-11"))), false);
    assert.equal(await allowed(getDocs(query(collection(users.staff.db, "payroll"), where("accountId", "==", users.staff.uid), where("status", "==", "paid")))), true);
    assert.equal(await allowed(getDocs(collection(users.staff.db, "payroll"))), false);
    assert.equal(await allowed(getDocs(collection(users.investor.db, "payroll"))), false);
  });
  test("HR keeps the monthly Salaries expense, but can't add other expenses as approved", async () => {
    const exp = (uid) => ({ source: "payroll", month: "2026-11", category: "Salaries", amount: 1000, status: "reimbursed", userId: uid });
    assert.equal(await allowed(setDoc(doc(users.hr_manager.db, "expenses", "payroll-2026-11"), exp(users.hr_manager.uid))), true);
    assert.equal(await allowed(setDoc(doc(users.hr_manager.db, "expenses", "payroll-2026-11"), { ...exp(users.hr_manager.uid), amount: 2000 })), true);
    assert.equal(await allowed(setDoc(doc(users.hr_manager.db, "expenses", "payroll-2026-12"), { ...exp(users.hr_manager.uid) })), false);
    assert.equal(await allowed(setDoc(doc(users.hr_manager.db, "expenses", "x1"), { ...exp(users.hr_manager.uid), source: "other" })), false);
    assert.equal(await allowed(updateDoc(doc(users.hr_manager.db, "expenses", "e1"), { status: "approved" })), false);
    assert.equal(await allowed(getDoc(doc(users.investor.db, "expenses", "payroll-2026-11"))), true);
    assert.equal(await allowed(deleteDoc(doc(users.hr_manager.db, "expenses", "payroll-2026-11"))), true);
  });
  test("HR reads invoices to work out commission, but can't change them", async () => {
    assert.equal(await allowed(getDocs(query(collection(users.hr_manager.db, "invoices"), where("userId", "==", users.sales.uid)))), true);
    assert.equal(await allowed(updateDoc(doc(users.hr_manager.db, "invoices", "i1"), { total: 1 })), false);
  });
});

describe("activity log", () => {
  const entry = (uid, extra = {}) => ({ action: "update", module: "leads", changes: [], userId: uid, at: serverTimestamp(), ...extra });
  test("anyone signed in adds entries for themselves, with the server's time", async () => {
    for (const r of ["staff", "client", "pending"]) assert.equal(await allowed(addDoc(collection(users[r].db, "logs"), entry(users[r].uid))), true, r);
    assert.equal(await allowed(addDoc(collection(users.staff.db, "logs"), entry(users.admin.uid))), false, "as someone else");
    assert.equal(await allowed(addDoc(collection(users.staff.db, "logs"), entry(users.staff.uid, { at: new Date(2020, 0, 1) }))), false, "backdated");
    assert.equal(await allowed(addDoc(collection(users.staff.db, "logs"), entry(users.staff.uid, { action: "hack" }))), false, "unknown action");
  });
  test("only admins read it, and nobody edits or deletes entries", async () => {
    const ref = await addDoc(collection(users.admin.db, "logs"), entry(users.admin.uid, { action: "login" }));
    assert.equal(await allowed(getDocs(collection(users.admin.db, "logs"))), true);
    for (const r of ["hr_manager", "staff", "investor", "viewer"]) assert.equal(await allowed(getDocs(collection(users[r].db, "logs"))), false, r);
    assert.equal(await allowed(updateDoc(doc(users.admin.db, "logs", ref.id), { action: "logout" })), false);
    assert.equal(await allowed(deleteDoc(doc(users.admin.db, "logs", ref.id))), false);
  });
});

describe("invitations", () => {
  async function verified(role, email) {
    const u = await signUp(role, email);
    await adminAuth(adminApp).updateUser(u.uid, { emailVerified: true });
    await u.auth.currentUser.getIdToken(true);
    return u;
  }
  test("only admin creates invitations", async () => {
    assert.equal(await allowed(setDoc(doc(users.admin.db, "invites", "new@test.dev"), { email: "new@test.dev", role: "staff" })), true);
    assert.equal(await allowed(setDoc(doc(users.hr_manager.db, "invites", "x@test.dev"), { email: "x@test.dev", role: "admin" })), false);
  });
  test("invited person signs in with the invited role", async () => {
    const email = `invitee-${Date.now()}@test.dev`;
    await admin.doc(`invites/${email}`).set({ email, role: "sales", employeeId: "emp9", clientId: null });
    const u = await verified("invitee", email);
    assert.equal(await allowed(getDoc(doc(u.db, "invites", email))), true);
    const profile = { email, displayName: "I", active: true, inviteId: email, employeeId: "emp9", clientId: null };
    assert.equal(await allowed(setDoc(doc(u.db, "users", u.uid), { ...profile, role: "admin" })), false);
    assert.equal(await allowed(setDoc(doc(u.db, "users", u.uid), { ...profile, role: "sales" })), true);
    assert.equal(await allowed(deleteDoc(doc(u.db, "invites", email))), true);
  });
  test("someone else can't use or read an invitation", async () => {
    const email = `target-${Date.now()}@test.dev`;
    await admin.doc(`invites/${email}`).set({ email, role: "admin" });
    const other = await verified("other", `other-${Date.now()}@test.dev`);
    assert.equal(await allowed(getDoc(doc(other.db, "invites", email))), false);
    assert.equal(await allowed(setDoc(doc(other.db, "users", other.uid), { role: "admin", active: true, inviteId: email })), false);
  });
  test("an unverified email can't claim its invitation", async () => {
    const email = `unverified-${Date.now()}@test.dev`;
    await admin.doc(`invites/${email}`).set({ email, role: "staff" });
    const u = await signUp("unverified", email);
    assert.equal(await allowed(setDoc(doc(u.db, "users", u.uid), { role: "staff", active: true, inviteId: email })), false);
  });
});

describe("pending users", () => {
  test("see nothing", async () => {
    for (const c of ["employees", "projects", "clients", "leads", "invoices"]) {
      assert.equal(await allowed(getDocs(collection(users.pending.db, c))), false, c);
    }
  });
});

describe("leave approvals", () => {
  test("staff cannot approve their own leave", async () => {
    assert.equal(await allowed(updateDoc(doc(users.staff.db, "leave", "l1"), { status: "approved" })), false);
  });
  test("staff can edit their pending leave", async () => {
    assert.equal(await allowed(updateDoc(doc(users.staff.db, "leave", "l1"), { reason: "family" })), true);
  });
  test("staff cannot create pre-approved leave", async () => {
    const s = users.staff;
    assert.equal(await allowed(addDoc(collection(s.db, "leave"), { status: "approved", userId: s.uid })), false);
    assert.equal(await allowed(addDoc(collection(s.db, "leave"), { status: "pending", userId: s.uid })), true);
  });
  test("cannot create a record on someone else's behalf", async () => {
    assert.equal(await allowed(addDoc(collection(users.staff.db, "leave"), { status: "pending", userId: users.sales.uid })), false);
  });
  test("staff only list their own leave; other staff see none of it", async () => {
    const mine = query(collection(users.staff.db, "leave"), where("userId", "==", users.staff.uid));
    assert.equal(await allowed(getDocs(mine)), true);
    assert.equal(await allowed(getDocs(collection(users.staff.db, "leave"))), false);
    assert.equal(await allowed(getDoc(doc(users.sales.db, "leave", "l1"))), false);
  });
  test("HR approves", async () => {
    assert.equal(await allowed(updateDoc(doc(users.hr_manager.db, "leave", "l1"), { status: "approved" })), true);
  });
  test("staff cannot edit or delete once approved", async () => {
    assert.equal(await allowed(updateDoc(doc(users.staff.db, "leave", "l1"), { reason: "changed" })), false);
    assert.equal(await allowed(deleteDoc(doc(users.staff.db, "leave", "l1"))), false);
  });
});

describe("attendance", () => {
  test("staff can check out once but not move check-in", async () => {
    assert.equal(await allowed(updateDoc(doc(users.staff.db, "attendance", "a1"), { checkIn: "08:00" })), false);
    assert.equal(await allowed(updateDoc(doc(users.staff.db, "attendance", "a1"), { checkOut: "18:00", hours: 9 })), true);
    assert.equal(await allowed(updateDoc(doc(users.staff.db, "attendance", "a1"), { checkOut: "20:00" })), false);
  });
  test("admin and PM correct entries; HR can only look", async () => {
    assert.equal(await allowed(updateDoc(doc(users.project_manager.db, "attendance", "a1"), { checkIn: "08:30" })), true);
    assert.equal(await allowed(updateDoc(doc(users.admin.db, "attendance", "a1"), { checkIn: "08:45" })), true);
    assert.equal(await allowed(updateDoc(doc(users.hr_manager.db, "attendance", "a1"), { checkIn: "08:00" })), false);
    for (const r of ["hr_manager", "project_manager", "investor", "viewer"]) {
      assert.equal(await allowed(getDocs(collection(users[r].db, "attendance"))), true, r);
    }
    assert.equal(await allowed(getDocs(collection(users.sales.db, "attendance"))), false);
  });
  test("staff cannot delete attendance", async () => {
    assert.equal(await allowed(deleteDoc(doc(users.staff.db, "attendance", "a1"))), false);
  });
  test("clients and investors have no attendance", async () => {
    const c = users.client;
    assert.equal(await allowed(addDoc(collection(c.db, "attendance"), { userId: c.uid })), false);
  });
});

describe("expenses", () => {
  test("staff cannot approve, admin can, investor reads", async () => {
    assert.equal(await allowed(updateDoc(doc(users.staff.db, "expenses", "e1"), { status: "approved" })), false);
    assert.equal(await allowed(updateDoc(doc(users.admin.db, "expenses", "e1"), { status: "approved" })), true);
    assert.equal(await allowed(getDocs(collection(users.investor.db, "expenses"))), true);
    assert.equal(await allowed(updateDoc(doc(users.investor.db, "expenses", "e1"), { status: "rejected" })), false);
  });
});

describe("client portal", () => {
  test("client lists only their own projects and invoices", async () => {
    const c = users.client;
    assert.equal(await allowed(getDocs(query(collection(c.db, "projects"), where("clientId", "==", "c1")))), true);
    assert.equal(await allowed(getDocs(query(collection(c.db, "invoices"), where("clientId", "==", "c1")))), true);
    assert.equal(await allowed(getDocs(collection(c.db, "projects"))), false);
    assert.equal(await allowed(getDoc(doc(c.db, "projects", "p2"))), false);
    assert.equal(await allowed(getDocs(collection(c.db, "clients"))), false);
  });
});

describe("module access by role", () => {
  test("leads: sales & admin write; PM & viewer read; staff, client and investor nothing", async () => {
    for (const r of ["sales", "admin"]) assert.equal(await allowed(addDoc(collection(users[r].db, "leads"), { name: "L", userId: users[r].uid })), true, r);
    for (const r of ["project_manager", "viewer"]) {
      assert.equal(await allowed(getDocs(collection(users[r].db, "leads"))), true, r);
      assert.equal(await allowed(addDoc(collection(users[r].db, "leads"), { userId: users[r].uid })), false, r);
    }
    for (const r of ["staff", "client", "investor", "hr_manager"]) assert.equal(await allowed(getDocs(collection(users[r].db, "leads"))), false, r);
  });
  test("employees: admin writes; HR, PM, investor, viewer read; staff can't create", async () => {
    assert.equal(await allowed(addDoc(collection(users.admin.db, "employees"), { fullName: "A", userId: users.admin.uid })), true);
    assert.equal(await allowed(addDoc(collection(users.staff.db, "employees"), { fullName: "A", userId: users.staff.uid })), false);
    for (const r of ["hr_manager", "project_manager", "investor", "viewer"]) assert.equal(await allowed(getDocs(collection(users[r].db, "employees"))), true, r);
    for (const r of ["staff", "sales", "client"]) assert.equal(await allowed(getDocs(collection(users[r].db, "employees"))), false, r);
  });
  test("follow-ups and estimates: sales writes; PM and viewer read", async () => {
    assert.equal(await allowed(addDoc(collection(users.sales.db, "followups"), { leadId: "x", userId: users.sales.uid })), true);
    assert.equal(await allowed(updateDoc(doc(users.sales.db, "estimates", "est1"), { status: "sent" })), true);
    for (const r of ["project_manager", "viewer"]) {
      assert.equal(await allowed(getDocs(collection(users[r].db, "followups"))), true, r);
      assert.equal(await allowed(updateDoc(doc(users[r].db, "estimates", "est1"), { status: "approved" })), false, r);
    }
    assert.equal(await allowed(getDocs(collection(users.investor.db, "estimates"))), true);
    assert.equal(await allowed(getDocs(collection(users.staff.db, "estimates"))), false);
  });
  test("products: internal reads except Other Staff, sales writes", async () => {
    assert.equal(await allowed(getDocs(collection(users.project_manager.db, "products"))), true);
    assert.equal(await allowed(getDocs(collection(users.staff.db, "products"))), false);
    assert.equal(await allowed(addDoc(collection(users.sales.db, "products"), { name: "Site", userId: users.sales.uid })), true);
    assert.equal(await allowed(addDoc(collection(users.staff.db, "products"), { name: "Site", userId: users.staff.uid })), false);
    assert.equal(await allowed(getDocs(collection(users.client.db, "products"))), false);
  });
  test("sales gallery: internal (not Other Staff), investor and viewer read; sales and admin add, edit and delete", async () => {
    const entry = (role) => ({ gallery: "sales", name: "Brochure", visibility: "public", userId: users[role].uid });
    const salesQuery = (role) => query(collection(users[role].db, "gallery"), where("gallery", "==", "sales"));
    assert.equal(await allowed(addDoc(collection(users.sales.db, "gallery"), entry("sales"))), true);
    assert.equal(await allowed(addDoc(collection(users.staff.db, "gallery"), entry("staff"))), false);
    assert.equal(await allowed(addDoc(collection(users.sales.db, "gallery"), { ...entry("sales"), gallery: "hr" })), false);
    for (const role of ["investor", "viewer", "project_manager"]) assert.equal(await allowed(getDocs(salesQuery(role))), true, role);
    for (const role of ["staff", "client"]) assert.equal(await allowed(getDocs(salesQuery(role))), false, role);
    // Lists must ask for one gallery.
    assert.equal(await allowed(getDocs(collection(users.staff.db, "gallery"))), false);
    const ref = await addDoc(collection(users.sales.db, "gallery"), entry("sales"));
    assert.equal(await allowed(updateDoc(doc(users.admin.db, "gallery", ref.id), { name: "Renamed", visibility: "private" })), true);
    assert.equal(await allowed(updateDoc(doc(users.staff.db, "gallery", ref.id), { name: "Mine" })), false);
    assert.equal(await allowed(updateDoc(doc(users.sales.db, "gallery", ref.id), { userId: users.staff.uid })), false);
    assert.equal(await allowed(deleteDoc(doc(users.viewer.db, "gallery", ref.id))), false);
    assert.equal(await allowed(deleteDoc(doc(users.sales.db, "gallery", ref.id))), true);
  });
  test("sales gallery files in Storage: sales and admin upload and delete; investor and viewer read; staff and clients nothing", async () => {
    const file = (role, path = "gallery/sales/f1/brochure.pdf") => ref(users[role].storage, path);
    const pdf = new Uint8Array([37, 80, 68, 70]);
    assert.equal(await allowed(uploadBytes(file("sales"), pdf, { contentType: "application/pdf" })), true);
    assert.equal(await allowed(uploadBytes(file("staff", "gallery/sales/f2/x.pdf"), pdf, { contentType: "application/pdf" })), false);
    assert.equal(await allowed(uploadBytes(file("admin", "elsewhere/x.pdf"), pdf, { contentType: "application/pdf" })), false);
    for (const role of ["investor", "viewer", "project_manager"]) assert.equal(await allowed(getBytes(file(role))), true, role);
    assert.equal(await allowed(getBytes(file("staff"))), false);
    assert.equal(await allowed(getBytes(file("client"))), false);
    assert.equal(await allowed(getBytes(file("pending"))), false);
    // Too large for a PDF (over 25 MB).
    assert.equal(await allowed(uploadBytes(file("sales", "gallery/sales/f3/big.pdf"), new Uint8Array(26 * 1024 * 1024), { contentType: "application/pdf" })), false);
    assert.equal(await allowed(deleteObject(file("viewer"))), false);
    assert.equal(await allowed(deleteObject(file("sales"))), true);
  });
  test("purchases and suppliers: admin only writes; investor reads; sales nothing", async () => {
    assert.equal(await allowed(addDoc(collection(users.admin.db, "suppliers"), { name: "S", userId: users.admin.uid })), true);
    assert.equal(await allowed(getDocs(collection(users.investor.db, "purchases"))), true);
    assert.equal(await allowed(updateDoc(doc(users.investor.db, "purchases", "b1"), { total: 1 })), false);
    assert.equal(await allowed(getDocs(collection(users.sales.db, "purchases"))), false);
  });
  test("payments: sales records money received only; admin records both", async () => {
    const s = users.sales;
    assert.equal(await allowed(addDoc(collection(s.db, "payments"), { direction: "received", invoiceId: "i1", amount: 50, userId: s.uid })), true);
    assert.equal(await allowed(addDoc(collection(s.db, "payments"), { direction: "paid", billId: "b1", amount: 50, userId: s.uid })), false);
    assert.equal(await allowed(addDoc(collection(users.admin.db, "payments"), { direction: "paid", billId: "b1", amount: 50, userId: users.admin.uid })), true);
    assert.equal(await allowed(getDocs(collection(users.staff.db, "payments"))), false);
  });
  test("settings: everyone signed in reads, only admin writes", async () => {
    assert.equal(await allowed(setDoc(doc(users.admin.db, "settings", "business"), { name: "Fyntric" }, { merge: true })), true);
    assert.equal(await allowed(getDoc(doc(users.client.db, "settings", "business"))), true);
    assert.equal(await allowed(setDoc(doc(users.hr_manager.db, "settings", "business"), { name: "X" }, { merge: true })), false);
    assert.equal(await allowed(getDoc(doc(users.pending.db, "settings", "business"))), false);
  });
  test("projects: PM writes, investor/viewer read only", async () => {
    assert.equal(await allowed(updateDoc(doc(users.project_manager.db, "projects", "p1"), { progress: 50 })), true);
    for (const r of ["investor", "viewer"]) {
      assert.equal(await allowed(getDocs(collection(users[r].db, "projects"))), true, r);
      assert.equal(await allowed(updateDoc(doc(users[r].db, "projects", "p1"), { progress: 60 })), false, r);
    }
  });
  test("projects: Other Staff see only their team's projects and can save progress there", async () => {
    const staff = users.staff;
    await admin.doc(`users/${staff.uid}`).update({ employeeId: "empS" });
    await admin.doc("projects/p1").update({ teamIds: ["empS", "emp9"] });
    assert.equal(await allowed(getDocs(query(collection(staff.db, "projects"), where("teamIds", "array-contains", "empS")))), true);
    assert.equal(await allowed(getDocs(collection(staff.db, "projects"))), false);
    assert.equal(await allowed(getDoc(doc(staff.db, "projects", "p1"))), true);
    assert.equal(await allowed(getDoc(doc(staff.db, "projects", "p2"))), false);
    assert.equal(await allowed(getDocs(collection(staff.db, "projects/p1/tasks"))), true);
    assert.equal(await allowed(getDocs(collection(staff.db, "projects/p2/tasks"))), false);
    assert.equal(await allowed(updateDoc(doc(staff.db, "projects", "p1"), { progress: 40, updatedAt: 1 })), true);
    assert.equal(await allowed(updateDoc(doc(staff.db, "projects", "p1"), { name: "Mine" })), false);
    assert.equal(await allowed(updateDoc(doc(staff.db, "projects", "p2"), { progress: 40 })), false);
  });
  test("project managers list only admin and PM accounts", async () => {
    const pm = users.project_manager;
    assert.equal(await allowed(getDocs(query(collection(pm.db, "users"), where("role", "in", ["admin", "project_manager"])))), true);
    assert.equal(await allowed(getDocs(collection(pm.db, "users"))), false);
    assert.equal(await allowed(getDocs(query(collection(users.staff.db, "users"), where("role", "in", ["admin", "project_manager"])))), false);
  });
  test("invoices: sales edits but can't delete; investor reads; staff nothing", async () => {
    assert.equal(await allowed(updateDoc(doc(users.sales.db, "invoices", "i1"), { status: "paid" })), true);
    assert.equal(await allowed(deleteDoc(doc(users.sales.db, "invoices", "i1"))), false);
    assert.equal(await allowed(getDocs(collection(users.investor.db, "invoices"))), true);
    assert.equal(await allowed(getDocs(collection(users.staff.db, "invoices"))), false);
  });
  test("attendance: staff take breaks and check out once, then the day is locked", async () => {
    const s = users.staff;
    await admin.doc("attendance/brk").set({ date: "2026-12-02", checkIn: "09:00", workMode: "office", userId: s.uid });
    assert.equal(await allowed(updateDoc(doc(s.db, "attendance", "brk"), { breaks: [{ start: "13:00", end: null }] })), true);
    assert.equal(await allowed(updateDoc(doc(s.db, "attendance", "brk"), { breaks: [{ start: "13:00", end: "13:30" }] })), true);
    assert.equal(await allowed(updateDoc(doc(s.db, "attendance", "brk"), { breaks: "lunch" })), false);
    assert.equal(await allowed(updateDoc(doc(s.db, "attendance", "brk"), { checkIn: "08:00" })), false);
    assert.equal(await allowed(updateDoc(doc(s.db, "attendance", "brk"), { checkOut: "18:00", breakMinutes: 30, hours: 8.5 })), true);
    assert.equal(await allowed(updateDoc(doc(s.db, "attendance", "brk"), { breaks: [] })), false);
  });
  test("recurring billing: sales keeps the schedule; investor reads; staff and HR nothing", async () => {
    const mine = (u) => ({ title: "AMC", clientId: "c1", frequency: "annually", nextDue: "2027-12-01", status: "active", userId: u.uid, createdBy: u.uid });
    assert.equal(await allowed(setDoc(doc(users.sales.db, "recurring", "r1"), mine(users.sales))), true);
    assert.equal(await allowed(updateDoc(doc(users.sales.db, "recurring", "r1"), { nextDue: "2028-12-01" })), true);
    assert.equal(await allowed(deleteDoc(doc(users.sales.db, "recurring", "r1"))), false);
    assert.equal(await allowed(getDocs(collection(users.investor.db, "recurring"))), true);
    assert.equal(await allowed(updateDoc(doc(users.investor.db, "recurring", "r1"), { status: "ended" })), false);
    assert.equal(await allowed(getDocs(collection(users.staff.db, "recurring"))), false);
    assert.equal(await allowed(getDocs(collection(users.hr_manager.db, "recurring"))), false);
    assert.equal(await allowed(setDoc(doc(users.staff.db, "recurring", "r2"), mine(users.staff))), false);
    assert.equal(await allowed(deleteDoc(doc(users.admin.db, "recurring", "r1"))), true);
  });
  test("investments and withdrawals: admin records; investors read; everyone else nothing", async () => {
    const entry = (u, extra = {}) => ({ investorNo: "FTI-001", date: "2026-12-01", amount: 500000, mode: "Bank transfer", userId: u.uid, createdBy: u.uid, ...extra });
    const a = users.admin, inv = users.investor;
    assert.equal(await allowed(setDoc(doc(a.db, "investments", "in1"), entry(a))), true);
    assert.equal(await allowed(setDoc(doc(a.db, "investments", "in2"), entry(a, { amount: 0 }))), false);
    assert.equal(await allowed(setDoc(doc(a.db, "withdrawals", "w1"), entry(a, { amount: 20000, kind: "profit" }))), true);
    assert.equal(await allowed(setDoc(doc(a.db, "withdrawals", "w2"), entry(a, { amount: 20000, kind: "bonus" }))), false);
    assert.equal(await allowed(updateDoc(doc(a.db, "withdrawals", "w1"), { kind: "capital" })), true);
    assert.equal(await allowed(getDocs(collection(inv.db, "investments"))), true);
    assert.equal(await allowed(getDocs(collection(inv.db, "withdrawals"))), true);
    assert.equal(await allowed(setDoc(doc(inv.db, "investments", "in3"), entry(inv))), false);
    assert.equal(await allowed(setDoc(doc(inv.db, "withdrawals", "w3"), entry(inv, { kind: "profit" }))), false);
    assert.equal(await allowed(updateDoc(doc(inv.db, "investments", "in1"), { amount: 1 })), false);
    assert.equal(await allowed(deleteDoc(doc(inv.db, "withdrawals", "w1"))), false);
    for (const role of ["project_manager", "hr_manager", "sales", "staff", "client", "viewer"]) {
      assert.equal(await allowed(getDocs(collection(users[role].db, "investments"))), false, role);
      assert.equal(await allowed(getDocs(collection(users[role].db, "withdrawals"))), false, role);
    }
    assert.equal(await allowed(deleteDoc(doc(a.db, "withdrawals", "w1"))), true);
    assert.equal(await allowed(deleteDoc(doc(a.db, "investments", "in1"))), true);
  });
  test("project task board, assets and checklist: PM runs them, assignees move their own tasks, clients see nothing", async () => {
    const pm = users.project_manager, staff = users.staff;
    await admin.doc(`users/${staff.uid}`).update({ employeeId: "empS" });
    await admin.doc("projects/p1").update({ teamIds: ["empS"] });
    const t = (u, extra = {}) => ({ title: "Design", status: "todo", order: 0, assigneeId: "empS", assigneeName: "S", userId: u.uid, createdBy: u.uid, createdAt: 1, ...extra });
    assert.equal(await allowed(setDoc(doc(pm.db, "projects/p1/tasks/t1"), t(pm))), true);
    assert.equal(await allowed(setDoc(doc(pm.db, "projects/p1/tasks/t2"), t(pm, { assigneeId: "other" }))), true);
    assert.equal(await allowed(setDoc(doc(staff.db, "projects/p1/tasks/t3"), t(staff))), false);
    assert.equal(await allowed(getDocs(collection(staff.db, "projects/p1/tasks"))), true);
    // The assignee moves their task, but can't rename it or move someone else's.
    assert.equal(await allowed(updateDoc(doc(staff.db, "projects/p1/tasks/t1"), { status: "in_progress", order: 2, updatedAt: 2 })), true);
    assert.equal(await allowed(updateDoc(doc(staff.db, "projects/p1/tasks/t1"), { title: "Mine" })), false);
    assert.equal(await allowed(updateDoc(doc(staff.db, "projects/p1/tasks/t2"), { status: "done" })), false);
    assert.equal(await allowed(deleteDoc(doc(staff.db, "projects/p1/tasks/t1"))), false);
    // Checklist and assets: PM runs them; investors read; clients see none of it.
    const item = (u) => ({ text: "Handover", done: false, order: 0, userId: u.uid, createdBy: u.uid, createdAt: 1 });
    assert.equal(await allowed(setDoc(doc(pm.db, "projects/p1/checklist/c1"), item(pm))), true);
    assert.equal(await allowed(updateDoc(doc(pm.db, "projects/p1/checklist/c1"), { done: true })), true);
    // Team members tick items (but can't reword someone else's); sales can't touch it.
    assert.equal(await allowed(updateDoc(doc(staff.db, "projects/p1/checklist/c1"), { done: false })), true);
    assert.equal(await allowed(updateDoc(doc(staff.db, "projects/p1/checklist/c1"), { text: "x" })), false);
    assert.equal(await allowed(updateDoc(doc(users.sales.db, "projects/p1/checklist/c1"), { done: true })), false);
    assert.equal(await allowed(setDoc(doc(pm.db, "projects/p1/assets/a1"), { kind: "note", title: "Logins", text: "x", userId: pm.uid })), true);
    assert.equal(await allowed(getDocs(collection(users.investor.db, "projects/p1/assets"))), true);
    assert.equal(await allowed(getDocs(collection(users.client.db, "projects/p1/tasks"))), false);
    assert.equal(await allowed(getDocs(collection(users.client.db, "projects/p1/checklist"))), false);
    assert.equal(await allowed(setDoc(doc(pm.db, "projects/p1/other/x"), item(pm))), false);
    assert.equal(await allowed(deleteDoc(doc(pm.db, "projects/p1/tasks/t2"))), true);
  });
  test("project assets: Other Staff on the team add notes and files and edit their own notes, but can't delete", async () => {
    const pm = users.project_manager, staff = users.staff;
    await admin.doc(`users/${staff.uid}`).update({ employeeId: "empS" });
    await admin.doc("projects/p1").update({ teamIds: ["empS"] });
    await admin.doc("projects/p2").update({ teamIds: [] });
    const note = (u, extra = {}) => ({ kind: "note", title: "Staging login", text: "x", userId: u.uid, createdBy: u.uid, createdAt: 1, ...extra });
    assert.equal(await allowed(setDoc(doc(staff.db, "projects/p1/assets/sn1"), note(staff))), true);
    assert.equal(await allowed(setDoc(doc(staff.db, "projects/p1/assets/sf1"), note(staff, { kind: "file", title: "logo.png", path: "projects/p1/sf1/logo.png" }))), true);
    assert.equal(await allowed(setDoc(doc(staff.db, "projects/p2/assets/sn2"), note(staff))), false);
    assert.equal(await allowed(setDoc(doc(staff.db, "projects/p1/assets/sn3"), note(pm))), false);
    assert.equal(await allowed(updateDoc(doc(staff.db, "projects/p1/assets/sn1"), { text: "updated", updatedAt: 2 })), true);
    assert.equal(await allowed(updateDoc(doc(staff.db, "projects/p1/assets/sn1"), { userId: pm.uid })), false);
    await admin.doc("projects/p1/assets/pmn").set(note(pm));
    assert.equal(await allowed(updateDoc(doc(staff.db, "projects/p1/assets/pmn"), { text: "hijack" })), false);
    assert.equal(await allowed(deleteDoc(doc(staff.db, "projects/p1/assets/sn1"))), false);
    assert.equal(await allowed(setDoc(doc(staff.db, "projects/p1/tasks/st1"), note(staff))), false);
    assert.equal(await allowed(setDoc(doc(users.sales.db, "projects/p1/assets/x1"), note(users.sales))), false);
    assert.equal(await allowed(deleteDoc(doc(pm.db, "projects/p1/assets/sn1"))), true);
    // Storage: staff on the team upload new files, not elsewhere, and never delete.
    const png = new Uint8Array([137, 80, 78, 71]);
    const file = (u, path) => ref(u.storage, path);
    assert.equal(await allowed(uploadBytes(file(staff, "projects/p1/sf1/logo.png"), png, { contentType: "image/png" })), true);
    assert.equal(await allowed(uploadBytes(file(staff, "projects/p2/sf2/logo.png"), png, { contentType: "image/png" })), false);
    assert.equal(await allowed(uploadBytes(file(staff, "projects/p1/sf1/logo.png"), png, { contentType: "image/png" })), false);
    assert.equal(await allowed(deleteObject(file(staff, "projects/p1/sf1/logo.png"))), false);
    assert.equal(await allowed(uploadBytes(file(users.sales, "projects/p1/x/logo.png"), png, { contentType: "image/png" })), false);
    assert.equal(await allowed(deleteObject(file(pm, "projects/p1/sf1/logo.png"))), true);
  });
  test("delivery checklist: Other Staff on the team add and tick items, reword their own, but can't delete or reorder", async () => {
    const pm = users.project_manager, staff = users.staff;
    await admin.doc(`users/${staff.uid}`).update({ employeeId: "empS" });
    await admin.doc("projects/p1").update({ teamIds: ["empS"] });
    await admin.doc("projects/p2").update({ teamIds: [] });
    const item = (u, extra = {}) => ({ text: "Domain renewed", done: false, order: 3, doneBy: null, doneAt: null, userId: u.uid, createdBy: u.uid, createdAt: 1, ...extra });
    assert.equal(await allowed(setDoc(doc(staff.db, "projects/p1/checklist/s1"), item(staff))), true);
    assert.equal(await allowed(setDoc(doc(staff.db, "projects/p1/checklist/s2"), item(staff, { done: true }))), false);
    assert.equal(await allowed(setDoc(doc(staff.db, "projects/p2/checklist/s3"), item(staff))), false);
    assert.equal(await allowed(updateDoc(doc(staff.db, "projects/p1/checklist/s1"), { text: "Domain renewed for 2 years", updatedAt: 2 })), true);
    await admin.doc("projects/p1/checklist/pm1").set(item(pm, { text: "Admin login handed over" }));
    assert.equal(await allowed(updateDoc(doc(staff.db, "projects/p1/checklist/pm1"), { done: true, doneBy: "Staff", doneAt: 5, updatedAt: 5 })), true);
    assert.equal(await allowed(updateDoc(doc(staff.db, "projects/p1/checklist/pm1"), { text: "changed" })), false);
    assert.equal(await allowed(updateDoc(doc(staff.db, "projects/p1/checklist/pm1"), { order: 0 })), false);
    assert.equal(await allowed(deleteDoc(doc(staff.db, "projects/p1/checklist/s1"))), false);
    assert.equal(await allowed(setDoc(doc(users.sales.db, "projects/p1/checklist/x"), item(users.sales))), false);
    assert.equal(await allowed(deleteDoc(doc(pm.db, "projects/p1/checklist/s1"))), true);
  });
  test("sales documents: sales and admin write, PM reads, others nothing; shared copies open by link only", async () => {
    const sales = users.sales;
    const d = { kind: "proposal", title: "Proposal", status: "draft", sections: [], userId: sales.uid, createdBy: sales.uid, createdAt: 1 };
    assert.equal(await allowed(setDoc(doc(sales.db, "documents/d1"), d)), true);
    assert.equal(await allowed(updateDoc(doc(sales.db, "documents/d1"), { status: "sent" })), true);
    assert.equal(await allowed(getDoc(doc(users.project_manager.db, "documents/d1"))), true);
    assert.equal(await allowed(updateDoc(doc(users.project_manager.db, "documents/d1"), { status: "signed" })), false);
    for (const r of ["staff", "hr_manager", "client", "investor"]) assert.equal(await allowed(getDoc(doc(users[r].db, "documents/d1"))), false, r);
    assert.equal(await allowed(setDoc(doc(sales.db, "documents/company-profile"), { ...d, kind: "profile" })), true);
    assert.equal(await allowed(deleteDoc(doc(sales.db, "documents/company-profile"))), false);
    // Only admins delete documents, quick estimates and invoices.
    assert.equal(await allowed(deleteDoc(doc(sales.db, "documents/d1"))), false);
    assert.equal(await allowed(deleteDoc(doc(users.admin.db, "documents/company-profile"))), false);
    await admin.doc("estimates/eDel").set({ title: "Rough", userId: sales.uid });
    assert.equal(await allowed(deleteDoc(doc(sales.db, "estimates/eDel"))), false);
    assert.equal(await allowed(deleteDoc(doc(users.admin.db, "estimates/eDel"))), true);
    assert.equal(await allowed(deleteDoc(doc(sales.db, "invoices/i1"))), false);
    // Shared copies: anyone with the token reads it, even signed out; nobody lists them; only sales/admin write.
    const token = "abcdefghijklmnopqrstuvwxyz12";
    assert.equal(await allowed(setDoc(doc(sales.db, "shared", token), { doc: d, sharedAt: 1 })), true);
    assert.equal(await allowed(setDoc(doc(users.staff.db, "shared", token + "x"), { doc: d })), false);
    assert.equal(await allowed(setDoc(doc(sales.db, "shared", "short"), { doc: d })), false);
    const anonApp = initializeApp({ apiKey: "demo", projectId: PROJECT }, `anon-${Math.random()}`);
    apps.push(anonApp);
    const anon = getFirestore(anonApp);
    connectFirestoreEmulator(anon, "127.0.0.1", 8080);
    assert.equal(await allowed(getDoc(doc(anon, "shared", token))), true);
    assert.equal(await allowed(getDocs(collection(anon, "shared"))), false);
    assert.equal(await allowed(getDocs(collection(users.staff.db, "shared"))), false);
    assert.equal(await allowed(setDoc(doc(anon, "shared", token), { doc: {} })), false);
  });
  test("nobody can reassign ownership of a record", async () => {
    assert.equal(await allowed(updateDoc(doc(users.admin.db, "invoices", "i1"), { userId: users.admin.uid })), false);
  });
  test("disabled users lose access", async () => {
    await admin.doc(`users/${users.viewer.uid}`).update({ active: false });
    assert.equal(await allowed(getDocs(collection(users.viewer.db, "projects"))), false);
  });
});

describe("website products", () => {
  test("anyone (even signed out) reads; only admins write", async () => {
    const p = { slug: "salesmate", name: "SalesMate", enabled: true, order: 1 };
    assert.equal(await allowed(setDoc(doc(users.admin.db, "websiteProducts/salesmate"), p)), true);
    assert.equal(await allowed(updateDoc(doc(users.admin.db, "websiteProducts/salesmate"), { enabled: false })), true);
    for (const r of ["sales", "project_manager", "staff", "client", "investor", "pending"]) {
      assert.equal(await allowed(updateDoc(doc(users[r].db, "websiteProducts/salesmate"), { enabled: true })), false, r);
      assert.equal(await allowed(getDoc(doc(users[r].db, "websiteProducts/salesmate"))), true, r);
    }
    // The slug field must match the document id, and enabled must be true/false.
    assert.equal(await allowed(setDoc(doc(users.admin.db, "websiteProducts/other"), p)), false);
    assert.equal(await allowed(setDoc(doc(users.admin.db, "websiteProducts/salesmate"), { ...p, enabled: "yes" })), false);
    // Signed out: the public website lists and reads them.
    const app = initializeApp({ apiKey: "demo", projectId: PROJECT }, `anon-${Math.random()}`);
    apps.push(app);
    const anon = getFirestore(app);
    connectFirestoreEmulator(anon, "127.0.0.1", 8080);
    assert.equal(await allowed(getDocs(collection(anon, "websiteProducts"))), true);
    assert.equal(await allowed(setDoc(doc(anon, "websiteProducts/salesmate"), p)), false);
  });
});

describe("project assets: admin only and public links", () => {
  test("admin-only items are readable and writable by admins only", async () => {
    const staff = users.staff;
    await admin.doc(`users/${staff.uid}`).update({ employeeId: "empS" });
    await admin.doc("projects/p1").update({ teamIds: ["empS"] });
    const key = { kind: "note", title: "Server key", text: "secret", userId: users.admin.uid, createdBy: users.admin.uid, createdAt: 1 };
    assert.equal(await allowed(setDoc(doc(users.admin.db, "projects/p1/adminAssets/k1"), key)), true);
    assert.equal(await allowed(getDocs(collection(users.admin.db, "projects/p1/adminAssets"))), true);
    for (const r of ["project_manager", "staff", "sales", "hr_manager", "client", "investor"]) {
      assert.equal(await allowed(getDoc(doc(users[r].db, "projects/p1/adminAssets/k1"))), false, r);
      assert.equal(await allowed(getDocs(collection(users[r].db, "projects/p1/adminAssets"))), false, r);
      assert.equal(await allowed(setDoc(doc(users[r].db, "projects/p1/adminAssets/x"), key)), false, r);
    }
    const pem = new Uint8Array([45, 45, 45, 45]);
    const f = (u, p) => ref(u.storage, p);
    assert.equal(await allowed(uploadBytes(f(users.admin, "projects/p1/admin/k2/server.pem"), pem)), true);
    assert.equal(await allowed(getBytes(f(users.admin, "projects/p1/admin/k2/server.pem"))), true);
    for (const r of ["project_manager", "staff"]) {
      assert.equal(await allowed(getBytes(f(users[r], "projects/p1/admin/k2/server.pem"))), false, r);
      assert.equal(await allowed(uploadBytes(f(users[r], "projects/p1/admin/k3/x.pem"), pem)), false, r);
      assert.equal(await allowed(deleteObject(f(users[r], "projects/p1/admin/k2/server.pem"))), false, r);
    }
    assert.equal(await allowed(deleteObject(f(users.admin, "projects/p1/admin/k2/server.pem"))), true);
  });
  test("public copies: anyone opens one by its link, nobody lists them, only admins make or remove them", async () => {
    const token = "pubtoken1234567890abcdef";
    const copy = { kind: "note", title: "Brief", text: "hello", from: "Fyntric", projectId: "p1", assetId: "a1", sharedAt: 1 };
    assert.equal(await allowed(setDoc(doc(users.admin.db, "publicAssets", token), copy)), true);
    assert.equal(await allowed(setDoc(doc(users.admin.db, "publicAssets", "short"), copy)), false);
    for (const r of ["project_manager", "staff", "sales"]) {
      assert.equal(await allowed(setDoc(doc(users[r].db, "publicAssets", token + r), copy)), false, r);
      assert.equal(await allowed(deleteDoc(doc(users[r].db, "publicAssets", token))), false, r);
    }
    const anonApp = initializeApp({ apiKey: "demo", projectId: PROJECT }, `anon-${Math.random()}`);
    apps.push(anonApp);
    const anon = getFirestore(anonApp);
    connectFirestoreEmulator(anon, "127.0.0.1", 8080);
    assert.equal(await allowed(getDoc(doc(anon, "publicAssets", token))), true);
    assert.equal(await allowed(getDocs(collection(anon, "publicAssets"))), false);
    assert.equal(await allowed(getDocs(collection(users.staff.db, "publicAssets"))), false);
    const bytes = new Uint8Array([1, 2, 3]);
    const f = (u, p) => ref(u.storage, p);
    assert.equal(await allowed(uploadBytes(f(users.admin, `public/${token}/brief.pdf`), bytes)), true);
    assert.equal(await allowed(uploadBytes(f(users.staff, `public/${token}x/brief.pdf`), bytes)), false);
    assert.equal(await allowed(deleteObject(f(users.staff, `public/${token}/brief.pdf`))), false);
    assert.equal(await allowed(deleteObject(f(users.admin, `public/${token}/brief.pdf`))), true);
    assert.equal(await allowed(deleteDoc(doc(users.admin.db, "publicAssets", token))), true);
    assert.equal(await allowed(getDoc(doc(anon, "publicAssets", token))), true); // missing doc reads as empty, not an error
  });
});

describe("chat", () => {
  const CHATTERS = ["admin", "project_manager", "hr_manager", "sales", "staff", "client"];
  const dm = (a, b) => { const m = [a, b].sort(); return { id: `dm_${m[0]}_${m[1]}`, members: m }; };
  test("directory: people who can chat add themselves with their real role; investors and viewers can't use it", async () => {
    for (const r of CHATTERS) {
      assert.equal(await allowed(setDoc(doc(users[r].db, "chatUsers", users[r].uid), { name: r, role: r, updatedAt: 1 })), true, r);
    }
    assert.equal(await allowed(setDoc(doc(users.staff.db, "chatUsers", users.staff.uid), { name: "x", role: "admin", updatedAt: 1 })), false);
    assert.equal(await allowed(setDoc(doc(users.staff.db, "chatUsers", users.sales.uid), { name: "x", role: "sales", updatedAt: 1 })), false);
    assert.equal(await allowed(getDocs(collection(users.staff.db, "chatUsers"))), true);
    for (const r of ["investor", "viewer", "pending"]) {
      assert.equal(await allowed(getDocs(collection(users[r].db, "chatUsers"))), false, r);
      assert.equal(await allowed(setDoc(doc(users[r].db, "chatUsers", users[r].uid), { name: r, role: "staff", updatedAt: 1 })), false, r);
    }
    assert.equal(await allowed(setDoc(doc(users.admin.db, "chatUsers", users.investor.uid), { name: "inv", role: "investor", updatedAt: 1 })), false);
  });
  test("direct chats: anyone who can chat starts one; only the two people read it and its messages", async () => {
    const staff = users.staff, sales = users.sales;
    const c = dm(staff.uid, sales.uid);
    const chat = { type: "direct", members: c.members, createdBy: staff.uid, createdAt: 1, updatedAt: 1, last: null, reads: {} };
    assert.equal(await allowed(setDoc(doc(staff.db, "chats", "dm_wrong_id"), chat)), false);
    assert.equal(await allowed(setDoc(doc(staff.db, "chats", c.id), { ...chat, members: [...c.members].reverse() })), false);
    const iv = dm(staff.uid, users.investor.uid);
    assert.equal(await allowed(setDoc(doc(staff.db, "chats", iv.id), { ...chat, members: iv.members })), false); // investor isn't in the directory
    const other = dm(users.hr_manager.uid, sales.uid);
    assert.equal(await allowed(setDoc(doc(staff.db, "chats", other.id), { ...chat, members: other.members })), false); // not a member
    assert.equal(await allowed(setDoc(doc(staff.db, "chats", c.id), chat)), true);
    assert.equal(await allowed(getDoc(doc(sales.db, "chats", c.id))), true);
    assert.equal(await allowed(getDocs(query(collection(sales.db, "chats"), where("members", "array-contains", sales.uid)))), true);
    assert.equal(await allowed(getDoc(doc(users.hr_manager.db, "chats", c.id))), false);
    assert.equal(await allowed(getDoc(doc(users.admin.db, "chats", c.id))), false);
    const msg = { from: staff.uid, fromName: "Staff", text: "Hi", createdAt: 2 };
    assert.equal(await allowed(setDoc(doc(staff.db, "chats", c.id, "messages", "m1"), msg)), true);
    assert.equal(await allowed(setDoc(doc(sales.db, "chats", c.id, "messages", "m2"), msg)), false); // pretending to be staff
    assert.equal(await allowed(setDoc(doc(users.hr_manager.db, "chats", c.id, "messages", "m3"), { ...msg, from: users.hr_manager.uid })), false);
    assert.equal(await allowed(setDoc(doc(staff.db, "chats", c.id, "messages", "m4"), { ...msg, file: { name: "a.zip", size: 3 * 1024 * 1024, mime: "x", path: `chats/${c.id}/m4/a.zip` } })), false);
    assert.equal(await allowed(setDoc(doc(staff.db, "chats", c.id, "messages", "m5"), { ...msg, file: { name: "a.pdf", size: 1024, mime: "application/pdf", path: `chats/${c.id}/m5/a.pdf` } })), true);
    assert.equal(await allowed(getDocs(collection(sales.db, "chats", c.id, "messages"))), true);
    assert.equal(await allowed(getDocs(collection(users.hr_manager.db, "chats", c.id, "messages"))), false);
    assert.equal(await allowed(updateDoc(doc(staff.db, "chats", c.id, "messages", "m1"), { text: "edited" })), false);
    // Preview and own read time only.
    assert.equal(await allowed(updateDoc(doc(staff.db, "chats", c.id), { last: { text: "Hi", from: staff.uid, fromName: "Staff", at: 2 }, updatedAt: 2, [`reads.${staff.uid}`]: 2 })), true);
    assert.equal(await allowed(updateDoc(doc(sales.db, "chats", c.id), { [`reads.${sales.uid}`]: 3 })), true);
    assert.equal(await allowed(updateDoc(doc(sales.db, "chats", c.id), { [`reads.${staff.uid}`]: 0 })), false);
    assert.equal(await allowed(updateDoc(doc(sales.db, "chats", c.id), { members: [sales.uid, users.hr_manager.uid] })), false);
    assert.equal(await allowed(deleteDoc(doc(staff.db, "chats", c.id))), false);
    // Files: members upload up to 2 MB and open them; others can't.
    const f = (u, p) => ref(u.storage, p);
    assert.equal(await allowed(uploadBytes(f(staff, `chats/${c.id}/m5/a.pdf`), new Uint8Array(1024))), true);
    assert.equal(await allowed(getBytes(f(sales, `chats/${c.id}/m5/a.pdf`))), true);
    assert.equal(await allowed(getBytes(f(users.hr_manager, `chats/${c.id}/m5/a.pdf`))), false);
    assert.equal(await allowed(uploadBytes(f(staff, `chats/${c.id}/m6/big.bin`), new Uint8Array(2 * 1024 * 1024 + 1))), false);
    assert.equal(await allowed(uploadBytes(f(users.hr_manager, `chats/${c.id}/m7/x.txt`), new Uint8Array(3))), false);
    assert.equal(await allowed(deleteObject(f(staff, `chats/${c.id}/m5/a.pdf`))), false);
    // Investors and viewers have no chat at all, even if they were a member.
    await admin.doc("chats/legacy").set({ type: "group", name: "Old", members: [users.investor.uid, users.viewer.uid], createdBy: users.admin.uid, createdAt: 1 });
    assert.equal(await allowed(getDoc(doc(users.investor.db, "chats", "legacy"))), false);
    assert.equal(await allowed(getDocs(collection(users.investor.db, "chats", "legacy", "messages"))), false);
  });
  test("groups: only admins create, rename and change members; members chat", async () => {
    const a = users.admin, staff = users.staff;
    const g = { type: "group", name: "Delivery", members: [a.uid, staff.uid], createdBy: a.uid, createdAt: 1, updatedAt: 1, last: null, reads: {} };
    assert.equal(await allowed(setDoc(doc(staff.db, "chats", "g-staff"), { ...g, createdBy: staff.uid })), false);
    assert.equal(await allowed(setDoc(doc(users.project_manager.db, "chats", "g-pm"), { ...g, members: [users.project_manager.uid], createdBy: users.project_manager.uid })), false);
    assert.equal(await allowed(setDoc(doc(a.db, "chats", "g1"), g)), true);
    assert.equal(await allowed(setDoc(doc(staff.db, "chats", "g1", "messages", "x"), { from: staff.uid, fromName: "S", text: "hello team", createdAt: 3 })), true);
    assert.equal(await allowed(getDoc(doc(users.sales.db, "chats", "g1"))), false);
    assert.equal(await allowed(updateDoc(doc(staff.db, "chats", "g1"), { name: "Mine" })), false);
    assert.equal(await allowed(updateDoc(doc(staff.db, "chats", "g1"), { members: [a.uid, staff.uid, users.sales.uid] })), false);
    assert.equal(await allowed(updateDoc(doc(a.db, "chats", "g1"), { name: "Delivery team", members: [a.uid, staff.uid, users.sales.uid], updatedAt: 4 })), true);
    assert.equal(await allowed(getDoc(doc(users.sales.db, "chats", "g1"))), true);
    assert.equal(await allowed(deleteDoc(doc(staff.db, "chats", "g1"))), false);
    assert.equal(await allowed(deleteDoc(doc(staff.db, "chats", "g1", "messages", "x"))), false);
    assert.equal(await allowed(deleteDoc(doc(a.db, "chats", "g1", "messages", "x"))), true);
    assert.equal(await allowed(deleteDoc(doc(a.db, "chats", "g1"))), true);
  });
  test("push devices: people save their own; other chatters can read them to notify", async () => {
    const d = { endpoint: "https://fcm.googleapis.com/fcm/send/x", p256dh: "k", auth: "a", createdAt: 1 };
    assert.equal(await allowed(setDoc(doc(users.staff.db, "pushSubs", users.staff.uid, "devices", "d1"), d)), true);
    assert.equal(await allowed(setDoc(doc(users.staff.db, "pushSubs", users.sales.uid, "devices", "d1"), d)), false);
    assert.equal(await allowed(getDocs(collection(users.sales.db, "pushSubs", users.staff.uid, "devices"))), true);
    assert.equal(await allowed(getDocs(collection(users.viewer.db, "pushSubs", users.staff.uid, "devices"))), false);
    assert.equal(await allowed(deleteDoc(doc(users.staff.db, "pushSubs", users.staff.uid, "devices", "d1"))), true);
  });
});

describe("extra roles (Also acts as)", () => {
  test("a project manager who also runs HR gets HR's access, on both Firestore and Storage", async () => {
    const pmhr = await signUp("pmhr");
    await setDoc(doc(pmhr.db, "users", pmhr.uid), { email: "pmhr", displayName: "pmhr", role: "pending", active: true });
    await admin.doc(`users/${pmhr.uid}`).update({ role: "project_manager" });
    assert.equal(await allowed(getDoc(doc(pmhr.db, "salaries", "emp1"))), false);
    // Only admins give extra roles, and only team roles.
    assert.equal(await allowed(updateDoc(doc(pmhr.db, "users", pmhr.uid), { extraRoles: ["hr_manager"] })), false);
    assert.equal(await allowed(updateDoc(doc(users.admin.db, "users", pmhr.uid), { extraRoles: ["admin"] })), false);
    assert.equal(await allowed(updateDoc(doc(users.admin.db, "users", pmhr.uid), { extraRoles: "hr_manager" })), false);
    assert.equal(await allowed(updateDoc(doc(users.admin.db, "users", pmhr.uid), { extraRoles: ["hr_manager"] })), true);
    assert.equal(await allowed(getDoc(doc(pmhr.db, "salaries", "emp1"))), true);
    assert.equal(await allowed(setDoc(doc(pmhr.db, "salaries", "emp2"), { current: { total: 1 } })), true);
    // Still a project manager too.
    assert.equal(await allowed(updateDoc(doc(pmhr.db, "projects", "p1"), { status: "in_progress" })), true);
    // Not admin.
    assert.equal(await allowed(getDocs(collection(pmhr.db, "users"))), false);
    // Extra sales role works in Storage too.
    await admin.doc(`users/${pmhr.uid}`).update({ extraRoles: ["sales"] });
    assert.equal(await allowed(uploadBytes(ref(pmhr.storage, "gallery/sales/x1/a.png"), new Uint8Array([1]), { contentType: "image/png" })), true);
    await admin.doc(`users/${pmhr.uid}`).update({ extraRoles: [] });
    assert.equal(await allowed(getDoc(doc(pmhr.db, "salaries", "emp1"))), false);
    assert.equal(await allowed(uploadBytes(ref(pmhr.storage, "gallery/sales/x2/a.png"), new Uint8Array([1]), { contentType: "image/png" })), false);
  });
  test("extra roles do nothing for viewers, clients, investors or pending people, and can't be self-granted at sign-up", async () => {
    const v = await signUp("vx");
    assert.equal(await allowed(setDoc(doc(v.db, "users", v.uid), { email: "vx", displayName: "vx", role: "pending", active: true, extraRoles: ["hr_manager"] })), false);
    await setDoc(doc(v.db, "users", v.uid), { email: "vx", displayName: "vx", role: "pending", active: true });
    await admin.doc(`users/${v.uid}`).update({ extraRoles: ["hr_manager"] });
    assert.equal(await allowed(getDoc(doc(v.db, "salaries", "emp1"))), false);
    await admin.doc(`users/${v.uid}`).update({ role: "viewer" });
    assert.equal(await allowed(getDoc(doc(v.db, "salaries", "emp1"))), false);
  });
});

describe("recent opens", () => {
  test("each person keeps their own last-opened order", async () => {
    assert.equal(await allowed(setDoc(doc(users.staff.db, "recentOpens", users.staff.uid), { projects: { p1: 1 } }, { merge: true })), true);
    assert.equal(await allowed(getDoc(doc(users.staff.db, "recentOpens", users.staff.uid))), true);
    assert.equal(await allowed(getDoc(doc(users.sales.db, "recentOpens", users.staff.uid))), false);
    assert.equal(await allowed(setDoc(doc(users.sales.db, "recentOpens", users.staff.uid), { projects: {} })), false);
  });
});

describe("signatures", () => {
  const png = "data:image/png;base64,iVBORw0KGgo=";
  test("admins manage saved signatures; people who prepare documents read them", async () => {
    const t = { name: "Midhun Vijay", designation: "CEO", image: png, order: 0 };
    assert.equal(await allowed(setDoc(doc(users.admin.db, "signatures/s1"), t)), true);
    assert.equal(await allowed(setDoc(doc(users.admin.db, "signatures/s2"), { ...t, image: "https://example.com/x.png" })), false);
    assert.equal(await allowed(setDoc(doc(users.admin.db, "signatures/s3"), { ...t, name: "" })), false);
    for (const r of ["sales", "hr_manager", "project_manager"]) {
      assert.equal(await allowed(getDocs(collection(users[r].db, "signatures"))), true, r);
      assert.equal(await allowed(setDoc(doc(users[r].db, "signatures/x"), t)), false, r);
      assert.equal(await allowed(deleteDoc(doc(users[r].db, "signatures/s1"))), false, r);
    }
    for (const r of ["staff", "client", "investor"]) assert.equal(await allowed(getDocs(collection(users[r].db, "signatures"))), false, r);
    assert.equal(await allowed(deleteDoc(doc(users.admin.db, "signatures/s1"))), true);
  });
  test("sales staff choose who signs a receipt for money received, and change nothing else", async () => {
    const sales = users.sales;
    await admin.doc("payments/pr1").set({ direction: "received", amount: 100, invoiceId: "i1", userId: sales.uid, createdAt: 1 });
    await admin.doc("payments/pp1").set({ direction: "paid", amount: 50, userId: users.admin.uid, createdAt: 1 });
    const signatory = { id: "s1", name: "Midhun Vijay", designation: "CEO", image: png };
    assert.equal(await allowed(updateDoc(doc(sales.db, "payments/pr1"), { signatory, updatedAt: 2 })), true);
    assert.equal(await allowed(updateDoc(doc(sales.db, "payments/pr1"), { amount: 1 })), false);
    assert.equal(await allowed(updateDoc(doc(sales.db, "payments/pp1"), { signatory, updatedAt: 2 })), false);
  });
});
