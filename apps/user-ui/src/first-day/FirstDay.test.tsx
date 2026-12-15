import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { ONBOARDING_APPS, type OnboardingState } from "@nest/schemas";
import { backdropColor } from "./Backdrop";
import { ConnectStepView } from "./ConnectStep";
import { FirstDay, finishDestination, finishFirstDay, firstDayStep, looksAllowed, skipAction, stepTransition } from "./FirstDay";
import { FIRST_DAY_PORTRAIT_ID } from "./first-day-motion";
import { escapeCloses, focusTrapTarget } from "./layer-focus";
import { initialLook } from "./look-state";
import { PersonaliseStepView } from "./PersonaliseStep";
import { SetupCard } from "./SetupCard";
import { firstDayReturnRoute, setupEntry } from "./setup-entry";
import { showsWelcome, welcomeHeading, WelcomeView } from "./Welcome";

// The brand package compiles outside user-ui's JSX settings; the header's logo isn't under test.
vi.mock("../../../nest-brand/Brand", () => ({ InstanceBrand: () => null }));

const noop = () => undefined;
type Flow = NonNullable<OnboardingState["flow"]>;
const flow = (changes: Partial<Flow> = {}): Flow => ({ eligible: false, offerFinish: true, step: "personalise", apps: ["gmail"], ...changes });

/** Every element in a rendered tree whose text includes `label`; the views under test call no hooks. */
function buttons(node: ReactNode, found: ReactElement<{ onClick?: () => void; children?: ReactNode }>[] = []) {
  if (Array.isArray(node)) node.forEach(child => buttons(child, found));
  else if (isValidElement<{ children?: ReactNode }>(node)) {
    if (node.type === "button") found.push(node as ReactElement<{ onClick?: () => void; children?: ReactNode }>);
    buttons(node.props.children, found);
  }
  return found;
}
const text = (node: ReactNode): string => Array.isArray(node) ? node.map(text).join("")
  : isValidElement<{ children?: ReactNode }>(node) ? text(node.props.children) : node == null || typeof node === "boolean" ? "" : String(node);

const state: OnboardingState = {
  setup: { id: "s1", name: "Robin-Agent", character: "moss", color: "violet", brief: "", agentId: "a1", channelId: "c1", completedAt: null },
  provisioningAvailable: true, connectionsAvailable: true, suggestedName: "Robin-Agent", runtimeState: "RUNNING", problem: null,
  flow: flow(),
};

describe("finishing the first day", () => {
  it("skip finishes and continue goes on to the first look, each through its own action", async () => {
    const onDone = vi.fn(), onSkip = vi.fn();
    const tree = ConnectStepView({ agentName: "Robin-Agent", character: "moss", color: "violet", apps: [...ONBOARDING_APPS], states: null,
      bubble: "", notice: null, noticeApp: null, busy: false, onOpen: noop, onDone, onSkip, onReload: noop });
    const all = buttons(tree);
    for (const label of ["Skip for now", "See what Robin-Agent found →"]) {
      const button = all.find(candidate => text(candidate.props.children) === label);
      expect(button, label).toBeDefined();
      button!.props.onClick!();
    }
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
  });
  it("skip shows the canvas being set up while finishing", () => {
    const view = (finishing?: boolean) => buttons(ConnectStepView({ agentName: "Robin-Agent", character: "moss", color: "violet", apps: [...ONBOARDING_APPS],
      states: null, bubble: "", notice: null, noticeApp: null, busy: false, finishing, onOpen: noop, onDone: noop, onSkip: noop, onReload: noop }));
    const skip = view(true).find(button => text(button.props.children) === "Setting up your canvas…");
    expect(skip?.props).toMatchObject({ disabled: true, "aria-busy": true, className: "first-day-skip" });
    expect(view().find(button => text(button.props.children) === "Skip for now")?.props).toMatchObject({ disabled: false });
  });
  const starter = { canvasId: "canvas-1", mainChannelId: "chan-main", chatIds: ["chan-a"] };
  it("finishing builds the canvas and passes it on", async () => {
    const api = vi.fn(async (path: string) => path === "/api/onboarding/canvas" ? starter : { step: "done", finishedAt: 1 });
    const onFinished = vi.fn();
    await finishFirstDay(api, "Robin-Agent", onFinished);
    const [path, init] = api.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe("/api/onboarding/step");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ step: "done" });
    const [canvasPath, canvasInit] = api.mock.calls[1] as unknown as [string, RequestInit];
    expect(canvasPath).toBe("/api/onboarding/canvas");
    expect(canvasInit.method).toBe("POST");
    expect(onFinished).toHaveBeenCalledWith("Robin-Agent", starter);
  });
  it("a failed canvas build still finishes and opens the chat", async () => {
    const onFinished = vi.fn();
    await finishFirstDay(vi.fn(async () => { throw Error("offline"); }), "Robin-Agent", onFinished);
    expect(onFinished).toHaveBeenCalledWith("Robin-Agent", null);
  });
  it("a failed step save still finishes with the starter", async () => {
    const api = vi.fn(async (path: string) => { if (path === "/api/onboarding/canvas") return starter; throw Error("offline"); });
    const onFinished = vi.fn();
    await finishFirstDay(api, "Robin-Agent", onFinished);
    expect(onFinished).toHaveBeenCalledWith("Robin-Agent", starter);
  });
  it("a built starter canvas wins even when the summary doesn't match", () => {
    expect(finishDestination(undefined, starter)).toBe("canvas");
    expect(finishDestination({ channelId: "c" }, starter)).toBe("canvas");
    expect(finishDestination({ channelId: "c" }, { ...starter, canvasId: null })).toBe("chat");
    expect(finishDestination(undefined, null)).toBe("agent");
  });
  it("skip also builds the canvas", async () => {
    const api = vi.fn(async (path: string) => path === "/api/onboarding/canvas" ? starter : {});
    const onFinished = vi.fn();
    await finishFirstDay(api, "", onFinished);
    expect(api.mock.calls.map(call => call[0])).toEqual(["/api/onboarding/step", "/api/onboarding/canvas"]);
    expect(onFinished).toHaveBeenCalledWith("", starter);
  });
});

