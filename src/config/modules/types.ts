import type { LucideIcon } from "lucide-react";
import type { Settings } from "@/components/settings/SettingsProvider";
import type { Tone } from "@/components/ui/Badge";
import type { ModuleKey, Role } from "@/config/roles";
import type { ListKey } from "@/config/settingsDefaults";
import type { BaseRecord, UserProfile } from "@/types";

export interface SelectOption {
  value: string;
  label: string;
  /** Badge colour when shown in a table. */
  tone?: Tone;
}

export type FieldType =
  | "text"
  | "email"
  | "tel"
  | "number"
  | "currency"
  | "percent"
  | "date"
  | "time"
  | "textarea"
  | "select"
  | "multiselect"
  | "checkbox"
  | "reference"
  | "references"
  | "items";

export interface FieldDefinition {
  name: string;
  label: string;
  type: FieldType;
  required?: boolean;
  placeholder?: string;
  help?: string;
  /** Fixed options for "select" fields (statuses and other workflow values). */
  options?: SelectOption[];
  /** Options come from an admin-editable list in Settings > Lists instead. */
  list?: ListKey;
  /**
   * For "reference" fields: which module to pick from and which field to show. The label is saved as `<name>Label`.
   * `module: "team"` picks a registered team member (an active user with a staff role); admins see everyone,
   * others can only pick themselves, since only admins may list user accounts.
   * `module: "managers"` picks a user whose role is Admin or Project Manager (admins and project managers can list them).
   * "references" fields pick several records: ids in `<name>`, their labels in `<name>Label`.
   */
  reference?: {
    module: ModuleKey | "team" | "managers";
    labelField: string;
    format?: (record: BaseRecord) => string;
    /** Only records this returns true for can be picked (saved choices still show). */
    filter?: (record: BaseRecord) => boolean;
  };
  /**
   * "reference" fields: picking a record fills other fields of the form from it (e.g. an invoice from an estimate).
   * Returns the values to set, and a short note shown under the field. Everything stays editable afterwards.
   */
  fill?: (picked: BaseRecord, current: Record<string, unknown>) => Promise<{ values: Record<string, unknown>; note?: string }>;
  /** "team" references: new records start with the person filling in the form. */
  defaultToMe?: boolean;
  /** Value for new records. Functions run when the form opens. */
  defaultValue?: string | number | boolean | ((ctx: FormContext) => string | number | boolean);
  /** Only people who manage every record (e.g. HR for leave) can set this, like an approval status. */
  managerOnly?: boolean;
  /** People who only manage their own records can set this when creating, but not change it afterwards. */
  lockedAfterCreate?: boolean;
  /** Worked out in `beforeSave`, so not shown in the form. */
  computed?: boolean;
  /** Set by the page that opens the form (e.g. the lead a follow-up belongs to), so not shown. */
  hidden?: boolean;
  /** Shown in the form only when this returns true for the values being edited. */
  showWhen?: (values: Record<string, unknown>) => boolean;
  /** Hidden from these roles in tables and forms. */
  hiddenFor?: Role[];
  /** How a number is shown in tables. */
  display?: "progress" | "billingGroups";
  /** Select fields: only these values can be picked in the form (others still show as badges, e.g. statuses set automatically). */
  formValues?: string[];
  /** In tables, long values keep their start and end with "…" in the middle (full value on hover). */
  shortenMiddle?: boolean;
  min?: number;
  max?: number;
  /** Takes the full row in the two-column form. */
  wide?: boolean;
  /**
   * Asked only when adding a record, and not saved on it: the value goes to the module's `afterCreate`
   * (e.g. the first call's summary typed into the new-lead form).
   */
  createOnly?: boolean;
  /** Select fields: people who can edit the record change it straight from the list and detail page, without opening the form. */
  quickEdit?: boolean;
}

/** One row of an "items" field (estimate lines). */
export interface LineItem {
  productId?: string;
  name: string;
  description?: string;
  qty: number;
  unit?: string;
  rate: number;
  taxRate: number;
  /** Before tax. */
  amount: number;
  /** One-time charge, or billed every month or year. Missing on older lines: see billingOf(). */
  billing?: Billing;
}

