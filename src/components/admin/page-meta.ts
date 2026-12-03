export interface AdminPageMeta {
  title: string;
  description?: string;
}

export function getAdminPageMeta(pathname: string): AdminPageMeta {
  if (pathname === "/admin") {
    return {
      title: "Platform Overview",
      description: "Central administration for the ZEUS platform",
    };
  }
  if (pathname === "/admin/organizations" || pathname.startsWith("/admin/organizations/")) {
    return {
      title: "Organizations",
      description: "Coming in a later phase",
    };
  }
  if (pathname === "/admin/audit" || pathname.startsWith("/admin/audit/")) {
    return {
      title: "Audit Log",
      description: "Coming in a later phase",
    };
  }
  return {
    title: "Platform administration",
    description: "Central administration for the ZEUS platform",
  };
}