describe("re-entry", () => {
  it("skip only closes a Connect your apps layer", () => {
    const onDone = vi.fn(), onSkip = vi.fn();
    const all = buttons(ConnectStepView({ agentName: "Robin-Agent", character: "moss", color: "violet", apps: [...ONBOARDING_APPS], states: null,
      bubble: "", notice: null, noticeApp: null, busy: false, onOpen: noop, onDone, onSkip, onReload: noop }));
    all.find(button => text(button.props.children) === "Skip for now")!.props.onClick!();
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
    all.find(button => text(button.props.children) === "See what Robin-Agent found →")!.props.onClick!();
    expect(onDone).toHaveBeenCalledTimes(1);
    const finished = flow({ offerFinish: false, step: "done" });
    expect(skipAction("layer", "connect", finished)).toBe("close");
    // Finish setup and the takeover still finish on skip.
    expect(skipAction("layer", undefined, finished)).toBe("finish");
    expect(skipAction("layer", "connect", flow())).toBe("finish");
    expect(skipAction("layer", "connect", flow({ eligible: true, offerFinish: false }))).toBe("finish");
    expect(skipAction("takeover", undefined, flow({ eligible: true, offerFinish: false }))).toBe("finish");
  });
});

describe("first looks", () => {
  it("asks for looks during onboarding but not after it finished", () => {
    // A new member's takeover and Finish setup ask; a Connect your apps re-entry after finishing doesn't.
    expect(looksAllowed(flow({ eligible: true, offerFinish: false }))).toBe(true);
    expect(looksAllowed(flow())).toBe(true);
    expect(looksAllowed(flow({ eligible: false, offerFinish: false, step: "done" }))).toBe(false);
  });

  it("closes the Connect your apps layer with Done after onboarding instead of an empty first look", () => {
    const onDone = vi.fn();
    const done = buttons(ConnectStepView({ agentName: "Robin-Agent", character: "moss", color: "violet", apps: [...ONBOARDING_APPS], states: null,
      bubble: "", notice: null, noticeApp: null, busy: false, closes: true, onOpen: noop, onDone, onSkip: noop, onReload: noop }));
    expect(done.some(button => text(button.props.children).startsWith("See what"))).toBe(false);
    done.find(button => text(button.props.children) === "Done")!.props.onClick!();
    expect(onDone).toHaveBeenCalledTimes(1);
    const finished = { ...state, flow: flow({ offerFinish: false, step: "done" }) };
    const layer = renderToStaticMarkup(<FirstDay state={finished} username="robin@example.com" mode="layer" startAt="connect" onFinished={noop} onClose={noop} />);
    expect(layer).toMatch(/<button[^>]*class="onboarding-primary"[^>]*>Done<\/button>/);
    expect(layer).not.toContain("See what Robin-Agent found");
    // During onboarding the button still leads on to the first look.
    const during = renderToStaticMarkup(<FirstDay state={state} username="robin@example.com" mode="layer" startAt="connect" onFinished={noop} onClose={noop} />);
    expect(during).toContain("See what Robin-Agent found →");
  });
});

