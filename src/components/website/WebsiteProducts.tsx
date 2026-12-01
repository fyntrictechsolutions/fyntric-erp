"use client";

import { collection, doc } from "firebase/firestore";
import { ArrowDown, ArrowLeft, ArrowUp, Check, ExternalLink, Globe, Loader2, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useProfile } from "@/components/auth/AuthProvider";
import { Loading, Tabs } from "@/components/common/DetailShell";
import { NoAccess } from "@/components/resource/ModulePage";
import { friendlyError } from "@/components/resource/RecordEditor";
import { Badge } from "@/components/ui/Badge";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { inputClasses, labelClasses } from "@/components/ui/fieldStyles";
import { PageHeader } from "@/components/ui/PageHeader";
import { canRead } from "@/config/roles";
import { useLiveQuery } from "@/hooks/useCollection";
import { loggedSet } from "@/lib/audit";
import { cn } from "@/lib/cn";
import { db } from "@/lib/firebase";
import {
  cleanProduct,
  CURRENCIES,
  DEFAULT_WEBSITE_PRODUCTS,
  PRODUCT_ICONS,
  validateProduct,
  WEBSITE_PRODUCTS_COLLECTION,
  WEBSITE_URL,
  withDefaults,
  type ProductFeature,
  type SaasPlan,
  type WebsiteProduct,
} from "@/lib/websiteProducts";
import type { BaseRecord } from "@/types";
import { ProductIcon } from "./productIcons";

type Saved = BaseRecord & Partial<WebsiteProduct>;
type Tab = "page" | "features" | "pricing" | "faq";

const productRef = (slug: string) => doc(db(), WEBSITE_PRODUCTS_COLLECTION, slug);

async function saveProduct(p: WebsiteProduct, note?: string) {
  await loggedSet(productRef(p.slug), { ...cleanProduct(p), updatedAt: Date.now() } as unknown as Record<string, unknown>, undefined, note);
}

/**
 * Admin page for the Products section of the public website: show or hide each product,
 * and edit its page content, features, prices and colours. Changes show on the website within a minute.
 */
export function WebsiteProducts() {
  const profile = useProfile();
  const allowed = canRead(profile.role, "websiteProducts");
  const saved = useLiveQuery<Saved>(() => (allowed ? collection(db(), WEBSITE_PRODUCTS_COLLECTION) : null), `websiteProducts:${allowed}`);
  const [editing, setEditing] = useState<string | null>(null);

  const bySlug = useMemo(() => new Map(saved.data.map((d) => [d.id, d])), [saved.data]);
  if (!allowed) return <NoAccess />;
  if (saved.loading) return <Loading />;

  const products = DEFAULT_WEBSITE_PRODUCTS.map((d) => ({ product: withDefaults(bySlug.get(d.slug), d.slug), published: bySlug.has(d.slug) })).sort(
    (a, b) => a.product.order - b.product.order,
  );

  if (editing) {
    const entry = products.find((p) => p.product.slug === editing);
    if (entry) return <ProductEditor key={editing} initial={entry.product} published={entry.published} onBack={() => setEditing(null)} />;
  }

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Website products"
        description="Software products in the Products menu of fyntrictech.co.in. Turn a product off to hide it from the website, or edit its page and prices."
        actions={
          <a href={`${WEBSITE_URL}/products/`} target="_blank" rel="noreferrer" className={buttonClasses("secondary")}>
            <Globe className="size-4" /> Open products page
          </a>
        }
      />
      {saved.error && <p className="mb-4 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-600">{saved.error}</p>}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {products.map(({ product, published }) => (
          <ProductCard key={product.slug} product={product} published={published} onEdit={() => setEditing(product.slug)} />
        ))}
      </div>
      <Card className="mt-6 p-4 text-sm text-muted sm:p-5">
        <p className="font-medium text-foreground">How this reaches the website</p>
        <p className="mt-1">
          The website reads these settings straight from the ERP each time someone opens a page, so a change shows within a minute, with no rebuild. Search engines see the
          version from the website&apos;s last daily rebuild. Empty prices show as &quot;Price on request&quot;.
        </p>
      </Card>
    </div>
  );
}

