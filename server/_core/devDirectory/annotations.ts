/**
 * Developer Directory — the only hand-written part: which module a route belongs to, and one line
 * about what it is.
 *
 * Nothing here says how a route is protected. Access is derived from the procedures the route's
 * screen calls (`./procedureAccess.ts`), because a hand-kept "auth" column drifts from the server the
 * first time someone changes a builder.
 *
 * A route App.tsx adds without an annotation is NOT a failure: it is listed under "Unannotated" with
 * a title saying where to add one, so a branch that adds a screen is not turned red by this file.
 * The reverse is a failure — `devDirectory.test.ts` refuses an annotation for a path App.tsx no
 * longer has, which only the change removing that route can cause.
 *
 * DEVELOPMENT ONLY — see `./routeTable.ts`.
 */
export const MODULES = [
  "Identity",
  "Portal",
  "External portals",
  "Operations",
  "Fleet",
  "Records & documents",
  "Communications",
  "Commercial & billing",
  "Training",
  "Showcase (demonstration data)",
  "Developer",
  "Redirects & fallback",
] as const;
export type Module = (typeof MODULES)[number];

export type Annotation = { module: Module; title: string; note?: string };

export const UNANNOTATED = "Unannotated" as const;

/** The annotation for a route key, or the honest fallback for a route nobody has described yet. */
export function annotationFor(key: string): { module: Module | typeof UNANNOTATED; title: string; note: string | null } {
  const a = ROUTE_ANNOTATIONS[key];
  if (a) return { module: a.module, title: a.title, note: a.note ?? null };
  return {
    module: UNANNOTATED,
    title: "(no annotation yet)",
    note: `Add one line to ROUTE_ANNOTATIONS in server/_core/devDirectory/annotations.ts: "${key}": { module: "…", title: "…" },`,
  };
}

