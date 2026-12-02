"use client";

import { ChevronDown, Mail, MessageCircle, Phone, Search } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useProfile } from "@/components/auth/AuthProvider";
import { useSettings } from "@/components/settings/SettingsProvider";
import { Card } from "@/components/ui/Card";
import { inputClasses } from "@/components/ui/fieldStyles";
import { PageHeader } from "@/components/ui/PageHeader";
import { canRead, INTERNAL_ROLES, ROLE_LABELS, type ModuleKey, type Role } from "@/config/roles";
import { cn } from "@/lib/cn";
import { whatsAppHref } from "@/lib/share";

interface Topic {
  title: string;
  /** Shown only to people who can open this part of the app. */
  module?: ModuleKey;
  roles?: Role[];
  href?: string;
  linkLabel?: string;
  steps: string[];
}

interface Section {
  title: string;
  topics: Topic[];
}

const GUIDE: Section[] = [
  {
    title: "Getting started",
    topics: [
      {
        title: "Signing in and your role",
        steps: [
          "Sign in with your work email. A new account waits for an admin to give it a role; until then you'll see a waiting screen.",
          "Your role decides which menus you see and what you can change. Ask an admin if something you need is missing.",
          "Switch between light and dark with the sun/moon button at the top, or in Settings → App.",
        ],
      },
      {
        title: "Installing the app on your phone",
        steps: [
          "Android (Chrome): open the ERP, open the menu (☰) and tap Install app at the bottom, then Install. Or use Chrome's ⋮ menu → Install app / Add to Home screen.",
          "iPhone: open the ERP in Safari, tap Share, then Add to Home Screen.",
          "Computer (Chrome or Edge): click Install app at the bottom of the menu, or the install icon in the address bar.",
          "The app opens from its own icon without the browser bar, and always shows live data. It needs an internet connection.",
        ],
      },
      {
        title: "Finding your way around",
        steps: [
          "The menu on the left (the ☰ button on a phone) is grouped into HR, Sales, Delivery, Purchases, Finance and Insights.",
          "Every list has a search box and status filters at the top. Click a row to open its details.",
          "Changes save as soon as you press Save; there's no separate publish step.",
        ],
      },
    ],
  },
  {
    title: "Your day",
    topics: [
      {
        title: "Checking in and out",
        module: "attendance",
        roles: INTERNAL_ROLES,
        href: "/hr/attendance",
        steps: [
          "Open My Attendance and press Check in when you start work. You check in once a day.",
          "Stepping away (lunch, an errand, a gap in flexible or part-time hours)? Press Take a break, and Resume work when you're back. Take as many breaks as you need.",
          "Press Check out when you finish for the day. Checking out during a break ends the break.",
          "Hours worked are check-in to check-out less your breaks. A check-in after the office opening time shows as late. The calendar shows each day's hours.",
        ],
      },
      {
        title: "Applying for leave",
        module: "leave",
        roles: INTERNAL_ROLES,
        href: "/hr/leave",
        steps: ["Open Leave → New leave, pick the dates and type, and add a reason.", "HR approves or rejects it; you can edit or cancel it while it's still pending."],
      },
      {
        title: "Timesheets and expense claims",
        module: "timesheets",
        roles: INTERNAL_ROLES,
        steps: [
          "Timesheets: log the hours you spent on each project.",
          "Expenses: add what you paid for work with the bill amount and category. It stays Pending until an admin approves and reimburses it.",
        ],
      },
      {
        title: "Your payslips",
        module: "payroll",
        roles: ["project_manager", "sales", "staff"],
        href: "/hr/payroll",
        steps: ["Open Payroll to see each month's payslip once HR marks it paid.", "Open a month and press Download PDF to save or print it."],
      },
    ],
  },
  {
    title: "Sales",
    topics: [
      {
        title: "Adding a lead",
        module: "leads",
        href: "/crm/leads",
        steps: [
          "Leads → New lead. Pick every service they're interested in (you can choose more than one).",
          "If you've already spoken to them, write what you discussed in Summary of discussion: it's saved on the lead's first call in the follow-up list.",
          "Change a lead's stage straight from the list or the lead page with the coloured stage dropdown; there's no need to open Edit.",
          "When a deal is won, press Convert to client on the lead page.",
        ],
      },
      {
        title: "Follow-ups",
        module: "followups",
        steps: ["On a lead's page, press Add under Follow-ups to plan a call or meeting.", "After the call, edit it, set it to Done and write the summary of discussion."],
      },
      {
        title: "Making a quick estimate",
        module: "estimates",
        href: "/crm/documents",
        steps: [
          "A quick estimate is the rough cost you share early in the conversation; the proposal / SOW is the formal one. On a lead's page, under Documents, click Quick estimate (or Sales → Documents → Client documents → New quick estimate). Add items from your products, or type your own.",
          "Each line is one-time, yearly or monthly. Totals are shown separately for each kind.",
          "A discount box appears for each kind of charge you've added: one-time total, annual recurring and monthly recurring.",
          "Open the quick estimate to print it, download it, or share it on WhatsApp or email.",
        ],
      },
      {
        title: "Sales documents (profile, NDA, SOW, agreement)",
        module: "documents",
        href: "/crm/documents",
        steps: [
          "Sales → Documents: set up the company profile once and add a case study for each project worth showing (problem, what you built, result, screenshots).",
          "First contact: on a lead's page press Send company profile. Case studies for the same services are ticked; you get one message with all the links to send on WhatsApp or email.",
          "On a lead's, client's or project's page, use New: NDA, Questionnaire, Proposal / SOW or Agreement. Each starts from the template in Sales → Documents → Templates; edit it freely.",
          "Each document is one record: it shows on the lead, the client and the project it belongs to. When a lead becomes a client, its documents move along.",
          "Scope of work & quotation: with Hourly breakdown, enter hours per task (with group headings) at your rate; add a separate service such as data upload with its own rate and milestones. Or choose Fixed price to use a total or the lead's quick estimate. Totals, milestone amounts and the AMC are worked out for you.",
          "Payment methods under Payment terms show your bank and UPI details from Settings, with a QR code clients can scan.",
          "Changes after sending? Press New revision: it makes Rev. 2 and marks the old one replaced. When the client signs, press Mark accepted and attach the signed scan or photo; it stays with the document and only your team can open it.",
          "Share makes a link anyone can open and save as PDF, without signing in. Stop sharing turns the link off.",
        ],
      },
      {
        title: "Products and the sales gallery",
        module: "products",
        steps: [
          "Products & services is your price list; quick estimates fill prices from it.",
          "Gallery holds photos, brochures and demo videos. Make a file public to share its link with clients.",
        ],
      },
    ],
  },
  {
    title: "Delivery",
    topics: [
      {
        title: "Running a project",
        module: "projects",
        href: "/projects",
        steps: [
          "Projects → New project or Edit project: pick the project manager (only admins and project managers are listed) and tick the team members under Team.",
          "Other Staff see only the projects whose team they're in, in the project list and on their dashboard.",
          "Click a project to open it. Summary shows its details and counts. Progress fills in by itself: tasks in Done out of all tasks on the planner.",
          "Task planner: Add task, assign it to a team member and drag the card across To do, In progress, In review and Done. On a phone, press and hold a card before dragging, or open it and change the status.",
          "Team members see the board and move the tasks assigned to them. Admins and project managers add, edit and delete tasks.",
          "Assets: upload files (designs, documents) and write notes (logins, hosting details) for the project.",
          "Delivery checklist: add what must be done before handing over, tick items off, and drag the handle to reorder. The counts at the top show what's pending.",
        ],
      },
    ],
  },
  {
    title: "Finance",
    topics: [
      {
        title: "Raising an invoice",
        module: "invoices",
        href: "/finance/invoices",
        steps: [
          "Invoices → New invoice. To save typing, pick a saved quick estimate in Fill from quick estimate: its one-time items, their discount, notes and client are filled in, and you can change anything before saving.",
          "Yearly or monthly lines on the quick estimate (AMC, hosting) aren't billed on this invoice. Tick the box to add them to Recurring billing and pick the date the first one is due.",
          "Leave the invoice number blank to get the next number automatically.",
          "Open the invoice to print it or send it to the client.",
        ],
      },
      {
        title: "Recurring billing (AMC, hosting)",
        module: "recurring",
        href: "/finance/recurring",
        steps: [
          "Finance → Recurring billing lists charges billed every year or month, with the next billing date. Add one by hand, or tick the box when invoicing a quick estimate that has yearly or monthly lines.",
          "Two weeks before a charge is due, it shows on your dashboard. Click Raise invoice: a new invoice opens filled in for the period (e.g. 1 Dec 2027 – 30 Nov 2028). Check it and save.",
          "Saving that invoice moves the next billing date one year (or month) on. Nothing is billed automatically.",
          "Pause a charge to stop reminders for a while, or End it when the client stops the service.",
        ],
      },
      {
        title: "Recording payments",
        module: "payments",
        steps: ["Payments → New payment, pick the invoice and amount. The invoice becomes Part paid or Paid by itself.", "Open a payment to print or share the receipt."],
      },
      {
        title: "Investments and profit withdrawals",
        module: "investments",
        href: "/finance/investments",
        steps: [
          "Finance → Investments is open to admins and investors only. Admins record; investors see the totals and the lists.",
          "Record investment: pick the investor (any team member with the Investor or Admin role), the date, amount and how it was paid. Someone investing for the first time gets the next investor ID (FTI-001, FTI-002…).",
          "Record withdrawal: choose Profit (a share of profit paid out; their capital stays the same) or Capital (part of their investment returned; their capital goes down).",
          "By investor shows each investor's invested amount, capital returned, capital still in the business, their share of it, and profit withdrawn. Click a row to see that investor's entries.",
          "Investors see their own figures at the top. Other investors appear only as their investor ID, and their references and notes stay private.",
          "Click an entry to edit it, or delete it from there. Export CSV downloads the list you're looking at.",
        ],
      },
      {
        title: "Purchases and expenses",
        module: "purchases",
        steps: ["Purchases: record bills from suppliers.", "Expenses: approve staff claims and mark them reimbursed. Salaries from Payroll appear here automatically as one Salaries entry a month."],
      },
    ],
  },
  {
    title: "HR",
    topics: [
      {
        title: "Employees and salary structures",
        module: "employees",
        href: "/hr/employees",
        steps: [
          "A team member's employee record is made when you approve or invite them.",
          "On an employee's page, the Salary tab holds their monthly salary structure (Basic, HRA and so on). Revise it when their pay changes; the history is kept.",
        ],
      },
      {
        title: "Running payroll",
        module: "payroll",
        roles: ["admin", "hr_manager"],
        href: "/hr/payroll",
        steps: [
          "Open Payroll and pick the month. Press Prepare all, or Prepare payslip for one person.",
          "Each payslip starts from the salary structure. Enter unpaid (LOP) days and the salary is cut in proportion; add bonus or other earnings, and TDS or advances under deductions.",
          "PF, ESI and professional tax are suggested from Settings → Defaults.",
          "Salespeople get commission on the invoices they raised that month (value before GST), using the slabs in Settings → Defaults.",
          "Open a payslip and press Mark as paid when the salary is transferred. It's then added to expenses, reports and the dashboard.",
          "Download PDF saves the payslip; Email to employee sends it to their work email.",
        ],
      },
      {
        title: "Resignations",
        module: "exits",
        steps: [
          "When a team member resigns in the app, it appears on your dashboard and on their employee page under Resignation. It reaches you 24 hours after they submit it; until then they can cancel it.",
          "If someone tells you in person or on the phone, open their employee page → Resignation and press Send resignation link (WhatsApp) or Copy resignation link. The page is at /hr/resign.",
          "Press Process to set the notice period, last working day, exit interview and checklist. A resignation by email or letter can be recorded there too.",
          "The employee can withdraw it until you start processing it.",
        ],
      },
      {
        title: "Hiring and offer letters",
        module: "candidates",
        steps: ["Hiring tracks each candidate through the interview rounds.", "Prepare the offer letter from the candidate's page; its wording comes from Settings → Offer letter."],
      },
    ],
  },
  {
    title: "Admin",
    topics: [
      {
        title: "Users and roles",
        module: "users",
        href: "/admin/users",
        steps: ["Approve new sign-ups and give each person a role, or invite someone by email.", "Turn an account off when someone leaves; their records stay."],
      },
      {
        title: "Settings",
        module: "settings",
        href: "/settings",
        steps: [
          "Business: company details and logo, printed on quick estimates, invoices, receipts, offer letters and payslips.",
          "Lists: the options in dropdowns (services, lead sources, expense categories…).",
          "Defaults: office hours, GST, quick estimate terms, sales commission slabs and payroll deductions.",
          "App: theme for now; language and subscription options will go here later.",
        ],
      },
      {
        title: "Reports and the activity log",
        module: "reports",
        steps: ["Reports show sales, income, spending, wages and profit for each financial year.", "The activity log (admins) shows who changed what, and when."],
      },
    ],
  },
  {
    title: "Something else",
    topics: [
      {
        title: "Leaving the company",
        roles: INTERNAL_ROLES,
        href: "/hr/resign",
        linkLabel: "Continue",
        steps: [
          "If something at work isn't right, please talk to your manager or HR first. Most problems can be fixed.",
          "If you've decided to resign, you can do it here. It reaches HR 24 hours after you submit it, and until then you can cancel it.",
        ],
      },
    ],
  },
];

