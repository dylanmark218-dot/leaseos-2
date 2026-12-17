/**
 * The Agent goals screen. The hub is mocked. A stopped hub stays on one
 * message; it does not throw and it does not spin.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentGoalsPage } from "./AgentGoalsPage";
import { GOALS_API_VERSION, HUB_TOKEN_STORAGE_KEY, HUB_URL_STORAGE_KEY, type HubTransport } from "./hubGoals";
import type { KeyValueStore } from "./shell";

const GOAL_ID = "cd".repeat(16);
const TOKEN = "b".repeat(43);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function memoryStore(): KeyValueStore {
  const values = new Map<string, string>();
  return {
    get: key => values.get(key) ?? null,
    set: (key, value) => { values.set(key, value); },
    remove: key => { values.delete(key); },
  };
}

function goal(status = "running") {
  return { id: GOAL_ID, goal: "Find the startup command", status, summary: "Working", steps_used: 1, max_steps: 6 };
}

function hub(version: number | "legacy", rows = [goal()]): { transport: HubTransport; calls: string[] } {
  const calls: string[] = [];
  const transport: HubTransport = async (url, init) => {
    calls.push(`${init.method} ${url}`);
    if (url.endsWith("/api/version")) {
      if (version === "legacy") return { status: 404, text: JSON.stringify({ error: "API route not found." }) };
      return { status: 200, text: JSON.stringify({ api_version: version, service: "nexus-agent-hub", goals: { list: "GET /api/goals" } }), headers: { "x-nexus-api-version": String(version) } };
    }
    if (init.method === "POST" && url.endsWith("/pause")) {
      return { status: 200, text: JSON.stringify({ ...goal("paused"), summary: "Paused." }) };
    }
    return { status: 200, text: JSON.stringify({ goals: rows }) };
  };
  return { transport, calls };
}

function renderGoals(transport: HubTransport, shell: "tauri" | "browser" = "tauri") {
  return render(
    <AgentGoalsPage shell={shell} transport={transport} storage={memoryStore()} env={{}} pollMs={60_000} />,
  );
}

describe("Agent goals screen", () => {
  it("lists a version 1 hub and pauses one goal", async () => {
    const { transport, calls } = hub(GOALS_API_VERSION);
    renderGoals(transport);
    expect(await screen.findByRole("heading", { name: "Find the startup command" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Back to LeaseOS" })).toBeTruthy();
    expect(screen.getByText("Status: Running")).toBeTruthy();
    expect(screen.queryByText(/speaks API version/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(await screen.findByText("Status: Paused")).toBeTruthy();
    expect(calls.some(call => call === `POST http://127.0.0.1:8787/api/goals/${GOAL_ID}/pause`)).toBe(true);
    expect(calls.some(call => call.startsWith("GET") && call.endsWith("/api/goals"))).toBe(true);
    expect(calls.some(call => call.endsWith("/api/state"))).toBe(false);
  });

  it("says when the hub is newer than this app and still shows the goal", async () => {
    const { transport } = hub(4);
    renderGoals(transport);
    expect(await screen.findByText(/speaks API version 4/)).toBeTruthy();
    expect(screen.getByText("Status: Running")).toBeTruthy();
  });

  it("lists a hub that is still on current main", async () => {
    const { transport, calls } = hub("legacy");
    renderGoals(transport);
    expect(await screen.findByText("Status: Running")).toBeTruthy();
    expect(calls.some(call => call.endsWith("/api/state"))).toBe(true);
    expect(calls.filter(call => call.endsWith("/api/goals"))).toEqual([]);
  });

  it("stays on Agents Hub is not running when nothing answers", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    let calls = 0;
    const transport: HubTransport = async () => {
      calls += 1;
      throw new TypeError("Failed to fetch");
    };
    renderGoals(transport);
    expect(await screen.findByText("Agents Hub is not running.")).toBeTruthy();
    await screen.findByText(/Nothing answered at http:\/\/127\.0\.0\.1:8787/);
    expect(calls).toBe(1);
    expect(error).not.toHaveBeenCalled();
  });

  it("is not part of a browser session", () => {
    const transport: HubTransport = async () => { throw new Error("should not be called"); };
    const { container } = renderGoals(transport, "browser");
    expect(container).toBeEmptyDOMElement();
  });

  it("a finished goal has no pause, resume, or cancel", async () => {
    const { transport } = hub(1, [goal("completed")]);
    renderGoals(transport);
    expect(await screen.findByText("Status: Completed")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("asks for the session token when the hub refuses an empty one, and does not send a bad token", async () => {
    const sent: string[] = [];
    const transport: HubTransport = async (url, init) => {
      const token = init.headers["X-Hub-Token"] ?? "";
      sent.push(token);
      if (!token) return { status: 401, text: JSON.stringify({ error: "A valid hub session token is required.", api_version: 1 }) };
      if (url.endsWith("/api/version")) return { status: 200, text: JSON.stringify({ api_version: 1, goals: { list: "GET /api/goals" } }) };
      return { status: 200, text: JSON.stringify({ goals: [goal()] }) };
    };
    renderGoals(transport);
    expect(await screen.findByText(/does not have its session token/)).toBeTruthy();
    expect(sent.every(token => token === "")).toBe(true);
    const tokenField = screen.getByLabelText("Agents Hub session token");
    expect((tokenField as HTMLInputElement).type).toBe("password");
    expect((tokenField as HTMLInputElement).autocomplete).toBe("off");
    expect((tokenField as HTMLInputElement).value).toBe("");
    fireEvent.change(tokenField, { target: { value: "nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Save hub connection" }));
    expect(screen.getByText(/not a hub session token/)).toBeTruthy();
    expect(sent.every(token => token === "")).toBe(true);
    fireEvent.change(screen.getByLabelText("Agents Hub session token"), { target: { value: TOKEN } });
    fireEvent.click(screen.getByRole("button", { name: "Save hub connection" }));
    expect(await screen.findByText("Status: Running")).toBeTruthy();
    expect(sent).toContain(TOKEN);
  });

  it("rejects a bad address before writing, and an empty token field does not clear the saved token", async () => {
    const storage = memoryStore();
    storage.set(HUB_URL_STORAGE_KEY, "http://127.0.0.1:8787");
    storage.set(HUB_TOKEN_STORAGE_KEY, TOKEN);
    const { transport } = hub(1);
    render(<AgentGoalsPage shell="tauri" transport={transport} storage={storage} env={{}} pollMs={60_000} />);
    expect(await screen.findByText("Status: Running")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Hub address"), { target: { value: "http://example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save hub connection" }));
    expect(screen.getByText(/must stay on this computer/)).toBeTruthy();
    expect(storage.get(HUB_URL_STORAGE_KEY)).toBe("http://127.0.0.1:8787");
    expect(storage.get(HUB_TOKEN_STORAGE_KEY)).toBe(TOKEN);
    fireEvent.change(screen.getByLabelText("Hub address"), { target: { value: "http://127.0.0.1:8790" } });
    fireEvent.click(screen.getByRole("button", { name: "Save hub connection" }));
    expect(storage.get(HUB_URL_STORAGE_KEY)).toBe("http://127.0.0.1:8790");
    expect(storage.get(HUB_TOKEN_STORAGE_KEY)).toBe(TOKEN);
  });

  it("does not let an older poll put a paused goal back to running", async () => {
    let release: (value: { status: number; text: string }) => void = () => {};
    const hanging = new Promise<{ status: number; text: string }>(resolve => { release = resolve; });
    let goalsCalls = 0;
    const transport: HubTransport = async (url, init) => {
      if (url.endsWith("/api/version")) {
        return { status: 200, text: JSON.stringify({ api_version: 1, goals: { list: "GET /api/goals" } }) };
      }
      if (init.method === "POST" && url.endsWith("/pause")) {
        return { status: 200, text: JSON.stringify({ ...goal("paused"), summary: "Paused." }) };
      }
      goalsCalls += 1;
      if (goalsCalls === 1) return { status: 200, text: JSON.stringify({ goals: [goal()] }) };
      return hanging;
    };
    renderGoals(transport);
    expect(await screen.findByText("Status: Running")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(await screen.findByText("Status: Paused")).toBeTruthy();
    await act(async () => {
      release({ status: 200, text: JSON.stringify({ goals: [goal("running")] }) });
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(screen.getByText("Status: Paused")).toBeTruthy();
    expect(screen.queryByText("Status: Running")).toBeNull();
  });

  it("drops a pause that returns after the hub address changed", async () => {
    const otherId = "ab".repeat(16);
    let releasePause: (value: { status: number; text: string }) => void = () => {};
    const pause = new Promise<{ status: number; text: string }>(resolve => { releasePause = resolve; });
    let releaseNewList: (value: { status: number; text: string }) => void = () => {};
    const newList = new Promise<{ status: number; text: string }>(resolve => { releaseNewList = resolve; });
    let newListStarted = false;
    const transport: HubTransport = async (url, init) => {
      if (url.endsWith("/api/version")) {
        if (url.includes(":8790")) newListStarted = true;
        return { status: 200, text: JSON.stringify({ api_version: 1, goals: { list: "GET /api/goals" } }) };
      }
      if (init.method === "POST" && url.endsWith("/pause")) return pause;
      if (url.includes(":8790")) {
        newListStarted = true;
        return newList;
      }
      return { status: 200, text: JSON.stringify({ goals: [goal()] }) };
    };
    renderGoals(transport);
    expect(await screen.findByText("Status: Running")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    fireEvent.change(screen.getByLabelText("Hub address"), { target: { value: "http://127.0.0.1:8790" } });
    fireEvent.click(screen.getByRole("button", { name: "Save hub connection" }));
    expect(newListStarted).toBe(true);
    await act(async () => {
      releasePause({ status: 200, text: JSON.stringify({ ...goal("paused"), summary: "Paused." }) });
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(screen.queryByText("Status: Paused")).toBeNull();
    await act(async () => {
      releaseNewList({ status: 200, text: JSON.stringify({ goals: [{ ...goal("running"), id: otherId, goal: "On the new hub" }] }) });
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(screen.getByRole("heading", { name: "On the new hub" })).toBeTruthy();
    expect(screen.getByText("Status: Running")).toBeTruthy();
    expect(screen.queryByText("Status: Paused")).toBeNull();
  });

  it("disables every goal action while one change is in flight", async () => {
    const otherId = "ab".repeat(16);
    const pause = new Promise<{ status: number; text: string }>(() => {});
    const transport: HubTransport = async (url, init) => {
      if (url.endsWith("/api/version")) {
        return { status: 200, text: JSON.stringify({ api_version: 1, goals: { list: "GET /api/goals" } }) };
      }
      if (init.method === "POST") return pause;
      return { status: 200, text: JSON.stringify({ goals: [goal(), { ...goal(), id: otherId, goal: "Second goal" }] }) };
    };
    renderGoals(transport);
    expect(await screen.findByRole("heading", { name: "Second goal" })).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Pause" })[0]!);
    for (const button of screen.getAllByRole("button", { name: "Pause" })) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
    for (const button of screen.getAllByRole("button", { name: "Cancel" })) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it("lets a slow poll finish instead of aborting it on the next tick", async () => {
    let goalsCalls = 0;
    let release: (value: { status: number; text: string }) => void = () => {};
    const transport: HubTransport = async (url, init) => {
      if (url.endsWith("/api/version")) {
        return { status: 200, text: JSON.stringify({ api_version: 1, goals: { list: "GET /api/goals" } }) };
      }
      goalsCalls += 1;
      return await new Promise((resolve, reject) => {
        release = resolve;
        init.signal?.addEventListener("abort", () => {
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        });
      });
    };
    render(<AgentGoalsPage shell="tauri" transport={transport} storage={memoryStore()} env={{}} pollMs={30} />);
    expect(await screen.findByText("Checking the Agents Hub…")).toBeTruthy();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 80)); });
    expect(goalsCalls).toBe(1);
    await act(async () => {
      release({ status: 200, text: JSON.stringify({ goals: [goal()] }) });
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(await screen.findByRole("heading", { name: "Find the startup command" })).toBeTruthy();
  });

  it("hides the previous hub's goals as soon as the address changes", async () => {
    let goalsStarted = false;
    let releaseNew: (value: { status: number; text: string }) => void = () => {};
    const transport: HubTransport = async (url) => {
      if (url.endsWith("/api/version")) {
        return { status: 200, text: JSON.stringify({ api_version: 1, goals: { list: "GET /api/goals" } }) };
      }
      if (url.includes(":8790")) {
        goalsStarted = true;
        return new Promise(resolve => { releaseNew = resolve; });
      }
      return { status: 200, text: JSON.stringify({ goals: [goal()] }) };
    };
    renderGoals(transport);
    expect(await screen.findByRole("heading", { name: "Find the startup command" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Hub address"), { target: { value: "http://127.0.0.1:8790" } });
    fireEvent.click(screen.getByRole("button", { name: "Save hub connection" }));
    expect(screen.queryByRole("heading", { name: "Find the startup command" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
    expect(screen.getByText("Checking the Agents Hub…")).toBeTruthy();
    await act(async () => {
      for (let i = 0; i < 10 && !goalsStarted; i += 1) await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(goalsStarted).toBe(true);
    await act(async () => {
      releaseNew({ status: 200, text: JSON.stringify({ goals: [{ ...goal(), id: "ab".repeat(16), goal: "On the new hub" }] }) });
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(await screen.findByRole("heading", { name: "On the new hub" })).toBeTruthy();
  });

  it("does not let a pause from the previous hub clear a newer pending action", async () => {
    let releaseOld: (value: { status: number; text: string }) => void = () => {};
    const oldPause = new Promise<{ status: number; text: string }>(resolve => { releaseOld = resolve; });
    const newPause = new Promise<{ status: number; text: string }>(() => {});
    const transport: HubTransport = async (url, init) => {
      if (url.endsWith("/api/version")) {
        return { status: 200, text: JSON.stringify({ api_version: 1, goals: { list: "GET /api/goals" } }) };
      }
      if (init.method === "POST" && url.includes(":8787")) return oldPause;
      if (init.method === "POST" && url.includes(":8790")) return newPause;
      return { status: 200, text: JSON.stringify({ goals: [goal()] }) };
    };
    renderGoals(transport);
    fireEvent.click(await screen.findByRole("button", { name: "Pause" }));
    fireEvent.change(screen.getByLabelText("Hub address"), { target: { value: "http://127.0.0.1:8790" } });
    fireEvent.click(screen.getByRole("button", { name: "Save hub connection" }));
    fireEvent.click(await screen.findByRole("button", { name: "Pause" }));
    expect((screen.getByRole("button", { name: "Pause" }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => {
      releaseOld({ status: 200, text: JSON.stringify({ ...goal("paused"), summary: "Paused." }) });
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect((screen.getByRole("button", { name: "Pause" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
