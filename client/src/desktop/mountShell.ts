/**
 * Mounts the Tauri shell's field runtime.
 *
 * HS5: the shell passes `observeSession` over `session.context`, and clears a
 * hold only when sign-in or an app update actually happened. The evidence
 * transport is not connected, so this mount does not install `capture`. Quick
 * Capture would otherwise save an empty draft and ignore the result. `syncNow`
 * does not run a pass that would mark queued captures failed.
 */

import { browserStore, DESKTOP_VERSION_STORAGE_KEY, reconcileDesktopHold, type KeyValueStore } from "./shell";
import { FlagConnectivity, MemoryKeystore, MemoryStore, MemoryVault, memoryProbes } from "@/runtime/adapters/memory";
import { Outbox } from "@/runtime/outbox";
import { SyncEngine } from "@/runtime/syncEngine";
import { captureGate } from "@/runtime/capabilities";
import type { Transport } from "@/runtime/contracts";
import type { EnrolmentPlatform, SessionObservation } from "@shared/clientContract";
import type { MountedRuntime } from "@/portal/runtimeBootstrap";

function unconnectedTransport(): Transport {
  const fail = () => Promise.reject(new Error("Desktop evidence transport is not connected"));
  return {
    enroll: fail,
    activate: fail,
    rotateKey: fail,
    uploadEvidence: fail,
    sealEvidence: fail,
    receivePackage: fail,
  };
}

export function mountDesktopShell(input: {
  observe: () => Promise<SessionObservation>;
  /** Enrolment platform: `windows`, `linux`, or `other` for a Mac. */
  platform: EnrolmentPlatform;
  appVersion: string;
  storage?: KeyValueStore;
}): MountedRuntime {
  const g = globalThis as { leaseosRuntime?: MountedRuntime };
  if (g.leaseosRuntime) return g.leaseosRuntime;

  const clock = { now: () => new Date() };
  const keystore = new MemoryKeystore(clock, "software");
  const vault = new MemoryVault(keystore);
  const store = new MemoryStore();
  const connectivity = new FlagConnectivity(true);
  const outbox = new Outbox(store, vault, clock, captureGate({ probes: memoryProbes(), connectivity }));
  const engine = new SyncEngine({
    store,
    vault,
    keystore,
    transport: unconnectedTransport(),
    connectivity,
    clock,
    platform: input.platform,
    session: input.observe,
  });

  const storage = input.storage ?? browserStore();
  const previous = storage.get(DESKTOP_VERSION_STORAGE_KEY);
  void reconcileDesktopHold(engine, input.observe, { previous, current: input.appVersion })
    .then(() => { storage.set(DESKTOP_VERSION_STORAGE_KEY, input.appVersion); })
    .catch(() => { /* one attempt at startup; a later launch tries again */ });

  const mounted: MountedRuntime = {
    kind: "browser_fallback",
    outboxStatus: () => outbox.status(),
    syncNow: async () => ({ attempted: false, reason: "Desktop evidence transport is not connected — captures stay queued on this computer" }),
  };
  g.leaseosRuntime = mounted;
  return mounted;
}