export type Billing = "once" | "annually" | "monthly";

export interface FormContext {
  settings: Settings;
  /** The person filling in the form. */
  profile?: UserProfile;
}

export interface ActionContext {
  profile: UserProfile;
  settings: Settings;
}

export interface RecordAction {
  label: string;
  icon?: LucideIcon;
  variant?: "primary" | "secondary" | "danger";
  /** Shown only when this returns true for the record. */
  when: (record: BaseRecord) => boolean;
  /** Who may use it: people who can edit every record ("manager") or anyone who can edit it ("editor"). */
  requires?: "manager" | "editor";
  /** Simple field changes to save. */
  patch?: (record: BaseRecord, ctx: ActionContext) => Record<string, unknown>;
  /** Or a custom handler for anything more involved. */
  run?: (record: BaseRecord, ctx: ActionContext) => Promise<void>;
  /** Or open this page (e.g. a new invoice filled in from the record). */
  href?: (record: BaseRecord) => string;
  confirm?: string;
}

/** Several fields stacked in one table column: the first on top, the rest smaller underneath. */
export interface ColumnGroup {
  label: string;
  fields: string[];
  /** Text shown before a field's value on its line, e.g. { taxRate: "+ GST " }. */
  prefixes?: Record<string, string>;
}

export interface ModuleDefinition {
  key: ModuleKey;
  /** Plural name, used for the page title and menu. */
  title: string;
  /** Name of one record, e.g. "Lead". */
  singular: string;
  description: string;
  icon: LucideIcon;
  href: string;
  fields: FieldDefinition[];
  /** Field names shown as table columns, in order. */
  columns: (string | ColumnGroup)[];
  /** Fields matched by the search box. */
  searchFields: string[];
  /** Select field used for the status filter chips. */
  statusField?: string;
  /** A second row of filter chips on the list page (a select field), e.g. employment type. */
  secondFilterField?: string;
  /** Column heading for the record owner, shown to people who see everyone's records (e.g. "Employee"). */
  ownerLabel?: string;
  actions?: RecordAction[];
  /** People who manage only their own records can edit or delete one only while this is true (e.g. leave still pending). */
  ownerEditableWhen?: (record: BaseRecord) => boolean;
  /** Records are created elsewhere (e.g. employees on approval), so the page has no "New" button. */
  noManualCreate?: boolean;
  /** The list page always shows the signed-in user's own records, whatever their role (e.g. My Attendance). */
  ownRecordsOnly?: boolean;
  /** Only people who can edit every record get Edit / Delete buttons (owners can't edit their own). */
  managersEditOnly?: boolean;
  /** Clicking a row opens this page. */
  detailHref?: (id: string) => string;
  /** The list shows the records the signed-in person opened most recently on top (each person has their own order). */
  sortByLastOpened?: boolean;
  /** Extra orders in the list's Sort menu, highest first: a select field ranks by its options (last option highest), a number by value. */
  sorts?: { label: string; field: string }[];
  /** Checks the form before saving; return a message to stop the save. `record` is the saved version when editing. */
  validate?: (values: Record<string, unknown>, record?: BaseRecord) => string | null | Promise<string | null>;
  /** Adjusts a saved record before it goes into the edit form (e.g. older data moved into newer fields). */
  toForm?: (record: BaseRecord) => Record<string, unknown>;
  /** Fill in computed fields before saving. */
  beforeSave?: (data: Record<string, unknown>, ctx: FormContext) => Record<string, unknown>;
  /** Runs after a new record is saved (e.g. schedule a lead's first call). */
  afterCreate?: (id: string, data: Record<string, unknown>, ctx: ActionContext) => Promise<void>;
  /** Runs after a record is created, edited or deleted (e.g. update an invoice's paid amount). */
  afterChange?: (data: Record<string, unknown>, ctx: ActionContext) => Promise<void>;
  /** Runs after a record is deleted (e.g. remove a lead's follow-ups). */
  afterDelete?: (record: BaseRecord, ctx: ActionContext) => Promise<void>;
}