describe("layer focus", () => {
  const items = ["close", "mascot", "continue"];
  it("keeps Tab inside the layer", () => {
    expect(focusTrapTarget(items, "continue", false)).toBe("close");
    expect(focusTrapTarget(items, "close", true)).toBe("continue");
    expect(focusTrapTarget(items, "mascot", false)).toBeNull();
    expect(focusTrapTarget(items, "mascot", true)).toBeNull();
    // Focus that escaped (the page behind, or the heading) comes back in.
    expect(focusTrapTarget(items, "sidebar", false)).toBe("close");
    expect(focusTrapTarget(items, "sidebar", true)).toBe("continue");
    expect(focusTrapTarget([], "sidebar", false)).toBeNull();
  });
  it("Escape closes only the layer, and only without an open app sheet", () => {
    expect(escapeCloses("layer", false)).toBe(true);
    expect(escapeCloses("layer", true)).toBe(false);
    expect(escapeCloses("takeover", false)).toBe(false);
  });
  it("headings take focus when a step opens", () => {
    const html = renderToStaticMarkup(<FirstDay state={state} username="robin@example.com" mode="takeover" onFinished={noop} />);
    expect(html).toMatch(/<h1[^>]*tabindex="-1"/);
    const connect = renderToStaticMarkup(<FirstDay state={state} username="robin@example.com" mode="layer" startAt="connect" onFinished={noop} onClose={noop} />);
    expect(connect).toMatch(/<h1[^>]*tabindex="-1"/);
    // Each step body is tagged, so focus goes to the entering step's heading while the old one fades out.
    expect(html).toMatch(/data-first-day-step="personalise"[^]*<h1/);
    expect(connect).toMatch(/data-first-day-step="connect"[^]*<h1/);
  });
});

describe("step motion", () => {
  it("step transitions respect reduced motion", () => {
    const reduced = stepTransition(true);
    for (const phase of [reduced.initial, reduced.animate, reduced.exit]) {
      expect(phase).not.toHaveProperty("y");
      expect(phase).not.toHaveProperty("scale");
    }
    expect(reduced.transition.duration).toBe(0);
    const full = stepTransition(false);
    expect(full.initial.y).toBeGreaterThan(0);
    expect(full.exit.opacity).toBe(0);
  });
  it("both portraits share the layout id", () => {
    expect(FIRST_DAY_PORTRAIT_ID).toBe("first-day-agent");
    const marker = `data-layout-id="${FIRST_DAY_PORTRAIT_ID}"`;
    const personalise = renderToStaticMarkup(<PersonaliseStepView greeting="Robin" name="Robin-Agent" existing={null} look={initialLook("moss", "violet")}
      nameCheck={null} busy={false} error={null} onName={noop} onLook={noop} onUseSuggestion={noop} onContinue={noop} onRetry={noop} />);
    const connect = renderToStaticMarkup(<ConnectStepView agentName="Robin-Agent" character="moss" color="violet" apps={[...ONBOARDING_APPS]} states={null}
      bubble="" notice={null} noticeApp={null} busy={false} onOpen={noop} onDone={noop} onSkip={noop} onReload={noop} />);
    // One shared portrait per step: the mascot buttons' small portraits never take the id.
    expect(personalise.split(marker)).toHaveLength(2);
    expect(connect.split(marker)).toHaveLength(2);
  });
});

describe("setupEntry", () => {
  it("setup entry offers finish setup, then connect your apps", () => {
    expect(setupEntry({ eligible: false, offerFinish: true, step: "personalise", apps: ["gmail"] }, true)).toBe("finish-setup");
    expect(setupEntry({ eligible: false, offerFinish: false, step: "personalise", apps: ["gmail"] }, true)).toBe("connect-apps");
    expect(setupEntry({ eligible: false, offerFinish: false, step: "personalise", apps: ["gmail"] }, false)).toBeNull();
    expect(setupEntry(null, true)).toBeNull();
  });
  it("offers finish setup to a new member whose takeover didn't open", () => {
    expect(setupEntry(flow({ eligible: true, offerFinish: false }), false)).toBe("finish-setup");
  });
});

