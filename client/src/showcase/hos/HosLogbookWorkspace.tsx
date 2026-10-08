/**
 * Integration checkpoint 1 — `/showcase/hos`, the container.
 *
 * It does two things. It runs the real HOS engine over the selected demonstration scenario, in
 * memory (`hosShowcaseModel.ts`), and it asks the server one read-only question — which schedules
 * are on record — through `hos.profileList`, which the server authorizes like any other call. It
 * holds no mutation, and the showcase frame refuses one anyway.
 */
import { useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { HOS_SCENARIOS, scenarioByKey, type HosScenarioKey } from "./hosDemoLedger";
import { buildHosShowcase } from "./hosShowcaseModel";
import { HosLogbookView, type SchedulesOnRecord } from "./HosLogbookView";

export default function HosLogbookWorkspace() {
  const [selected, setSelected] = useState<HosScenarioKey>("typical_day");
  const model = useMemo(() => buildHosShowcase(scenarioByKey(selected)), [selected]);
  const profiles = trpc.hos.profileList.useQuery(undefined, { retry: false });
  const schedules: SchedulesOnRecord =
    profiles.error ? { kind: "refused", message: profiles.error.message }
    : profiles.data ? { kind: "loaded", profiles: profiles.data.profiles, verified: profiles.data.verified, unverified: profiles.data.unverified }
    : { kind: "loading" };
  return <HosLogbookView scenarios={HOS_SCENARIOS} selected={selected} onSelect={setSelected} model={model} schedules={schedules} />;
}
