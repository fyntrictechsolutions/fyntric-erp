/**
 * Software products shown on the public website (fyntrictech.co.in/products/).
 *
 * Each product is one Firestore document at websiteProducts/{slug}. Anyone can read these
 * (the website is a static site and fetches them from the browser); only admins can change them.
 * When a product has no document yet, the website and this editor use the built-in content below.
 *
 * Keep the shape in step with src/content/products.ts in the website repo.
 */

export const WEBSITE_PRODUCTS_COLLECTION = "websiteProducts";

/** Public address of the website, for "View on website" links. */
export const WEBSITE_URL = "https://fyntrictech.co.in";

export interface ProductFeature {
  /** Icon name from PRODUCT_ICONS. */
  icon: string;
  title: string;
  text: string;
}

export interface SaasPlan {
  name: string;
  description: string;
  /** Price per month, or null to leave it out. */
  monthlyPrice: number | null;
  /** Price per year, or null to leave it out. */
  yearlyPrice: number | null;
  features: string[];
  /** Shown as "Most popular". */
  highlighted: boolean;
}

export interface WebsiteProduct {
  slug: string;
  name: string;
  /** Hidden from the website menu and pages when false. */
  enabled: boolean;
  /** Position in the menu and on the products page (lowest first). */
  order: number;
  /** Short label, e.g. "Field sales team app". */
  category: string;
  /** One line under the name in the header menu. */
  menuText: string;
  heroTitle: string;
  heroText: string;
  /** Product colour theme. `primary` for highlights, `deep` for buttons and text on light backgrounds. */
  colors: { primary: string; deep: string };
  /** Three or four short selling points shown as chips in the hero. */
  highlights: string[];
  /** Who the product is for. */
  audience: string[];
  features: ProductFeature[];
  /** Currency code for every price on the page. */
  currency: "INR" | "AED" | "USD";
  /** Shown under the prices, e.g. "Prices exclude GST". */
  priceNote: string;
  saas: {
    enabled: boolean;
    /** Free trial length in days (0 hides the trial). */
    trialDays: number;
    plans: SaasPlan[];
  };
  handover: {
    enabled: boolean;
    /** One-time price, or null for "Price on request". */
    price: number | null;
    /** e.g. "one-time, starting from". */
    priceLabel: string;
    includes: string[];
    /** Note about support after handover, e.g. yearly maintenance. */
    supportNote: string;
  };
  /** Optional link for "Start free trial" (sign-up page). Empty: the button opens WhatsApp. */
  trialUrl: string;
  /** Optional link to a live demo. */
  demoUrl: string;
  faqs: { question: string; answer: string }[];
  seo: { title: string; description: string };
}

/** Icons the editor offers for features (lucide-react names, same list on the website). */
export const PRODUCT_ICONS = [
  "MapPin",
  "Route",
  "ShoppingCart",
  "Wallet",
  "Undo2",
  "Target",
  "LayoutDashboard",
  "BarChart3",
  "WifiOff",
  "Sparkles",
  "Mic",
  "MessageCircle",
  "Users",
  "UserCheck",
  "QrCode",
  "ChefHat",
  "Receipt",
  "CreditCard",
  "Bell",
  "Languages",
  "Building2",
  "Megaphone",
  "Inbox",
  "ListChecks",
  "Mail",
  "Star",
  "CalendarClock",
  "Package",
  "ShieldCheck",
  "Smartphone",
  "Clock",
  "Zap",
] as const;

export const CURRENCIES: WebsiteProduct["currency"][] = ["INR", "AED", "USD"];

const SAAS_BASICS = ["Cloud hosting, backups and updates", "Secure sign-in for every user", "Email and WhatsApp support"];

const HANDOVER_INCLUDES = [
  "Full source code of the release",
  "Installed on your own server or cloud",
  "Your brand name and logo",
  "One year of free support and bug fixes",
  "Admin training and documentation",
];

const HANDOVER_SUPPORT = "After the first year, an optional yearly maintenance plan (AMC) covers updates and support.";

function plans(features: [string[], string[], string[]]): SaasPlan[] {
  return [
    { name: "Starter", description: "For small teams getting started.", monthlyPrice: null, yearlyPrice: null, features: [...features[0], ...SAAS_BASICS], highlighted: false },
    { name: "Business", description: "For growing teams that need every core feature.", monthlyPrice: null, yearlyPrice: null, features: features[1], highlighted: true },
    { name: "Enterprise", description: "For large teams, several branches and custom needs.", monthlyPrice: null, yearlyPrice: null, features: features[2], highlighted: false },
  ];
}

