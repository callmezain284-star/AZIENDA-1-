export const NEXUS_BUSINESS_SECTIONS = {
  stock: "stock",
  production: "production",
  grvs: "grv",
};

export function isNexusGlobalOwner(user) {
  return Boolean(
    user?.is_primary_owner
    && user?.is_owner
    && !user?.is_worker
    && user?.company_ids?.includes("superiqfoam"),
  );
}

export function nexusBusinessAccess(user) {
  const allowedSections = user?.allowed_sections || [];
  const hasSection = (section) => !user?.is_worker || allowedSections.includes(section);
  return {
    owner: Boolean(user?.is_owner || user?.role === "owner" || user?._active_role === "owner"),
    stock: hasSection(NEXUS_BUSINESS_SECTIONS.stock),
    production: hasSection(NEXUS_BUSINESS_SECTIONS.production),
    grvs: hasSection(NEXUS_BUSINESS_SECTIONS.grvs),
  };
}