function ProductCard({ product, published, onEdit }: { product: WebsiteProduct; published: boolean; onEdit: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = async () => {
    setBusy(true);
    setError(null);
    try {
      await saveProduct({ ...product, enabled: !product.enabled }, product.enabled ? "Hidden from website" : "Shown on website");
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="overflow-hidden">
      <div className="h-2" style={{ background: `linear-gradient(90deg, ${product.colors.primary}, ${product.colors.deep})` }} />
      <div className="p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-display text-lg font-semibold text-foreground">{product.name}</p>
            <p className="text-sm text-muted">{product.menuText}</p>
          </div>
          <Switch checked={product.enabled} busy={busy} onChange={toggle} label={`Show ${product.name} on the website`} />
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {product.enabled ? <Badge tone="green">On the website</Badge> : <Badge>Hidden</Badge>}
          {product.saas.enabled && <Badge tone="blue">SaaS{product.saas.trialDays > 0 ? ` · ${product.saas.trialDays}-day trial` : ""}</Badge>}
          {product.handover.enabled && <Badge tone="violet">Code handover</Badge>}
          {!published && <Badge tone="amber">Built-in content</Badge>}
        </div>
        {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          <Button size="sm" onClick={onEdit}>
            Edit page and pricing
          </Button>
          <a href={`${WEBSITE_URL}/products/${product.slug}/`} target="_blank" rel="noreferrer" className={buttonClasses("ghost", "sm")}>
            View <ExternalLink className="size-3.5" />
          </a>
        </div>
      </div>
    </Card>
  );
}

function Switch({ checked, onChange, label, busy }: { checked: boolean; onChange: () => void; label: string; busy?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={busy}
      onClick={onChange}
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-60",
        checked ? "bg-emerald-500" : "bg-line-strong",
      )}
    >
      <span className={cn("inline-block size-5 rounded-full bg-white shadow transition-transform", checked ? "translate-x-5.5" : "translate-x-0.5")} />
    </button>
  );
}

// ---------- Editor ----------

function ProductEditor({ initial, published, onBack }: { initial: WebsiteProduct; published: boolean; onBack: () => void }) {
  const [p, setP] = useState<WebsiteProduct>(initial);
  const [tab, setTab] = useState<Tab>("page");
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [errors, setErrors] = useState<string[]>([]);
  const dirty = JSON.stringify(p) !== JSON.stringify(initial) || !published;

  const set = <K extends keyof WebsiteProduct>(key: K, value: WebsiteProduct[K]) => {
    setP((cur) => ({ ...cur, [key]: value }));
    setState("idle");
  };

  const save = async () => {
    const problems = validateProduct(p);
    setErrors(problems);
    if (problems.length) return;
    setState("saving");
    try {
      await saveProduct(p);
      setState("saved");
    } catch (e) {
      setErrors([friendlyError(e)]);
      setState("idle");
    }
  };

  const resetToBuiltIn = () => {
    if (!confirm(`Replace everything on this form with the built-in ${initial.name} content? Nothing is saved until you press Save.`)) return;
    setP({ ...withDefaults(null, initial.slug), enabled: p.enabled });
    setState("idle");
  };

  return (
    <div className="animate-fade-up pb-24">
      <button type="button" onClick={onBack} className="mb-3 inline-flex items-center gap-1.5 text-sm text-muted hover:text-foreground">
        <ArrowLeft className="size-4" /> Website products
      </button>
      <PageHeader
        title={p.name || "Product"}
        description={`fyntrictech.co.in/products/${p.slug}/`}
        actions={
          <>
            <Button variant="ghost" onClick={resetToBuiltIn}>
              <RotateCcw className="size-4" /> Built-in content
            </Button>
            <a href={`${WEBSITE_URL}/products/${p.slug}/`} target="_blank" rel="noreferrer" className={buttonClasses("secondary")}>
              View on website <ExternalLink className="size-4" />
            </a>
          </>
        }
      />

      <Tabs<Tab>
        tabs={[
          { value: "page", label: "Page and colours" },
          { value: "features", label: "Features" },
          { value: "pricing", label: "Pricing" },
          { value: "faq", label: "FAQ and SEO" },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === "page" && <PageTab p={p} set={set} />}
      {tab === "features" && <FeaturesTab features={p.features} onChange={(v) => set("features", v)} />}
      {tab === "pricing" && <PricingTab p={p} set={set} />}
      {tab === "faq" && <FaqTab p={p} set={set} />}

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 backdrop-blur lg:left-64">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="min-w-0 text-sm">
            {errors.length > 0 ? (
              <ul className="text-red-600">
                {errors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            ) : state === "saved" ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-600">
                <Check className="size-4" /> Saved. The website shows it within a minute.
              </span>
            ) : dirty ? (
              <span className="text-muted">{published ? "Unsaved changes" : "Not saved yet: the website is using the built-in content."}</span>
            ) : (
              <span className="text-muted">No changes</span>
            )}
          </div>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-sm text-foreground">
              <Switch checked={p.enabled} onChange={() => set("enabled", !p.enabled)} label="Show on website" />
              Show on website
            </label>
            <Button onClick={save} disabled={state === "saving" || (!dirty && state !== "idle")}>
              {state === "saving" && <Loader2 className="size-4 animate-spin" />} Save
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

type Setter = <K extends keyof WebsiteProduct>(key: K, value: WebsiteProduct[K]) => void;

function Field({ label, hint, children, className }: { label: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <label className={labelClasses}>{label}</label>
      {children}
      {hint && <p className="mt-1 text-xs text-subtle">{hint}</p>}
    </div>
  );
}

function Text({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return <input className={inputClasses} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />;
}

function Area({ value, onChange, rows = 3 }: { value: string; onChange: (v: string) => void; rows?: number }) {
  return <textarea className={inputClasses} rows={rows} value={value} onChange={(e) => onChange(e.target.value)} />;
}

/** A list of short lines edited as one line per row in a textarea. */
function Lines({ value, onChange, rows = 4 }: { value: string[]; onChange: (v: string[]) => void; rows?: number }) {
  return <textarea className={inputClasses} rows={rows} value={value.join("\n")} onChange={(e) => onChange(e.target.value.split("\n"))} />;
}

function Price({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  return (
    <input
      className={inputClasses}
      inputMode="decimal"
      placeholder="On request"
      value={value ?? ""}
      onChange={(e) => {
        const raw = e.target.value.replace(/[^0-9.]/g, "");
        onChange(raw === "" ? null : Number(raw));
      }}
    />
  );
}

function ColorField({ label, value, onChange, hint }: { label: string; value: string; onChange: (v: string) => void; hint: string }) {
  return (
    <Field label={label} hint={hint}>
      <div className="flex gap-2">
        <input type="color" aria-label={label} className="h-10 w-12 cursor-pointer rounded-lg border border-line-strong bg-surface p-1" value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#000000"} onChange={(e) => onChange(e.target.value.toUpperCase())} />
        <input className={inputClasses} value={value} onChange={(e) => onChange(e.target.value)} />
      </div>
    </Field>
  );
}

function PageTab({ p, set }: { p: WebsiteProduct; set: Setter }) {
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      <Card className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
        <Field label="Product name">
          <Text value={p.name} onChange={(v) => set("name", v)} />
        </Field>
        <Field label="Category" hint="Short label, e.g. Restaurant management.">
          <Text value={p.category} onChange={(v) => set("category", v)} />
        </Field>
        <Field label="Menu line" hint="Shown under the name in the website's Products menu." className="sm:col-span-2">
          <Text value={p.menuText} onChange={(v) => set("menuText", v)} />
        </Field>
        <Field label="Page heading" className="sm:col-span-2">
          <Text value={p.heroTitle} onChange={(v) => set("heroTitle", v)} />
        </Field>
        <Field label="Intro text" className="sm:col-span-2">
          <Area value={p.heroText} onChange={(v) => set("heroText", v)} rows={4} />
        </Field>
        <Field label="Highlights" hint="One per line. Three or four short points shown under the heading.">
          <Lines value={p.highlights} onChange={(v) => set("highlights", v)} />
        </Field>
        <Field label="Who it's for" hint="One per line.">
          <Lines value={p.audience} onChange={(v) => set("audience", v)} />
        </Field>
        <Field label="Free trial link" hint="Optional sign-up page. Empty: the trial button opens WhatsApp.">
          <Text value={p.trialUrl} onChange={(v) => set("trialUrl", v.trim())} placeholder="https://" />
        </Field>
        <Field label="Live demo link" hint="Optional.">
          <Text value={p.demoUrl} onChange={(v) => set("demoUrl", v.trim())} placeholder="https://" />
        </Field>
        <Field label="Position in menu" hint="Lowest shows first.">
          <input type="number" className={inputClasses} value={p.order} onChange={(e) => set("order", Number(e.target.value) || 0)} />
        </Field>
      </Card>
      <Card className="h-fit space-y-4 p-4 sm:p-5">
        <p className="font-medium text-foreground">Colour theme</p>
        <ColorField label="Main colour" value={p.colors.primary} onChange={(v) => set("colors", { ...p.colors, primary: v })} hint="Highlights, icons and glows." />
        <ColorField label="Deep colour" value={p.colors.deep} onChange={(v) => set("colors", { ...p.colors, deep: v })} hint="Buttons. Dark enough for white text." />
        <div className="overflow-hidden rounded-xl border border-line">
          <div className="p-4 text-white" style={{ background: `linear-gradient(135deg, ${p.colors.deep}, ${p.colors.primary})` }}>
            <p className="text-xs opacity-80">{p.category}</p>
            <p className="font-display text-lg font-semibold">{p.name}</p>
          </div>
          <div className="flex items-center gap-2 p-3">
            <span className="rounded-lg px-3 py-1.5 text-xs font-medium text-white" style={{ background: p.colors.deep }}>
              Start free trial
            </span>
            <span className="text-xs font-medium" style={{ color: p.colors.deep }}>
              See pricing
            </span>
          </div>
        </div>
      </Card>
    </div>
  );
}

function move<T>(list: T[], i: number, by: number): T[] {
  const j = i + by;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}

function RowTools({ onUp, onDown, onRemove }: { onUp: () => void; onDown: () => void; onRemove: () => void }) {
  return (
    <div className="flex gap-1">
      <Button variant="ghost" size="sm" onClick={onUp} aria-label="Move up">
        <ArrowUp className="size-3.5" />
      </Button>
      <Button variant="ghost" size="sm" onClick={onDown} aria-label="Move down">
        <ArrowDown className="size-3.5" />
      </Button>
      <Button variant="ghost" size="sm" onClick={onRemove} aria-label="Remove">
        <Trash2 className="size-3.5" />
      </Button>
    </div>
  );
}

function FeaturesTab({ features, onChange }: { features: ProductFeature[]; onChange: (v: ProductFeature[]) => void }) {
  const update = (i: number, patch: Partial<ProductFeature>) => onChange(features.map((f, k) => (k === i ? { ...f, ...patch } : f)));
  return (
    <div className="space-y-3">
      {features.map((f, i) => {
        return (
          <Card key={i} className="grid gap-3 p-4 sm:grid-cols-[180px_1fr_auto] sm:items-start">
            <Field label="Icon">
              <div className="flex items-center gap-2">
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-tint-strong text-foreground">
                  <ProductIcon name={f.icon} className="size-5" />
                </span>
                <select className={inputClasses} value={f.icon} onChange={(e) => update(i, { icon: e.target.value })}>
                  {PRODUCT_ICONS.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
            </Field>
            <div className="grid gap-2">
              <Field label="Feature">
                <Text value={f.title} onChange={(v) => update(i, { title: v })} />
              </Field>
              <Area value={f.text} onChange={(v) => update(i, { text: v })} rows={2} />
            </div>
            <RowTools onUp={() => onChange(move(features, i, -1))} onDown={() => onChange(move(features, i, 1))} onRemove={() => onChange(features.filter((_, k) => k !== i))} />
          </Card>
        );
      })}
      <Button variant="secondary" onClick={() => onChange([...features, { icon: "Zap", title: "", text: "" }])}>
        <Plus className="size-4" /> Add feature
      </Button>
    </div>
  );
}

function PricingTab({ p, set }: { p: WebsiteProduct; set: Setter }) {
  const plans = p.saas.plans;
  const setPlans = (next: SaasPlan[]) => set("saas", { ...p.saas, plans: next });
  const updatePlan = (i: number, patch: Partial<SaasPlan>) => setPlans(plans.map((pl, k) => (k === i ? { ...pl, ...patch } : pl)));

  return (
    <div className="space-y-5">
      <Card className="grid gap-4 p-4 sm:grid-cols-3 sm:p-5">
        <Field label="Currency">
          <select className={inputClasses} value={p.currency} onChange={(e) => set("currency", e.target.value as WebsiteProduct["currency"])}>
            {CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Price note" hint="Shown under the prices." className="sm:col-span-2">
          <Text value={p.priceNote} onChange={(v) => set("priceNote", v)} />
        </Field>
      </Card>

      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-foreground">SaaS subscription</h2>
            <p className="text-sm text-muted">We host it; the customer pays monthly or yearly. Leave a price empty to show &quot;Price on request&quot;.</p>
          </div>
          <div className="flex items-center gap-4">
            <label className="flex items-center gap-2 text-sm whitespace-nowrap">
              Free trial days
              <input
                type="number"
                min={0}
                max={90}
                className={cn(inputClasses, "w-20")}
                value={p.saas.trialDays}
                onChange={(e) => set("saas", { ...p.saas, trialDays: Math.max(0, Number(e.target.value) || 0) })}
              />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={p.saas.enabled} onChange={() => set("saas", { ...p.saas, enabled: !p.saas.enabled })} label="Sell as SaaS" /> Offer SaaS
            </label>
          </div>
        </div>
        <div className={cn("grid gap-4 lg:grid-cols-3", !p.saas.enabled && "opacity-50")}>
          {plans.map((pl, i) => (
            <Card key={i} className={cn("space-y-3 p-4", pl.highlighted && "ring-2 ring-brand-500")}>
              <div className="flex items-start justify-between gap-2">
                <Field label="Plan name" className="flex-1">
                  <Text value={pl.name} onChange={(v) => updatePlan(i, { name: v })} />
                </Field>
                <RowTools onUp={() => setPlans(move(plans, i, -1))} onDown={() => setPlans(move(plans, i, 1))} onRemove={() => setPlans(plans.filter((_, k) => k !== i))} />
              </div>
              <Field label="Short description">
                <Text value={pl.description} onChange={(v) => updatePlan(i, { description: v })} />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Per month">
                  <Price value={pl.monthlyPrice} onChange={(v) => updatePlan(i, { monthlyPrice: v })} />
                </Field>
                <Field label="Per year">
                  <Price value={pl.yearlyPrice} onChange={(v) => updatePlan(i, { yearlyPrice: v })} />
                </Field>
              </div>
              <Field label="What's included" hint="One per line.">
                <Lines value={pl.features} onChange={(v) => updatePlan(i, { features: v })} rows={6} />
              </Field>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 accent-brand-600" checked={pl.highlighted} onChange={(e) => setPlans(plans.map((x, k) => ({ ...x, highlighted: k === i ? e.target.checked : false })))} />
                Mark as most popular
              </label>
            </Card>
          ))}
          <button
            type="button"
            onClick={() => setPlans([...plans, { name: "", description: "", monthlyPrice: null, yearlyPrice: null, features: [], highlighted: false }])}
            className="grid min-h-40 place-items-center rounded-2xl border-2 border-dashed border-line-strong text-sm font-medium text-muted hover:text-foreground"
          >
            <span className="inline-flex items-center gap-2">
              <Plus className="size-4" /> Add plan
            </span>
          </button>
        </div>
      </section>

      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-foreground">Code handover</h2>
            <p className="text-sm text-muted">The customer pays once and gets the source code, installed on their own server.</p>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={p.handover.enabled} onChange={() => set("handover", { ...p.handover, enabled: !p.handover.enabled })} label="Sell with code handover" /> Offer code handover
          </label>
        </div>
        <Card className={cn("grid gap-4 p-4 sm:grid-cols-2 sm:p-5", !p.handover.enabled && "opacity-50")}>
          <Field label="Price">
            <Price value={p.handover.price} onChange={(v) => set("handover", { ...p.handover, price: v })} />
          </Field>
          <Field label="Price label" hint='e.g. "one-time, starting from".'>
            <Text value={p.handover.priceLabel} onChange={(v) => set("handover", { ...p.handover, priceLabel: v })} />
          </Field>
          <Field label="What's included" hint="One per line.">
            <Lines value={p.handover.includes} onChange={(v) => set("handover", { ...p.handover, includes: v })} rows={6} />
          </Field>
          <Field label="Support note">
            <Area value={p.handover.supportNote} onChange={(v) => set("handover", { ...p.handover, supportNote: v })} rows={6} />
          </Field>
        </Card>
      </section>
    </div>
  );
}

function FaqTab({ p, set }: { p: WebsiteProduct; set: Setter }) {
  const faqs = p.faqs;
  const update = (i: number, patch: Partial<(typeof faqs)[number]>) => set("faqs", faqs.map((f, k) => (k === i ? { ...f, ...patch } : f)));
  return (
    <div className="space-y-5">
      <section className="space-y-3">
        <h2 className="font-display text-lg font-semibold text-foreground">Questions and answers</h2>
        {faqs.map((f, i) => (
          <Card key={i} className="grid gap-2 p-4 sm:grid-cols-[1fr_auto]">
            <div className="grid gap-2">
              <Text value={f.question} onChange={(v) => update(i, { question: v })} placeholder="Question" />
              <Area value={f.answer} onChange={(v) => update(i, { answer: v })} rows={2} />
            </div>
            <RowTools onUp={() => set("faqs", move(faqs, i, -1))} onDown={() => set("faqs", move(faqs, i, 1))} onRemove={() => set("faqs", faqs.filter((_, k) => k !== i))} />
          </Card>
        ))}
        <Button variant="secondary" onClick={() => set("faqs", [...faqs, { question: "", answer: "" }])}>
          <Plus className="size-4" /> Add question
        </Button>
      </section>
      <Card className="grid gap-4 p-4 sm:p-5">
        <h2 className="font-display text-lg font-semibold text-foreground">Search engines</h2>
        <Field label="Page title" hint={`${p.seo.title.length} characters. Around 60 works best.`}>
          <Text value={p.seo.title} onChange={(v) => set("seo", { ...p.seo, title: v })} />
        </Field>
        <Field label="Description" hint={`${p.seo.description.length} characters. Around 155 works best.`}>
          <Area value={p.seo.description} onChange={(v) => set("seo", { ...p.seo, description: v })} />
        </Field>
      </Card>
    </div>
  );
}