/** Built-in content, used until an admin saves a product in the ERP. Prices start empty ("Price on request"). */
export const DEFAULT_WEBSITE_PRODUCTS: WebsiteProduct[] = [
  {
    slug: "salesmate",
    name: "SalesMate",
    enabled: true,
    order: 1,
    category: "Field sales team app",
    menuText: "On-site sales team management",
    heroTitle: "Run your field sales team from one live dashboard",
    heroText:
      "SalesMate gives your sales people a mobile app to check in at shops, take orders, collect payments and log returns, while managers watch visits, orders and collections live on the web.",
    colors: { primary: "#14B8A6", deep: "#0F766E" },
    highlights: ["GPS visit tracking", "Works offline", "Live team map", "Android & iOS"],
    audience: ["Manufacturers and distributors", "FMCG, pharma and building materials", "Any business whose sales team visits shops and outlets"],
    features: [
      { icon: "MapPin", title: "GPS visit tracking", text: "Check in and out at every outlet with GPS, time and an optional photo, with a geofence check so visits are real." },
      { icon: "UserCheck", title: "Attendance with live location", text: "Punch in with a selfie and location. Managers see each person's position and route while they're on duty." },
      { icon: "ShoppingCart", title: "Order management", text: "Product catalogue with price lists and schemes. Take orders on the visit and follow them from placed to delivered." },
      { icon: "Wallet", title: "Payment collection", text: "Record cash, UPI, cheque or bank payments with a receipt, and see what each outlet still owes." },
      { icon: "Undo2", title: "Returns", text: "Log damaged, expired or unsold stock with a reason and photo, and approve credit against the outlet." },
      { icon: "Target", title: "Sales targets", text: "Monthly or quarterly targets by value, quantity, visits or collection, with achievement shown on the app." },
      { icon: "LayoutDashboard", title: "Live dashboard and reports", text: "Today's visits, orders, collections and outstanding at a glance, with Excel and PDF reports." },
      { icon: "WifiOff", title: "Offline with auto sync", text: "No signal at the shop? Visits, orders and payments save on the phone and sync once it's back online." },
      { icon: "Route", title: "Beat and journey plans", text: "Plan which outlets each person visits on which day and track missed visits against the plan." },
      { icon: "Sparkles", title: "AI sales suggestions", text: "Suggested products and order value per outlet from purchase history, plus outlets not visited lately." },
      { icon: "Mic", title: "Voice to order", text: "Speak an order in Malayalam or English and SalesMate fills the cart for review." },
      { icon: "MessageCircle", title: "WhatsApp updates", text: "Order confirmations, payment receipts and statements sent to the shop's WhatsApp automatically." },
    ],
    currency: "INR",
    priceNote: "Prices exclude GST.",
    saas: {
      enabled: true,
      trialDays: 14,
      plans: plans([
        ["Visits, attendance and orders", "Payment collection"],
        ["Everything in Starter", "Returns and targets", "Live team map", "Full reports with Excel and PDF export", ...SAAS_BASICS],
        ["Everything in Business", "AI suggestions and voice to order", "WhatsApp updates", "Priority support", ...SAAS_BASICS.slice(0, 2)],
      ]),
    },
    handover: { enabled: true, price: null, priceLabel: "one-time, starting from", includes: HANDOVER_INCLUDES, supportNote: HANDOVER_SUPPORT },
    trialUrl: "",
    demoUrl: "",
    faqs: [
      { question: "Is SalesMate a CRM?", answer: "No. SalesMate is built for sales people who visit shops: visits, orders, collections, returns and targets. For leads and follow-ups, see Connectrick." },
      { question: "Does it work without internet?", answer: "Yes. The mobile app saves visits, orders and payments on the phone and syncs them when the connection is back." },
      { question: "Can we host it on our own server?", answer: "Yes. Choose code handover and we install SalesMate on your server with your own database, and hand over the source code." },
    ],
    seo: {
      title: "SalesMate | Field Sales Team Management App | Fyntric Tech",
      description:
        "SalesMate is a field sales app for GPS visit tracking, orders, payment collection, returns, targets and a live dashboard. Available as SaaS with a 14-day free trial or with full code handover.",
    },
  },
  {
    slug: "fastaurant",
    name: "Fastaurant",
    enabled: true,
    order: 2,
    category: "Restaurant management",
    menuText: "QR table ordering straight to the kitchen",
    heroTitle: "Guests scan, order and pay. Your kitchen gets it instantly.",
    heroText:
      "Fastaurant puts a QR code on every table. Guests order from their phone with no app and no login, orders reach the waiter and kitchen in real time, and the bill comes out with the right tax.",
    colors: { primary: "#F97316", deep: "#C2410C" },
    highlights: ["QR table ordering", "Live kitchen display", "GST and VAT billing", "English, Arabic, Hindi"],
    audience: ["Restaurants, cafés and cloud kitchens", "Multi-branch restaurant groups", "Restaurants in India and the GCC"],
    features: [
      { icon: "QrCode", title: "QR code on every table", text: "Guests scan and order from their own phone. No app to install and no login." },
      { icon: "ChefHat", title: "Straight to the kitchen", text: "Orders appear on the kitchen display the moment they're placed, so nothing gets lost between table and kitchen." },
      { icon: "Smartphone", title: "Waiter app", text: "Waiters see new orders, take orders at the table and mark them served from an Android or iOS app." },
      { icon: "Receipt", title: "Billing with the right tax", text: "Bills follow your country's tax rules, GST in India and VAT in the GCC, with printable receipts." },
      { icon: "CreditCard", title: "Cash, UPI and card", text: "Guests pay by cash, UPI or card. Money goes straight to your own account." },
      { icon: "Languages", title: "English, Arabic and Hindi", text: "Menus, apps and receipts in your guests' language, with right-to-left layout for Arabic." },
      { icon: "LayoutDashboard", title: "Admin dashboard", text: "Manage menus, prices, tables and staff, and see sales by day, item and table." },
      { icon: "Building2", title: "Built for many branches", text: "Run several outlets from one account, each with its own menu, staff and reports." },
    ],
    currency: "INR",
    priceNote: "Prices exclude GST.",
    saas: {
      enabled: true,
      trialDays: 14,
      plans: plans([
        ["QR ordering for one outlet", "Kitchen display and waiter app"],
        ["Everything in Starter", "Billing with GST or VAT", "Sales reports", "Multiple languages", ...SAAS_BASICS],
        ["Everything in Business", "Several branches", "Priority support", ...SAAS_BASICS.slice(0, 2)],
      ]),
    },
    handover: { enabled: true, price: null, priceLabel: "one-time, starting from", includes: HANDOVER_INCLUDES, supportNote: HANDOVER_SUPPORT },
    trialUrl: "",
    demoUrl: "",
    faqs: [
      { question: "Do guests need to install an app?", answer: "No. Guests scan the table QR code and order in their phone's browser, with no login." },
      { question: "Does it work for restaurants in the GCC?", answer: "Yes. Fastaurant sets up tax and currency for India and the GCC countries, and supports Arabic." },
      { question: "Can we have it under our own brand?", answer: "Yes. With code handover you get the full source code and can run it under your own name." },
    ],
    seo: {
      title: "Fastaurant | QR Code Restaurant Ordering & Billing Software | Fyntric Tech",
      description:
        "Fastaurant is restaurant software with QR table ordering, a live kitchen display, waiter app and GST/VAT billing. SaaS with a 14-day free trial, or full code handover.",
    },
  },
  {
    slug: "connectrick",
    name: "Connectrick",
    enabled: true,
    order: 3,
    category: "CRM",
    menuText: "Multi-channel CRM for leads and sales",
    heroTitle: "Every lead from every channel, in one CRM",
    heroText:
      "Connectrick brings leads from Facebook, Instagram, WhatsApp and your website into one place, assigns them to your sales team and makes sure every lead gets a follow-up.",
    colors: { primary: "#636B2F", deep: "#3D4127" },
    highlights: ["Meta lead ads", "WhatsApp built in", "Auto lead assignment", "Follow-up reminders"],
    audience: ["Sales teams handling leads from ads", "Businesses selling on WhatsApp", "Teams with several sales people and managers"],
    features: [
      { icon: "Inbox", title: "Leads from every channel", text: "Facebook and Instagram lead ads, WhatsApp and website forms arrive in the CRM the moment they come in." },
      { icon: "MessageCircle", title: "WhatsApp built in", text: "Chat with leads from the CRM, send automatic first replies and follow-ups, and keep consent records." },
      { icon: "Users", title: "Automatic lead assignment", text: "New leads go to the right sales person automatically, so nobody waits for a reply." },
      { icon: "Bell", title: "Follow-up reminders", text: "Reminders and tasks for every lead, so no follow-up is missed." },
      { icon: "BarChart3", title: "Dashboards for every role", text: "Separate dashboards for admins, business managers and sales people, with company reports." },
      { icon: "Package", title: "Products, sales and payments", text: "Record what each customer bought and what they've paid, next to the lead history." },
      { icon: "Megaphone", title: "Social media posts", text: "Plan and publish posts for your business pages from the same place." },
      { icon: "Mail", title: "Email", text: "Send emails to leads and customers from the CRM." },
      { icon: "Star", title: "Reviews", text: "Collect customer reviews and keep an eye on what customers say." },
    ],
    currency: "INR",
    priceNote: "Prices exclude GST.",
    saas: {
      enabled: true,
      trialDays: 14,
      plans: plans([
        ["Leads, follow-ups and tasks", "Facebook and Instagram lead ads"],
        ["Everything in Starter", "WhatsApp inbox and auto replies", "Automatic lead assignment", "Products, sales and payments", ...SAAS_BASICS],
        ["Everything in Business", "Social media posts and email", "Company reports", "Priority support", ...SAAS_BASICS.slice(0, 2)],
      ]),
    },
    handover: { enabled: true, price: null, priceLabel: "one-time, starting from", includes: HANDOVER_INCLUDES, supportNote: HANDOVER_SUPPORT },
    trialUrl: "",
    demoUrl: "",
    faqs: [
      { question: "Which channels does Connectrick connect to?", answer: "Facebook and Instagram lead ads, WhatsApp Business and your website forms." },
      { question: "Do I need the official WhatsApp Business API?", answer: "Yes. Connectrick uses the official WhatsApp Cloud API, and we help you set it up." },
      { question: "Can we host the CRM ourselves?", answer: "Yes. Choose code handover and we install it on your server and hand over the source code." },
    ],
    seo: {
      title: "Connectrick | Multi-Channel CRM for Leads, WhatsApp & Sales | Fyntric Tech",
      description:
        "Connectrick is a multi-channel CRM that captures leads from Facebook, Instagram, WhatsApp and your website, assigns them to sales people and tracks every follow-up. 14-day free trial.",
    },
  },
];

