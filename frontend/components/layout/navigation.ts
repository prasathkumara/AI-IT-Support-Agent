// Sidebar navigation entries, one list per role.
import {
  BookOpen,
  Bot,
  LayoutDashboard,
  PlusCircle,
  Ticket,
  type LucideIcon,
} from "lucide-react";

import type { UserRole } from "@/types";

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  /** When true, only the exact path is "active" (not its sub-paths). */
  exact?: boolean;
}

const employeeNavItems: NavItem[] = [
  { label: "Home", href: "/dashboard", icon: LayoutDashboard },
  { label: "AI Support", href: "/ai-support", icon: Bot },
  { label: "Create Ticket", href: "/tickets/new", icon: PlusCircle },
  // exact: otherwise /tickets/new would also highlight "My Tickets".
  { label: "My Tickets", href: "/tickets", icon: Ticket, exact: true },
];

const adminNavItems: NavItem[] = [
  { label: "Overview", href: "/admin", icon: LayoutDashboard },
  { label: "All Tickets", href: "/admin/tickets", icon: Ticket },
  { label: "Knowledge Base", href: "/admin/knowledge", icon: BookOpen },
];

export function navItemsFor(role: UserRole): NavItem[] {
  return role === "admin" ? adminNavItems : employeeNavItems;
}

export function isActivePath(
  pathname: string,
  href: string,
  exact?: boolean,
): boolean {
  // "/admin" is the parent of every admin route, so it only matches exactly.
  if (exact || href === "/admin") return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}
