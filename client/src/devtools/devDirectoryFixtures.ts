/**
 * Developer Directory fixtures: a small report in the shape `/__dev/api/routes` returns, covering
 * each preview label and each access outcome (gated, ungated, wrapped, unknown, not in router).
 * Shared by DevDirectoryView.dom.test.tsx and the accessibility suite.
 */
import type { DirectoryReport, DirectoryRoute } from "../../../server/_core/devDirectory";
import type { DevDirectoryViewProps, EnvReport } from "./DevDirectoryView";
import type { CoverageReport } from "../../../server/_core/devDirectory/coverage";

const base = (o: Partial<DirectoryRoute> & Pick<DirectoryRoute, "key" | "title" | "module">): DirectoryRoute => ({
  path: o.key === "*" ? null : o.key, line: 1, kind: "page", redirectTo: null, components: [], devOnly: false, note: null, calls: [],
  summary: { total: 0, gated: 0, ungated: 0, unknown: 0, notInRouter: 0, ungatedKinds: [] },
  filesScanned: 1, preview: { label: "no calls found", reason: "No tRPC call was found." }, shipsInProduction: !o.devOnly, relatedTests: [], ...o,
});

export const fixtureRoutes: DirectoryRoute[] = [
  base({
    key: "/billing", title: "Billing dashboard", module: "Commercial & billing", line: 147,
    components: [{ name: "DashboardRoute", file: null }, { name: "BillingDashboard", file: "client/src/pages/BillingDashboard.tsx" }],
    calls: [
      { path: "billing.dashboard", via: "react", op: "query", file: "client/src/pages/BillingDashboard.tsx", access: { status: "resolved", kind: "roleProcedure", class: "gated", site: { file: "server/billingRouter.ts", line: 40 }, wrappedBy: ["moneyScoped"] } },
      { path: "auth.me", via: "react", op: "query", file: "client/src/components/DashboardLayout.tsx", access: { status: "resolved", kind: "publicProcedure", class: "ungated", site: { file: "server/routers.ts", line: 474 }, wrappedBy: [] } },
      { path: "billing.gone", via: "react", op: "query", file: "client/src/pages/BillingDashboard.tsx", access: { status: "not_in_router", reason: "the app router has no procedure at billing.gone" } },
      { path: "billing.nested.thing", via: "react", op: "mutation", file: "client/src/pages/BillingDashboard.tsx", access: { status: "unknown", reason: "the static walk from appRouter did not reach this path" } },
    ],
    summary: { total: 4, gated: 1, ungated: 1, unknown: 1, notInRouter: 1, ungatedKinds: ["publicProcedure"] },
    preview: { label: "needs sign-in", reason: "The shell renders; its data comes from procedures the server authorizes per request." },
    relatedTests: ["client/src/a11y/a11y.dom.test.tsx", "server/billingBoundary.test.ts"],
  }),
  base({
    key: "/billing/jobs/:jobId", title: "Billing for one job", module: "Commercial & billing",
    components: [{ name: "BillingJob", file: "client/src/pages/BillingJob.tsx" }],
    preview: { label: "needs sign-in", reason: "Procedures authorized per request." },
  }),
  base({
    key: "/showcase/fleet", title: "Fleet", module: "Showcase (demonstration data)",
    components: [{ name: "ShowcaseFrame", file: "client/src/showcase/ShowcaseFrame.tsx" }, { name: "FleetWorkspace", file: "client/src/showcase/FleetWorkspace.tsx" }],
    preview: { label: "showcase", reason: "Demonstration data; every mutation is refused in the browser." },
  }),
  base({ key: "/customer", title: "Customer portal", module: "External portals", preview: { label: "external credential", reason: "Portal token, not a staff session." } }),
  base({ key: "/files", title: "Redirect", module: "Redirects & fallback", kind: "redirect", redirectTo: "/records", preview: { label: "redirect", reason: "Sends the browser to /records." } }),
  base({ key: "/dev", title: "Developer Directory", module: "Developer", devOnly: true, preview: { label: "development only", reason: "Mounted inside import.meta.env.DEV." } }),
];

export const fixtureReport: DirectoryReport = {
  appFile: "client/src/App.tsx",
  modules: ["Identity", "Portal", "External portals", "Operations", "Fleet", "Records & documents", "Communications", "Commercial & billing", "Training", "Showcase (demonstration data)", "Developer", "Redirects & fallback"],
  routes: fixtureRoutes,
  notImplemented: [
    { name: "Field Mobile", status: "No interface by this name.", nearest: ["/portal/:portal/*?"] },
    { name: "LISO S audit", status: "No interface found.", nearest: [] },
  ],
  deployments: { local: "same origin as this page", publicUrlConfigured: false, staging: null, production: null, note: "None recorded." },
  coverage: { routerProcedures: 1126, resolved: 1126, unresolved: 0, notReached: 0 },
  caveats: ["Access is read from the source, not from a request."],
};

export const fixtureEnv: EnvReport = {
  note: "Presence only. No value, length or prefix of any variable is reported.",
  variables: [
    { name: "JWT_SECRET", present: true, readIn: ["server/_core/env.ts"], declaredInEnvTs: true },
    { name: "OAUTH_SERVER_URL", present: false, readIn: ["server/_core/env.ts", "server/_core/sdk.ts"], declaredInEnvTs: true },
    { name: "VITE_OAUTH_PORTAL_URL", present: false, readIn: ["client/src/const.ts"], declaredInEnvTs: false },
  ],
};

/** A coverage report with one router per state, and showcase-only calls kept apart from real screens. */
export const fixtureCoverage: CoverageReport = {
  totals: { routers: 4, procedures: 20, screen: 5, showcaseOnly: 3, unrouted: 0, none: 12 },
  byState: { has_screen: 1, needs_screen: 1, headless_by_design: 1, undecided: 1 },
  routers: [
    { router: "billing", total: 6, screen: 5, showcaseOnly: 0, unrouted: 0, none: 1, state: "has_screen", note: null, procedures: [] },
    { router: "closeout", total: 8, screen: 0, showcaseOnly: 0, unrouted: 0, none: 8, state: "needs_screen", note: "the driver's site sign-off", procedures: [] },
    { router: "fieldRoute", total: 4, screen: 0, showcaseOnly: 3, unrouted: 0, none: 1, state: "undecided", note: null, procedures: [] },
    { router: "sync", total: 2, screen: 0, showcaseOnly: 0, unrouted: 0, none: 2, state: "headless_by_design", note: "device-to-server transport", procedures: [] },
  ],
  caveats: ["Measured from the syntax tree on every request; nothing here is a stored count."],
};

export function devDirectoryProps(o: Partial<DevDirectoryViewProps> = {}): DevDirectoryViewProps {
  return {
    report: fixtureReport, env: fixtureEnv, loading: false, error: null, envError: null, origin: "http://localhost:3000",
    query: "", onQuery: () => {}, module: "all", onModule: () => {}, selectedKey: null, onSelect: () => {}, onReload: () => {},
    ...o,
  };
}
