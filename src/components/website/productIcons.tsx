import {
  MapPin,
  Route,
  ShoppingCart,
  Wallet,
  Undo2,
  Target,
  LayoutDashboard,
  BarChart3,
  WifiOff,
  Sparkles,
  Mic,
  MessageCircle,
  Users,
  UserCheck,
  QrCode,
  ChefHat,
  Receipt,
  CreditCard,
  Bell,
  Languages,
  Building2,
  Megaphone,
  Inbox,
  ListChecks,
  Mail,
  Star,
  CalendarClock,
  Package,
  ShieldCheck,
  Smartphone,
  Clock,
  Zap,
  type LucideIcon,
  type LucideProps,
} from "lucide-react";
import { createElement } from "react";

/** Feature icons by name. Keep in step with PRODUCT_ICONS in the products list. */
const PRODUCT_ICON_MAP: Record<string, LucideIcon> = { MapPin, Route, ShoppingCart, Wallet, Undo2, Target, LayoutDashboard, BarChart3, WifiOff, Sparkles, Mic, MessageCircle, Users, UserCheck, QrCode, ChefHat, Receipt, CreditCard, Bell, Languages, Building2, Megaphone, Inbox, ListChecks, Mail, Star, CalendarClock, Package, ShieldCheck, Smartphone, Clock, Zap };

/** A feature icon by its name, e.g. <ProductIcon name="MapPin" className="size-5" />. */
export function ProductIcon({ name, ...props }: { name: string } & LucideProps) {
  return createElement(PRODUCT_ICON_MAP[name] ?? Zap, props);
}