describe("firstDayReturnRoute", () => {
  const base = { pending: true, flow: flow(), hasPersonalAgent: true, linked: false };
  it("sends a first-day provider return back to the flow", () => {
    expect(firstDayReturnRoute({ ...base, flow: flow({ eligible: true, offerFinish: false }) })).toBe("takeover");
    expect(firstDayReturnRoute(base)).toBe("layer");
    expect(firstDayReturnRoute({ ...base, flow: flow({ offerFinish: false, step: "done" }) })).toBe("layer");
    // A shared link wins over the takeover; the layer still processes the return.
    expect(firstDayReturnRoute({ ...base, flow: flow({ eligible: true, offerFinish: false }), linked: true })).toBe("layer");
  });
  it("lets a note go when no first-day view can show it", () => {
    expect(firstDayReturnRoute({ ...base, pending: false })).toBeNull();
    expect(firstDayReturnRoute({ ...base, flow: null })).toBeNull();
    expect(firstDayReturnRoute({ ...base, hasPersonalAgent: false })).toBeNull();
    expect(firstDayReturnRoute({ ...base, flow: flow({ eligible: true, offerFinish: false }), hasPersonalAgent: false, linked: true })).toBeNull();
  });
});

describe("SetupCard", () => {
  it("setup card names the agent", () => {
    const html = renderToStaticMarkup(<SetupCard agentName="Robin-Agent" agentIcon="moss:violet" collapsed={false} onOpen={noop} />);
    expect(html).toContain("Finish setting up Robin-Agent");
    expect(html).toMatch(/<button[^>]*>Finish setup<\/button>/);
    expect(html).toContain("design/avatars/moss-violet.png");

    const collapsed = renderToStaticMarkup(<SetupCard agentName="Robin-Agent" agentIcon="moss:violet" collapsed onOpen={noop} />);
    expect(collapsed.match(/<button/g)).toHaveLength(1);
    expect(collapsed).toContain('aria-label="Finish setup"');
    expect(collapsed).toContain('title="Finish setup"');
    expect(collapsed).not.toContain("Finish setting up");
  });
  it("names Nest without an agent", () => {
    const html = renderToStaticMarkup(<SetupCard agentName={null} agentIcon={null} collapsed={false} onOpen={noop} />);
    expect(html).toContain("Finish setting up Nest");
    expect(html).not.toContain("design/avatars/");
  });
});

describe("FirstDay", () => {
  it("layer mode can be closed without finishing", () => {
    const layer = renderToStaticMarkup(<FirstDay state={state} username="robin@example.com" mode="layer" onFinished={noop} onClose={noop} />);
    expect(layer).toContain('aria-label="Close setup"');
    expect(layer).toContain('role="dialog"');
    const takeover = renderToStaticMarkup(<FirstDay state={state} username="robin@example.com" mode="takeover" onFinished={noop} />);
    expect(takeover).not.toContain("Close setup");
  });
  it("the takeover's one way out is Sign out", () => {
    const takeover = renderToStaticMarkup(<FirstDay state={state} username="robin@example.com" mode="takeover" onFinished={noop} onSignOut={noop} />);
    expect(takeover).toMatch(/<button[^>]*>Sign out<\/button>/);
    expect(takeover).not.toContain("Close setup");
    const layer = renderToStaticMarkup(<FirstDay state={state} username="robin@example.com" mode="layer" onFinished={noop} onClose={noop} onSignOut={noop} />);
    expect(layer).not.toContain("Sign out");
  });
  it("an agent without its chat resumes at personalise to complete it", () => {
    const unfinished = { ...state, setup: { ...state.setup!, channelId: null }, flow: flow({ step: "connect" }) };
    expect(firstDayStep(unfinished)).toBe("personalise");
    expect(firstDayStep({ ...unfinished, setup: state.setup })).toBe("connect");
    const connect = renderToStaticMarkup(<FirstDay state={unfinished} username="robin@example.com" mode="layer" startAt="connect" onFinished={noop} onClose={noop} />);
    expect(connect).toContain("Make Robin-Agent yours");
  });
  it("resumes at the first look once it was saved and the setup is complete", () => {
    expect(firstDayStep({ ...state, flow: flow({ step: "first-look" }) })).toBe("first-look");
    expect(firstDayStep({ ...state, setup: { ...state.setup!, agentId: null }, flow: flow({ step: "first-look" }) })).toBe("personalise");
    const look = renderToStaticMarkup(<FirstDay state={{ ...state, flow: flow({ step: "first-look" }) }} username="robin@example.com" mode="takeover" onFinished={noop} />);
    expect(look).toMatch(/data-first-day-step="first-look"[^]*<h1[^>]*tabindex="-1"[^>]*>Robin-Agent already had a look around/);
    expect(look).toContain("Start chatting with Robin-Agent");
    // Connect your apps still opens at step 2, whatever step was saved.
    const connect = renderToStaticMarkup(<FirstDay state={{ ...state, flow: flow({ step: "first-look" }) }} username="robin@example.com" mode="layer" startAt="connect" onFinished={noop} onClose={noop} />);
    expect(connect).toContain("Plug Robin-Agent into your world");
  });
  it("opens at the saved step, or at connect for Connect your apps", () => {
    const saved = renderToStaticMarkup(<FirstDay state={state} username="robin@example.com" mode="layer" onFinished={noop} onClose={noop} />);
    expect(saved).toContain("Make Robin-Agent yours");
    const connect = renderToStaticMarkup(<FirstDay state={state} username="robin@example.com" mode="layer" startAt="connect" onFinished={noop} onClose={noop} />);
    expect(connect).toContain("Plug Robin-Agent into your world");
    // Without an agent there is nothing to connect to yet.
    const none = renderToStaticMarkup(<FirstDay state={{ ...state, setup: null }} username="robin@example.com" mode="layer" startAt="connect" onFinished={noop} onClose={noop} />);
    expect(none).not.toContain("Plug ");
  });
});

