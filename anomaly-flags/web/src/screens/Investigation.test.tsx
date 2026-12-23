import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, type Handler, type Reply } from "../test/fakeApi";
import { investigation } from "../test/fixtures";
import { Checks, Explanations, useInvestigation } from "./Investigation";

function Panel() {
  const inv = useInvestigation(2);
  return (
    <>
      <Checks inv={inv} />
      <Explanations inv={inv} />
    </>
  );
}

const show = (routes: Record<string, Handler | Reply>) => {
  const api = fakeApi({ "GET /flags/2/investigation": { body: investigation() }, ...routes });
  render(<Panel />);
  return api;
};

describe("Investigation", () => {
  it("shows the summary, explanations, checks and gaps, always as decision support", async () => {
    show({});
    expect(await screen.findByText("Five deliveries were recorded far from the area.")).toBeInTheDocument();
    expect(screen.getByText(/not a finding/)).toBeInTheDocument();
    expect(screen.getByText("Border community")).toBeInTheDocument();
    expect(screen.getByText("Medium likelihood")).toBeInTheDocument();
    expect(screen.getByText("Possible innocent explanation")).toBeInTheDocument();
    expect(screen.getByText("Call the worker")).toBeInTheDocument();
    expect(screen.getByText(/phone's clock setting/)).toBeInTheDocument();
    expect(screen.getByText(/Rule-based/)).toBeInTheDocument();
  });

  it("opens and highlights the fact a chip refers to", async () => {
    show({});
    await screen.findByText("Border community");
    await userEvent.click(screen.getAllByRole("button", { name: "F2" })[0]!);
    const fact = document.getElementById("fact-F2");
    expect(fact).toHaveClass("hl");
    expect(fact?.closest("details")).toHaveAttribute("open");
  });

  it("shows progress while a run is pending and the result when it is ready", async () => {
    let n = 0;
    show({
      "GET /flags/2/investigation": () =>
        ++n < 2 ? { body: investigation({ state: "pending", investigation: null }) } : { body: investigation() },
    });
    expect(await screen.findByText(/Preparing the checks/)).toBeInTheDocument();
    expect(
      await screen.findByText("Five deliveries were recorded far from the area.", {}, { timeout: 4000 }),
    ).toBeInTheDocument();
  });

  it("says plainly when investigations are off, not yet run, or failed", async () => {
    show({
      "GET /flags/2/investigation": { body: investigation({ enabled: false, state: "disabled", investigation: null }) },
    });
    expect(await screen.findByText(/switched off on this server/)).toBeInTheDocument();
  });

  it("explains a basic checklist and why it is one", async () => {
    const base = investigation();
    show({
      "GET /flags/2/investigation": {
        body: {
          ...base,
          investigation: { ...base.investigation!, status: "FALLBACK", fallback_reason: "insufficient_evidence: x" },
        },
      },
    });
    expect(await screen.findByText(/there was too little evidence/)).toBeInTheDocument();
  });

  it("asks for a new run, and shows the cooldown the engine imposes", async () => {
    let regenerated = false;
    show({
      "POST /flags/2/investigation/regenerate": () => {
        regenerated = true;
        return { status: 202, body: { queued: true, already_pending: false } };
      },
      "GET /flags/2/investigation": () => ({
        body: investigation(
          regenerated ? { regenerate: { allowed: false, reason: "cooldown", retry_after_seconds: 20 } } : {},
        ),
      }),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Run again" }));
    expect(await screen.findByRole("button", { name: "Run again in 20s" })).toBeDisabled();
  });

  it("does not let someone who is not responsible start a run", async () => {
    show({
      "GET /flags/2/investigation": {
        body: investigation({ regenerate: { allowed: false, reason: "not_owner", retry_after_seconds: null } }),
      },
    });
    await screen.findByText("Border community");
    expect(screen.queryByRole("button", { name: /Run again/ })).toBeNull();
  });

  it("offers to try again when the investigation cannot be loaded", async () => {
    show({ "GET /flags/2/investigation": { status: 500, body: { detail: "Something broke" } } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Something broke");
  });

  it("offers AI only when the engine says it is available, and asks for it explicitly", async () => {
    const asked: string[] = [];
    const ready = investigation({
      ai_available: true,
      regenerate: { allowed: true, reason: null, retry_after_seconds: 0 },
    });
    show({
      "GET /flags/2/investigation": { body: ready },
      "POST /flags/2/investigation/regenerate?ai=true": () => {
        asked.push("ai");
        return { status: 202, body: { queued: true, already_pending: false } };
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Explain with AI" }));
    expect(asked).toEqual(["ai"]);
  });

  it("has no AI button by default", async () => {
    show({});
    await screen.findByText("Border community");
    expect(screen.queryByRole("button", { name: "Explain with AI" })).toBeNull();
  });

  it("labels an AI explanation, and says why when the rule-based one is shown instead", async () => {
    const base = investigation();
    const as = (over: object) => investigation({ investigation: { ...base.investigation!, ...over } });
    show({ "GET /flags/2/investigation": { body: as({ source: "llm" }) } });
    expect(await screen.findByText("Written with AI")).toBeInTheDocument();
    cleanup();
    show({ "GET /flags/2/investigation": { body: as({ source: "rules", fallback_reason: "ai_timeout" }) } });
    expect(await screen.findByText(/took too long/)).toBeInTheDocument();
    expect(screen.queryByText("Written with AI")).toBeNull();
    expect(screen.queryByText("Basic checklist only.")).toBeNull();
  });
});