export function HelpPage() {
  const profile = useProfile();
  const { business } = useSettings();
  const [term, setTerm] = useState("");
  const role = profile.role as Role;
  const q = term.trim().toLowerCase();
  const sections = GUIDE.map((s) => ({
    ...s,
    topics: s.topics.filter(
      (t) =>
        (!t.module || canRead(role, t.module)) &&
        (!t.roles || t.roles.includes(role)) &&
        (!q || t.title.toLowerCase().includes(q) || t.steps.some((x) => x.toLowerCase().includes(q))),
    ),
  })).filter((s) => s.topics.length);
  const phoneDigits = business.supportPhone.replace(/\D/g, "");

  return (
    <div className="animate-fade-up">
      <PageHeader title="Help & support" description={`How to use the app as ${ROLE_LABELS[profile.role]}, and how to reach us when you're stuck.`} />

      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        {business.supportPhone && (
          <a href={`tel:${phoneDigits}`} className="group">
            <Card className="flex items-center gap-3 p-4 transition-colors group-hover:bg-tint">
              <Phone className="size-5 text-accent" />
              <div>
                <p className="text-xs text-muted">Helpline</p>
                <p className="font-medium text-foreground">{business.supportPhone}</p>
              </div>
            </Card>
          </a>
        )}
        {phoneDigits && (
          <a href={whatsAppHref(business.supportPhone, "Hi, I need help with Fyntric ERP: ")} target="_blank" rel="noreferrer" className="group">
            <Card className="flex items-center gap-3 p-4 transition-colors group-hover:bg-tint">
              <MessageCircle className="size-5 text-emerald-600" />
              <div>
                <p className="text-xs text-muted">WhatsApp</p>
                <p className="font-medium text-foreground">Chat with support</p>
              </div>
            </Card>
          </a>
        )}
        {business.supportEmail && (
          <a href={`mailto:${business.supportEmail}?subject=${encodeURIComponent("Help with Fyntric ERP")}`} className="group">
            <Card className="flex items-center gap-3 p-4 transition-colors group-hover:bg-tint">
              <Mail className="size-5 text-accent" />
              <div className="min-w-0">
                <p className="text-xs text-muted">Email</p>
                <p className="truncate font-medium text-foreground">{business.supportEmail}</p>
              </div>
            </Card>
          </a>
        )}
      </div>

      <div className="relative mb-4">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
        <input type="search" aria-label="Search the guide" placeholder="Search the guide, e.g. payslip, discount, leave" className={cn(inputClasses, "pl-9")} value={term} onChange={(e) => setTerm(e.target.value)} />
      </div>

      {sections.length === 0 ? (
        <Card className="p-6 text-center text-sm text-muted">Nothing in the guide matches “{term}”. Call or email us and we&apos;ll help.</Card>
      ) : (
        <div className="space-y-6">
          {sections.map((s) => (
            <section key={s.title}>
              <h2 className="mb-2 font-display text-base font-semibold text-foreground">{s.title}</h2>
              <Card className="divide-y divide-line overflow-hidden">
                {s.topics.map((t) => (
                  <details key={t.title} className="group" open={Boolean(q)}>
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-3.5 text-sm font-medium text-foreground hover:bg-tint [&::-webkit-details-marker]:hidden">
                      {t.title}
                      <ChevronDown className="size-4 shrink-0 text-subtle transition-transform group-open:rotate-180" />
                    </summary>
                    <div className="px-5 pb-4">
                      <ol className="list-decimal space-y-1.5 pl-5 text-sm text-body">
                        {t.steps.map((x, i) => (
                          <li key={i}>{x}</li>
                        ))}
                      </ol>
                      {t.href && (
                        <Link href={t.href} className="mt-3 inline-block text-sm font-medium text-accent hover:underline">
                          {t.linkLabel ?? "Go there"} →
                        </Link>
                      )}
                    </div>
                  </details>
                ))}
              </Card>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