describe("backdrop", () => {
  it("follows the look on step 1 and the saved colour after it", () => {
    expect(backdropColor("personalise", "violet", null)).toBe("#a98af5");
    expect(backdropColor("welcome", null, null)).toBe("#91d767"); // puff + lime when nothing exists
    expect(backdropColor("personalise", null, { character: "moss", color: "coral" })).toBe("#ff7354"); // Back from step 2
    expect(backdropColor("connect", "violet", { character: "moss", color: null })).toBe("#59b6e8"); // mascot default
    expect(backdropColor("first-look", null, { character: "moss", color: "#ff4fa3" })).toBe("#ff4fa3");
  });
  it("draws one decorative layer with the agent glow", () => {
    const html = renderToStaticMarkup(<FirstDay state={state} username="robin@example.com" mode="takeover" onFinished={noop} />);
    expect(html).toMatch(/class="first-day-backdrop" aria-hidden="true"/);
    expect(html).toContain('data-glow="#a98af5"'); // fixture setup: moss + violet (its saved step opens on step 1)
  });
});

describe("welcome", () => {
  const fresh: OnboardingState = { ...state, setup: null, flow: flow({ eligible: true, offerFinish: false }) };
  it("greets only a new member's takeover before their agent exists", () => {
    expect(showsWelcome("takeover", fresh)).toBe(true);
    expect(showsWelcome("takeover", { ...fresh, setup: { ...state.setup!, agentId: null, channelId: null } })).toBe(true); // reservation
    expect(showsWelcome("takeover", state)).toBe(false);           // agent exists
    expect(showsWelcome("layer", fresh)).toBe(false);              // Finish setup
    expect(showsWelcome("takeover", fresh, "connect")).toBe(false);
  });
  it("says hello by name, or plainly without one", () => {
    expect(welcomeHeading("Manol")).toBe("Hello, Manol.");
    expect(welcomeHeading("")).toBe("Hello.");
  });
  it("moves on only through Let's begin", () => {
    const onBegin = vi.fn();
    const view = WelcomeView({ name: "Manol", onBegin });
    const begin = buttons(view).filter(button => text(button.props.children) === "Let's begin →");
    expect(begin).toHaveLength(1);
    begin[0].props.onClick?.();
    expect(onBegin).toHaveBeenCalledOnce();
  });
  it("hatches the agent only after Let's begin", () => {
    const look = initialLook("moss", "violet");
    const before = renderToStaticMarkup(<WelcomeView name="Manol" onBegin={noop} look={look} />);
    expect(before).not.toContain("first-day-hatch");
    const during = renderToStaticMarkup(<WelcomeView name="Manol" onBegin={noop} look={look} hatching />);
    expect(during).toContain("first-day-hatch");
    expect(during).toContain(`data-layout-id="${FIRST_DAY_PORTRAIT_ID}"`);
  });
  it("opens on the greeting, with its heading ready for focus", () => {
    const html = renderToStaticMarkup(<FirstDay state={fresh} username="manol@example.com" mode="takeover" onFinished={noop} />);
    expect(html).toContain('data-first-day-step="welcome"');
    expect(html).toMatch(/<h1 id="first-day-welcome-title" tabindex="-1">/);
    expect(html).toContain("Welcome to Nest.");
    expect(html).toContain("Let&#x27;s begin →");
    expect(html).not.toContain("Your agent is ready");
    const layerHtml = renderToStaticMarkup(<FirstDay state={fresh} username="manol@example.com" mode="layer" onFinished={noop} onClose={noop} />);
    expect(layerHtml).not.toContain("first-day-welcome");
  });
});