/** The saved product, with any missing fields filled from the built-in content. */
export function withDefaults(saved: Partial<WebsiteProduct> | null | undefined, slug: string): WebsiteProduct {
  const base = DEFAULT_WEBSITE_PRODUCTS.find((p) => p.slug === slug) ?? DEFAULT_WEBSITE_PRODUCTS[0]!;
  if (!saved) return structuredClone(base);
  return {
    ...structuredClone(base),
    ...saved,
    slug,
    colors: { ...base.colors, ...saved.colors },
    saas: { ...base.saas, ...saved.saas },
    handover: { ...base.handover, ...saved.handover },
    seo: { ...base.seo, ...saved.seo },
  };
}

const HEX = /^#[0-9a-fA-F]{6}$/;

/** Problems that stop a save, in plain words. Empty when the product is fine to publish. */
export function validateProduct(p: WebsiteProduct): string[] {
  const errors: string[] = [];
  if (!p.name.trim()) errors.push("Give the product a name.");
  if (!p.heroTitle.trim()) errors.push("Add a page heading.");
  if (!HEX.test(p.colors.primary) || !HEX.test(p.colors.deep)) errors.push("Colours must be hex codes like #F97316.");
  if (!p.saas.enabled && !p.handover.enabled) errors.push("Turn on at least one way to buy (SaaS or code handover).");
  if (p.saas.enabled && p.saas.plans.length === 0) errors.push("Add at least one SaaS plan, or turn SaaS off.");
  if (p.saas.plans.some((pl) => !pl.name.trim())) errors.push("Every SaaS plan needs a name.");
  if (p.saas.trialDays < 0 || p.saas.trialDays > 90) errors.push("Trial days must be between 0 and 90.");
  for (const url of [p.trialUrl, p.demoUrl]) if (url && !/^https:\/\//.test(url)) errors.push("Links must start with https://");
  const prices = [p.handover.price, ...p.saas.plans.flatMap((pl) => [pl.monthlyPrice, pl.yearlyPrice])];
  if (prices.some((v) => v != null && (!Number.isFinite(v) || v < 0))) errors.push("Prices must be positive numbers.");
  return errors;
}

/** Strips empty list rows before saving. */
export function cleanProduct(p: WebsiteProduct): WebsiteProduct {
  const lines = (xs: string[]) => xs.map((x) => x.trim()).filter(Boolean);
  return {
    ...p,
    name: p.name.trim(),
    highlights: lines(p.highlights),
    audience: lines(p.audience),
    features: p.features.filter((f) => f.title.trim()),
    saas: { ...p.saas, plans: p.saas.plans.map((pl) => ({ ...pl, features: lines(pl.features) })) },
    handover: { ...p.handover, includes: lines(p.handover.includes) },
    faqs: p.faqs.filter((f) => f.question.trim() && f.answer.trim()),
  };
}
