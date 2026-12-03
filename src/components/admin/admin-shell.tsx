"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ComponentType, type ReactNode } from "react";
import { Building2, LayoutDashboard, LogOut, Menu, ScrollText, X } from "lucide-react";
import { ZeusLogo } from "@/components/brand/zeus-logo";
import { getAdminPageMeta } from "@/components/admin/page-meta";
import { signOutAction } from "@/modules/auth/actions";
import { cn, getInitials } from "@/lib/utils";

interface NavItem {
  label: string;
  href: string;
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
}

const navItems: NavItem[] = [
  { label: "Overview", href: "/admin", icon: LayoutDashboard },
  { label: "Organizations", href: "/admin/organizations", icon: Building2 },
  { label: "Audit Log", href: "/admin/audit", icon: ScrollText },
];

interface AdminShellProps {
  email: string | null;
  displayName: string | null;
  children: ReactNode;
}

function accountLabel(displayName: string | null, email: string | null): string {
  return displayName ?? email ?? "Platform administrator";
}

export function AdminShell({ email, displayName, children }: AdminShellProps) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const page = getAdminPageMeta(pathname);
  const label = accountLabel(displayName, email);

  return (
    <div className="flex min-h-[100dvh] bg-background">
      <aside className="hidden lg:flex w-[232px] flex-col fixed inset-y-0 left-0 bg-sidebar border-r border-sidebar-border">
        <SidebarContent label={label} pathname={pathname} />
      </aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 bg-zeus-black/70"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative flex h-full w-[232px] flex-col bg-sidebar border-r border-sidebar-border">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute top-3 right-3 text-sidebar-foreground/50 hover:text-zeus-blue"
              aria-label="Close menu"
            >
              <X className="h-5 w-5" />
            </button>
            <SidebarContent
              label={label}
              pathname={pathname}
              onNavigate={() => setMobileOpen(false)}
            />
          </aside>
        </div>
      ) : null}

      <div className="flex flex-1 flex-col lg:pl-[232px]">
        <header className="sticky top-0 z-40 flex h-14 items-center gap-4 border-b border-border bg-background px-4 lg:px-8">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="text-muted-foreground hover:text-zeus-blue lg:hidden"
            aria-label="Open menu"
          >
            <Menu className="h-5 w-5" />
          </button>

          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-semibold tracking-tight text-foreground">
              {page.title}
            </p>
            {page.description ? (
              <p className="hidden truncate text-xs text-muted-foreground sm:block">
                {page.description}
              </p>
            ) : null}
          </div>

          <span className="hidden rounded-md bg-zeus-blue/12 px-2 py-1 text-[10px] font-semibold tracking-[0.14em] text-zeus-black uppercase sm:inline">
            Platform
          </span>
        </header>

        <main className="flex-1 p-4 lg:p-8">{children}</main>
      </div>
    </div>
  );
}

function SidebarContent({
  label,
  pathname,
  onNavigate,
}: {
  label: string;
  pathname: string;
  onNavigate?: () => void;
}) {
  return (
    <>
      <div className="flex h-14 items-center border-b border-sidebar-border px-4">
        <div className="min-w-0">
          <ZeusLogo showDescriptor={false} />
          <p className="mt-1 text-[9px] font-semibold tracking-[0.18em] text-zeus-blue">
            PLATFORM ADMIN
          </p>
        </div>
      </div>

      <div className="px-3 pt-4 pb-1">
        <p className="rounded-md bg-zeus-blue/10 px-2 py-1.5 text-[10px] font-semibold tracking-[0.14em] text-zeus-black uppercase">
          Platform administration
        </p>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-3" aria-label="Platform">
        <p className="mb-1.5 px-2 text-[10px] font-semibold tracking-[0.14em] text-sidebar-foreground/35 uppercase">
          Platform
        </p>
        <div className="space-y-0.5">
          {navItems.map((item) => {
            const isActive =
              item.href === "/admin"
                ? pathname === "/admin"
                : pathname === item.href || pathname.startsWith(`${item.href}/`);

            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                onClick={onNavigate}
                className={cn(
                  "group flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] transition-colors",
                  isActive
                    ? "font-medium text-zeus-blue"
                    : "text-sidebar-foreground/60 hover:bg-zeus-blue/10 hover:text-zeus-blue"
                )}
              >
                <item.icon
                  className={cn(
                    "h-4 w-4 shrink-0",
                    isActive
                      ? "text-zeus-blue"
                      : "text-sidebar-foreground/45 group-hover:text-zeus-blue"
                  )}
                  strokeWidth={1.75}
                />
                <span className="flex-1">{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      <div className="border-t border-sidebar-border px-3 py-3">
        <div className="mb-2 flex items-center gap-3 px-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-sidebar-accent text-[11px] font-semibold text-sidebar-accent-foreground">
            {getInitials(label)}
          </div>
          <p className="min-w-0 flex-1 truncate text-xs font-medium text-sidebar-foreground">
            {label}
          </p>
        </div>
        <form action={signOutAction}>
          <button
            type="submit"
            className="flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-sm text-sidebar-foreground/55 transition-colors hover:bg-zeus-blue/10 hover:text-zeus-blue"
          >
            <LogOut className="h-4 w-4 shrink-0" />
            Sign out
          </button>
        </form>
        <p className="mt-3 px-2 text-[10px] tracking-wide text-sidebar-foreground/30">
          ZEUS by Virtual Gravity
        </p>
      </div>
    </>
  );
}
