# Roles and permissions

The matrix lives in two places that must stay in sync:

- `src/config/roles.ts` decides what the **app shows** (menus, buttons, which records are fetched).
- `firestore.rules` decides what the **database allows**, so nobody can bypass the UI.
- `storage.rules` does the same for **files in Firebase Storage** (the gallery), reading each person's role from their Firestore profile.

`npm run test:rules` checks the important cases against the emulator.

## Who sees what

The same table is shown in the app under **Users & roles > Roles & permissions**, generated from `roles.ts`.

Legend: **Full** = view, add, edit, delete all records · **View** = read-only, all records · **Own** = add, and see/edit only their own entries · **Linked** = only records for their client company · – = hidden

| Module | Admin | Project Manager | HR Manager | Sales Staff | Other Staff | Client | Investor | Viewer |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Chat | Full (creates groups) | Chat | Chat | Chat | Chat | Chat | – | – |
| Employees | Full | View | View | – | – | – | View | View |
| Attendance (team view) | Full | View & correct | View | – | – | – | View | View |
| My Attendance (check in/out) | Own | Own | Own | Own | Own | – | – | – |
| Leave | Full (approves) | View all, edit own | Full (approves) | Own | Own | – | View | View |
| Hiring (candidates) | Full | – | Full | – | – | – | – | – |
| Aptitude tests | Full | – | Full | – | – | – | – | – |
| Salary structure | Full | – | Full | – | – | – | – | – |
| Resignations | Full | – | Full | – | – | – | – | – |
| Leads and follow-ups | Full | View | – | Full | – | – | – | View |
| Quick estimates | Full | View | – | Edit (no delete) | – | – | View | View |
| Clients | Full | View | – | Full | – | – | View | View |
| Products & services | Full | View | View | Full | – | – | View | View |
| Sales gallery | Full | View | View | Full | – | – | View | View |
| Projects | Full | Full | View | View | Their team's | Linked | View | View |
| Timesheets | Full | Full | Own | Own | Own | – | – | – |
| Suppliers, purchase bills | Full | – | – | – | – | – | View | View |
| Invoices | Full | View | – | Add & edit (no delete) | – | Linked | View | View |
| Payments | Full | – | – | Record received | – | – | View | View |
| Expenses | Full (approves) | Own | Own | Own | Own | – | View | View |
| Reports | Full | – | – | – | – | – | View | View |
| Settings, Users & roles | Full | – | – | – | – | – | – | – |
| Activity log | View (read-only) | – | – | – | – | – | – | – |

## One person, more than one role

In **Users & roles**, an admin can tick **Also acts as** for someone whose main role is Project Manager, HR Manager, Sales Staff or Other Staff. For example, a project manager who also runs HR gets *Project Manager* as the main role and *HR Manager* as an extra role.

- They get everything each of their roles allows. Where two roles differ, the wider permission wins (for example, "all records" beats "own records").
- The main role stays their title (directory, chat, documents). The menu and header show "Project Manager · also HR Manager".
- Only these four team roles can be extra roles. Admin can't be added as an extra role, and extra roles do nothing for Admin, Client, Investor, Viewer or pending accounts.
- The server enforces it: `hasRole()` in `firestore.rules` and `storage.rules` checks the main role or `users/{uid}.extraRoles`. Only admins can set `extraRoles`, and only to those four roles.
- In the app, use `hasRole(profile, ...)`, `permissionFor(profile, module)` and `canRead(profile, module)` (pass the profile, not `profile.role`) so extra roles count.

## Rules that protect the workflow

- New sign-ups are **pending** and see nothing until an admin gives them a role. Nobody can set their own role.
- **Invitations** (`invites/{email}`) let an admin set the role in advance. The person gets it on first sign-in only if their email is verified (Google sign-in) and matches; the rules check the role, client and employee link against the invitation.
- **Aptitude tests**: question papers (`exams`) hold their answer keys, so only Admin and HR Manager can read them. A candidate's test (`examInvites/{token}`) opens by link without signing in and holds only the questions. Anyone with the link can start it once before it expires, then save answers and submit only until their time runs out (plus 30 seconds), checked against the server's clock. Nobody can list tests except Admin and HR.
- **HR Manager** can create employee records (not edit them) and invitations only for the Other Staff role with no client link, so a hired candidate can be converted into a team member.
- **Files** (certificates, signed offers) are stored in the `files` collection as data (under 1 MB each) because Firebase Storage needs the paid plan. Only Admin and HR can read or delete them.
- **Activity log** (`logs`): everyone signed in adds entries for their own sign-ins and changes, stamped with the server time. Nobody can edit or delete an entry, and only Admin can read them.
- Giving someone a team role (Project Manager, HR, Sales, Other Staff) creates their **employee record** automatically; only admins edit employee records.
- Admins can't change their own role or disable themselves, so the company always keeps an admin.
- Staff can edit or withdraw their own leave and expense claims **only while pending**, and can never approve them.
- Staff check in and check out once; afterwards only Admin and Project Managers can correct the entry.
- Sales staff can record money **received** against invoices; only admins record money paid out against purchase bills.
- Every record stores who created it (`userId`) and whose employee record it belongs to (`employeeId`), and neither can be changed afterwards.
- Disabling a user (Users & roles > Account active) cuts off their access immediately.
- Project budgets are hidden from Clients and Other Staff in the app.
- Other Staff see a project (and its task board, assets and checklist) only when they're in its **Team**. They can save its progress, which follows the task board.
- Only **admins delete** documents of any kind: quick estimates, NDAs, questionnaires, proposals, agreements and invoices (an invoice with payments can't be deleted).
- Other Staff have no Sales section: no prices, products or gallery.
- Project managers can list admin and project manager accounts, to pick a project's manager.

## Changing a permission

1. Edit `PERMISSIONS` in `src/config/roles.ts`.
2. Make the same change in the matching `match /<collection>/{id}` block of `firestore.rules`.
3. For gallery files, change `storage.rules` too.
4. Run `npm run test:rules`, then deploy the rules with `npx firebase deploy --only firestore:rules,storage` (or paste them in the Firebase console).

## Investments and withdrawals

`investments` and `withdrawals` (Finance → Investments) are open to **admins and investors only**. Admins record, edit and delete; investors read.
Each record names the investor by investor ID only (`investorNo`, e.g. FTI-001, stored on `users/{uid}` and given on their first investment).
An investor sees other investors as "Investor FTI-00x" and their reference and notes as "Private". A withdrawal's `kind` is `profit` (capital unchanged) or `capital` (capital in business goes down).


**Chat** (`/chat`) is for everyone except **investors and viewers** (and pending or disabled users): admins, project managers, HR managers, sales, Other Staff and clients.
Anyone who can chat starts a direct chat with anyone in the directory (`chatUsers`); only **admins** create groups, rename them, change members or delete them.
Only a chat's members read it and its messages (`chats/{id}/messages`). Files go to Storage at `chats/{id}/{messageId}/` with a **2 MB** limit per file, and only members open them.