/** Keyed by the `path` attribute exactly as App.tsx writes it; `*` is the catch-all with no path. */
export const ROUTE_ANNOTATIONS: Record<string, Annotation> = {
  "/login": { module: "Identity", title: "Sign in", note: "The one screen an anonymous caller is meant to reach." },
  "/workspaces": { module: "Identity", title: "Workspace chooser", note: "For a person who holds more than one workspace." },

  "/": { module: "Portal", title: "Portal shell (home)" },
  "/portal": { module: "Portal", title: "Portal shell" },
  "/portal/:portal/*?": { module: "Portal", title: "Portal shell for one portal", note: "Portal keys come from server/_core/portalComposition.ts, e.g. field_workforce, field_leadership, dispatch_operations." },
  "/widgets": { module: "Portal", title: "Widget board" },

  "/customer": { module: "External portals", title: "Customer portal", note: "External procedures with a portal token, not a staff session." },
  "/client": { module: "External portals", title: "Client services portal" },
  "/client/:section": { module: "External portals", title: "Client services portal section" },
  "/t/:token": { module: "External portals", title: "Tracking link", note: "The token in the path is the whole credential." },
  "/vendor": { module: "External portals", title: "Vendor / facility portal" },
  "/facility": { module: "External portals", title: "Vendor / facility portal" },

  "/map": { module: "Operations", title: "Map surface" },
  "/jobs": { module: "Operations", title: "Jobs surface" },
  "/safety": { module: "Operations", title: "Safety surface" },
  "/dispatch/:jobId": { module: "Operations", title: "Dispatch job detail (read-only)" },
  "/route/preview": { module: "Operations", title: "Route preview", note: "Computes with a query; saves no plan." },
  "/hos-verification": { module: "Operations", title: "Hours-of-service verification console" },
  "/analytics": { module: "Operations", title: "Analytics (read-only metrics)" },
  "/disposal-directory": { module: "Operations", title: "Disposal directory" },
  "/disposal-finder": { module: "Operations", title: "Disposal finder" },

  "/fleet": { module: "Fleet", title: "Fleet panel (portal)" },
  "/fleet/:unitId": { module: "Fleet", title: "Fleet unit detail" },
  "/portal/:portal/units/:unitId": { module: "Fleet", title: "Fleet unit detail (portal deep link)" },

  "/evidence": { module: "Records & documents", title: "Evidence surface" },
  "/records": { module: "Records & documents", title: "Records & file manager" },
  "/documents/ask": { module: "Records & documents", title: "Ask the documents assistant" },
  "/documents/calibration": { module: "Records & documents", title: "Assistant calibration" },
  "/source-profiles/:profileRef?": { module: "Records & documents", title: "Source profiles (client → site → tank)" },

  "/comms/package": { module: "Communications", title: "Communications package", note: "Reads sealed packages; never demonstration data." },
  "/comms/transmit": { module: "Communications", title: "Transmit check" },
  "/comms/status": { module: "Communications", title: "Communications package status" },

  "/commercial-office": { module: "Commercial & billing", title: "Commercial office" },
  "/customers": { module: "Commercial & billing", title: "Customers" },
  "/customers/:accountRef": { module: "Commercial & billing", title: "Customer account" },
  "/contracts/:contractRef": { module: "Commercial & billing", title: "Contract" },
  "/rate-sheets/:rateSheetRef": { module: "Commercial & billing", title: "Rate sheet" },
  "/marketplace": { module: "Commercial & billing", title: "Marketplace" },
  "/billing": { module: "Commercial & billing", title: "Billing dashboard" },
  "/billing/jobs/:jobId": { module: "Commercial & billing", title: "Billing for one job" },
  "/invoices/:invoiceNumber": { module: "Commercial & billing", title: "Invoice" },
  "/receivables": { module: "Commercial & billing", title: "Receivables" },

  "/training-academy": { module: "Training", title: "Training academy" },

  "/showcase": { module: "Showcase (demonstration data)", title: "Showcase home" },
  "/showcase/route-safety": { module: "Showcase (demonstration data)", title: "Route safety" },
  "/showcase/locations": { module: "Showcase (demonstration data)", title: "Locations" },
  "/showcase/trips": { module: "Showcase (demonstration data)", title: "Trip operations" },
  "/showcase/fleet": { module: "Showcase (demonstration data)", title: "Fleet" },
  "/showcase/billing-safety": { module: "Showcase (demonstration data)", title: "Billing and safety" },
  "/showcase/compliance-engine": { module: "Showcase (demonstration data)", title: "Compliance engine" },
  "/showcase/offline-vault": { module: "Showcase (demonstration data)", title: "Offline vault" },
  "/showcase/hos": { module: "Showcase (demonstration data)", title: "Hours of service and ELD logbook", note: "The real HOS engine over a demonstration ledger, in memory." },

  "/dev": { module: "Developer", title: "Developer Directory", note: "This page. Present only in development builds." },

  "/files": { module: "Redirects & fallback", title: "Redirect" },
  "/locations": { module: "Redirects & fallback", title: "Redirect" },
  "/compliance-engine": { module: "Redirects & fallback", title: "Redirect" },
  "/offline-vault": { module: "Redirects & fallback", title: "Redirect" },
  "/billing-safety": { module: "Redirects & fallback", title: "Redirect" },
  "/route-safety": { module: "Redirects & fallback", title: "Redirect" },
  "/trip-operations": { module: "Redirects & fallback", title: "Redirect" },
  "/404": { module: "Redirects & fallback", title: "Not found" },
  "*": { module: "Redirects & fallback", title: "Catch-all (not found)" },
};

/**
 * Names people use for parts of LeaseOS that have no interface by that name in this checkout.
 * Listed so the directory answers "where is it?" honestly instead of omitting the question. Each
 * says what exists instead; `devDirectory.test.ts` requires every path named here to be a real route.
 */
export const NOT_IMPLEMENTED: { name: string; status: string; nearest: string[] }[] = [
  {
    name: "Field Mobile",
    status: "No interface by this name. The field experience is the role-composed portal for the field_workforce and field_leadership portal keys.",
    nearest: ["/portal/:portal/*?", "/showcase/trips", "/showcase/offline-vault"],
  },
  {
    name: "Document Vault",
    status: "No interface by this name. Records, evidence and the offline vault demonstration are separate surfaces.",
    nearest: ["/records", "/evidence", "/showcase/offline-vault"],
  },
  {
    name: "FieldRoute",
    status: "No screen by this name. It is the package name, the DashboardLayout header text and the fieldRoute tRPC namespace. Map and routing live on the surfaces listed.",
    nearest: ["/map", "/route/preview", "/showcase/route-safety"],
  },
  {
    name: "LISO S audit",
    status: "No interface found. The only references are comments in server/integrationRouter.ts and server/integrationGateway.test.ts naming a planned LISO-01 rule.",
    nearest: [],
  },
];
