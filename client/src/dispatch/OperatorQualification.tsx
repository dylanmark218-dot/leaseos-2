/**
 * The qualification panel — the container. The subject is the job's first filled slot, read from
 * `dispatch.listRoles` exactly as the readiness panel reads it (the same query, so the same answer);
 * the check is `driverPortfolio.operatorReadiness` for that operator, unit and job. Like the
 * readiness panel, it is never served from cache: a failed check is a failure on screen.
 */
import { trpc } from "@/lib/trpc";
import { OperatorQualificationView, type QualificationPanelState } from "./OperatorQualificationView";

export default function OperatorQualification({ jobId, operatorName }: { jobId: number; operatorName?: (id: number) => string | null }) {
  const validJob = Number.isInteger(jobId) && jobId > 0;
  const roles = trpc.dispatch.listRoles.useQuery({ jobId }, { enabled: validJob });
  const bound = (roles.data?.roles ?? []).filter(r => r.status === "assigned" && r.operatorId != null)[0] ?? null;
  const subject = bound && bound.operatorId != null ? { operatorId: bound.operatorId, unitId: bound.unitId ?? null, trailerId: bound.trailerId ?? null } : null;

  const check = trpc.driverPortfolio.operatorReadiness.useQuery(
    { operatorId: subject?.operatorId ?? 0, unitId: subject?.unitId ?? null, trailerId: subject?.trailerId ?? null, jobId },
    { enabled: subject !== null, retry: false, staleTime: 0, gcTime: 0 },
  );
  const code = (check.error as { data?: { code?: string } } | null)?.data?.code;

  const state: QualificationPanelState =
    !validJob ? { kind: "failed", message: `"${String(jobId)}" is not a job` }
    : roles.isError ? { kind: "failed", message: roles.error.message }
    : roles.isPending ? { kind: "loading" }
    : !subject ? { kind: "no_subject" }
    : code === "FORBIDDEN" || code === "UNAUTHORIZED" ? { kind: "unauthorized" }
    : check.isError ? { kind: "failed", message: check.error.message }
    : check.data ? { kind: "loaded", data: check.data }
    : { kind: "loading" };

  return (
    <OperatorQualificationView
      operatorName={subject && operatorName ? operatorName(subject.operatorId) : null}
      state={state}
      onRefresh={() => { void roles.refetch(); if (subject) void check.refetch(); }}
      refreshing={roles.isFetching || check.isFetching}
    />
  );
}
