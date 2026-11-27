/**
 * Developer Directory — the page at `/dev`. Fetches the two development-only reports and hands them
 * to the view. No tRPC: these endpoints are not part of the application's API and never will be.
 *
 * DEVELOPMENT ONLY. App.tsx imports this lazily inside `import.meta.env.DEV`, so a production build
 * neither mounts the route nor emits this chunk (`scripts/check-dev-exclusion.mjs`).
 */
import { useCallback, useEffect, useState } from "react";
import type { DirectoryReport } from "../../../server/_core/devDirectory";
import type { CoverageReport } from "../../../server/_core/devDirectory/coverage";
import { DevDirectoryView, type EnvReport } from "./DevDirectoryView";

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: "omit", headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`${url} answered ${res.status}${res.status === 403 ? " — open this page from the machine running pnpm dev, at localhost" : ""}`);
  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("application/json")) throw new Error(`${url} did not answer JSON — is this the development server?`);
  return (await res.json()) as T;
}

export default function DevDirectory() {
  const [report, setReport] = useState<DirectoryReport | null>(null);
  const [env, setEnv] = useState<EnvReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [envError, setEnvError] = useState<string | null>(null);
  const [coverage, setCoverage] = useState<CoverageReport | null>(null);
  const [coverageError, setCoverageError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [module, setModule] = useState("all");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    setEnvError(null);
    setCoverageError(null);
    Promise.allSettled([getJson<DirectoryReport>("/__dev/api/routes"), getJson<EnvReport>("/__dev/api/env"), getJson<CoverageReport>("/__dev/api/coverage")]).then(([routes, vars, cov]) => {
      if (cov.status === "fulfilled") setCoverage(cov.value); else setCoverageError(String(cov.reason instanceof Error ? cov.reason.message : cov.reason));
      if (routes.status === "fulfilled") setReport(routes.value); else setError(String(routes.reason instanceof Error ? routes.reason.message : routes.reason));
      if (vars.status === "fulfilled") setEnv(vars.value); else setEnvError(String(vars.reason instanceof Error ? vars.reason.message : vars.reason));
      setLoading(false);
    });
  }, []);

  useEffect(() => {
    document.title = "Developer Directory · LeaseOS (dev)";
    load();
  }, [load]);

  // Below the lg breakpoint the details sit under the whole list; bring them to the person who tapped.
  useEffect(() => {
    if (!selectedKey || window.matchMedia("(min-width: 1024px)").matches) return;
    document.querySelector('[data-testid="route-details"]')?.scrollIntoView({ block: "start" });
  }, [selectedKey]);

  return (
    <DevDirectoryView
      report={report} env={env} loading={loading} error={error} envError={envError}
      origin={window.location.origin}
      query={query} onQuery={setQuery} module={module} onModule={setModule}
      selectedKey={selectedKey} onSelect={setSelectedKey} onReload={load}
      coverage={coverage} coverageError={coverageError}
    />
  );
}
