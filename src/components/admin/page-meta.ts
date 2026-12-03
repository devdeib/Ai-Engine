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
  if (pathname === "/admin/organizations") {
    return {
      title: "Organizations",
      description: "Companies using ZEUS",
    };
  }
  if (pathname.startsWith("/admin/organizations/")) {
    return {
      title: "Organization",
      description: "Company record",
    };
  }
  if (pathname === "/admin/audit" || pathname.startsWith("/admin/audit/")) {
    return {
      title: "Audit Log",
      description: "Platform administration and company access changes",
    };
  }
  return {
    title: "Platform administration",
    description: "Central administration for the ZEUS platform",
  };
}
