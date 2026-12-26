import { ToastProvider } from "@rudehn/ui";
import type { GraphEdge, GraphNode, Operation, Properties } from "@strata/core";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReactFlowProvider } from "@xyflow/react";
import { StrictMode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { randomId } from "../../lib/randomId.ts";
import { createUi, EditorContext } from "../canvas/ui.ts";
import { createMemory } from "../layer.ts";
import { modelServer } from "../fakeModelServer.ts";
import { createEditorStore } from "../store.ts";
import type { EditorStore } from "../store.ts";
import { hiddenTypes } from "../hiddenTypes.ts";
import { PropertiesPanel } from "./PropertiesPanel.tsx";

const WEB = "00000000-0000-4000-8000-000000000001";
const API = "00000000-0000-4000-8000-000000000002";
const LEDGER = "00000000-0000-4000-8000-000000000003";
const CALLS = "00000000-0000-4000-8000-000000000004";

const node = (id: string, name: string, properties: Properties = {}): Operation => ({
  op: "addNode",
  node: {
    id, parentId: null, type: "service", name, description: "", properties, x: 0, y: 0, width: 184, height: 64,
  } satisfies GraphNode,
});
const edge = (id: string, sourceId: string, targetId: string, name: string): Operation => ({
  op: "addEdge",
  edge: { id, sourceId, targetId, type: "", name, color: null, pattern: null, properties: {} } satisfies GraphEdge,
});

let server: ReturnType<typeof modelServer>;
let tab: ReturnType<ReturnType<typeof modelServer>["client"]>;
let store: EditorStore;

const change = (...operations: Operation[]) =>
  server.change({ batchId: randomId(), sessionId: randomId(), summary: "Elsewhere", operations });

/** Opens the panel on the model, with the node or edge selected. */
function show(
  select: { nodes?: string[]; edges?: string[] } = { nodes: [API] },
  strict = false,
  layer: string | null = null,
) {
  store = createEditorStore(server.document(), tab.api, () => {});
  store.getState().select({ nodes: new Set(select.nodes), edges: new Set(select.edges) });
  const ui = createUi();
  const Mode = strict ? StrictMode : "div";
  render(
    <Mode>
      <ToastProvider>
        <MemoryRouter>
          <ReactFlowProvider>
            <EditorContext value={{ store, ui, modelId: server.document().id, layer, memory: createMemory(), hidden: hiddenTypes(server.document().id) }}>
              <PropertiesPanel store={store} />
            </EditorContext>
          </ReactFlowProvider>
        </MemoryRouter>
      </ToastProvider>
    </Mode>,
  );
  return { user: userEvent.setup(), ui };
}

const pick = (...nodes: string[]) => act(() => store.getState().select({ nodes: new Set(nodes), edges: new Set() }));
const name = () => screen.getByRole("textbox", { name: "Name" });
const field = (label: string) => screen.getByRole("textbox", { name: label });
const stored = (id = API) => server.graph.nodes.get(id)!;
const sent = () => server.log.filter(({ summary }) => summary !== "Elsewhere");
/** Reads the model again, as on return to the tab. */
const refresh = () => act(() => store.getState().refresh());

beforeEach(() => {
  server = modelServer();
  change(node(WEB, "Web"), node(API, "API"), node(LEDGER, "Ledger"), edge(CALLS, WEB, API, "calls"));
  tab = server.client();
});

afterEach(() => store.dispose());

describe("a node", () => {
  const typeOptions = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole("combobox", { name: "Type" }));
    return screen.queryAllByRole("option").map((option) => option.textContent);
  };
  const typed = (id: string, type: string): Operation => ({ op: "updateNode", id, set: { type } });

  it("suggests no type in a model whose nodes have none", async () => {
    change(typed(WEB, ""), typed(API, ""), typed(LEDGER, ""));
    const { user } = show();

    expect(await typeOptions(user)).toEqual([]);
  });

  it("suggests the types of the model's nodes, and none of its connections'", async () => {
    change(typed(WEB, "router"), typed(API, ""), typed(LEDGER, ""), {
      op: "updateEdge",
      id: CALLS,
      set: { type: "cable" },
    });
    const { user } = show();

    expect(await typeOptions(user)).toEqual(["router"]);
  });

  it.each([
    ["  appliance ", "appliance"],
    ["   ", ""],
  ])("saves the type typed as %j as %j", async (text, saved) => {
    const { user } = show();
    await user.clear(screen.getByRole("combobox", { name: "Type" }));
    await user.type(screen.getByRole("combobox", { name: "Type" }), `${text}{Enter}`);

    expect(stored().type).toBe(saved);
  });

  it("trims a connection's type too", async () => {
    const { user } = show({ edges: [CALLS] });
    await user.type(screen.getByRole("combobox", { name: "Type" }), " cable {Enter}");

    expect(server.graph.edges.get(CALLS)!.type).toBe("cable");
  });

  it("shows its name, type, description and connections, with parallel ones each listed", () => {
    change(edge(randomId(), API, LEDGER, "writes"), edge(randomId(), API, LEDGER, "reads"));
    show();

    expect(screen.getByRole("complementary", { name: "Node" })).toBeInTheDocument();
    expect(name()).toHaveValue("API");
    expect(screen.getByRole("combobox", { name: "Type" })).toHaveValue("service");
    expect(field("Description")).toHaveValue("");
    const list = screen.getByRole("list", { name: "Connections" });
    expect(within(list).getAllByRole("button", { name: /^(From|To)/ }).map((item) => item.getAttribute("aria-label"))).toEqual([
      "From Web, at the top: calls",
      "To Ledger, at the top: reads",
      "To Ledger, at the top: writes",
    ]);
  });

  it("orders connections and suggested types as other lists do, with numbers in names as numbers", async () => {
    change(
      { op: "updateNode", id: WEB, set: { name: "Disk 10", type: "disk 10" } },
      { op: "updateNode", id: LEDGER, set: { name: "Disk 2", type: "disk 2" } },
      edge(randomId(), LEDGER, API, "port 10"),
      edge(randomId(), LEDGER, API, "port 2"),
    );
    const { user } = show();

    const list = screen.getByRole("list", { name: "Connections" });
    expect(within(list).getAllByRole("button", { name: /^(From|To)/ }).map((item) => item.getAttribute("aria-label"))).toEqual([
      "From Disk 2, at the top: port 2",
      "From Disk 2, at the top: port 10",
      "From Disk 10, at the top: calls",
    ]);
    expect(await typeOptions(user)).toEqual(["disk 2", "disk 10", "service"]);
  });

  it("has a second button on a row, which says which connection it shows", () => {
    show();

    expect(
      screen.getByRole("button", { name: "Show the connection from Web, at the top, to API: calls" }),
    ).toBeInTheDocument();
  });

  it("selects the other end of a connection that is chosen", async () => {
    const { user } = show();

    await user.click(screen.getByRole("button", { name: "From Web, at the top: calls" }));

    expect([...store.getState().selection.nodes]).toEqual([WEB]);
    expect(name()).toHaveValue("Web");
  });

  it("saves a name on Enter, and on leaving the field", async () => {
    const { user } = show();

    await user.clear(name());
    await user.type(name(), "Gateway{Enter}");
    await waitFor(() => expect(stored().name).toBe("Gateway"));
    await user.type(name(), " 2");
    await user.tab();
    await waitFor(() => expect(stored().name).toBe("Gateway 2"));
    expect(sent()).toHaveLength(2);
  });

  it("saves after a pause without moving the cursor, and undoes the whole visit in one step", async () => {
    const { user } = show();
    const description = field("Description") as HTMLTextAreaElement;

    await user.type(description, "Public");
    description.setSelectionRange(2, 2);
    await waitFor(() => expect(stored().description).toBe("Public"), { timeout: 2000 });
    expect(description).toHaveFocus();
    expect(description.selectionStart).toBe(2);
    await user.type(description, " API", { initialSelectionStart: 6, initialSelectionEnd: 6 });
    await user.tab();
    await waitFor(() => expect(stored().description).toBe("Public API"));

    await act(() => store.getState().undo());
    expect(stored().description).toBe("");
    expect(description).toHaveValue("");
  });

  it("saves to the node the text was typed for when another is selected", async () => {
    const { user } = show({ nodes: [API] }, true);

    await user.type(name(), " 1");
    pick(LEDGER);

    await waitFor(() => expect(stored().name).toBe("API 1"));
    expect(stored(LEDGER).name).toBe("Ledger");
    expect(name()).toHaveValue("Ledger");
  });

  it("keeps what is being typed when the same thing is changed elsewhere", async () => {
    const { user } = show();

    await user.type(name(), " two");
    change({ op: "updateNode", id: API, set: { name: "Theirs" } });
    await refresh();

    expect(name()).toHaveValue("API two");
  });

  it("takes a value changed elsewhere once its field is not being edited", async () => {
    const { user } = show();

    await user.type(name(), "!{Enter}");
    await waitFor(() => expect(stored().name).toBe("API!"));
    change({ op: "updateNode", id: API, set: { name: "Theirs" } });
    await refresh();
    expect(name()).toHaveValue("API!");
    await user.tab();

    expect(name()).toHaveValue("Theirs");
    expect(stored().name).toBe("Theirs");
  });

  it("does not put back an old value on leaving a field nothing was typed in", async () => {
    const { user } = show();

    await user.click(name());
    change({ op: "updateNode", id: API, set: { name: "Theirs" } });
    await refresh();
    await user.tab();

    expect(name()).toHaveValue("Theirs");
    expect(sent()).toHaveLength(0);
  });

  it("says so when what was being typed in has been deleted elsewhere", async () => {
    const { user } = show();

    await user.type(name(), " two");
    change({ op: "removeNode", id: API });
    await refresh();

    expect(await screen.findByText(/has been deleted/)).toBeInTheDocument();
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
  });

  it("commits what is typed before the page is let go", async () => {
    const { user } = show();
    // An edit on its way, so that the store's own flush is already listening.
    await user.type(field("Description"), "First");
    tab.offline = true;
    await user.tab();
    await user.type(name(), " closing");
    tab.offline = false;
    tab.keepaliveInOrder = true;

    fireEvent(window, new Event("pagehide"));

    expect(stored().name).toBe("API closing");
  });

  it("commits what is typed before the page is let go, though nothing else was unsaved", async () => {
    const { user } = show();
    await user.type(name(), " closing");
    tab.keepaliveInOrder = true;

    fireEvent(window, new Event("pagehide"));

    expect(tab.sent.some(({ keepalive }) => keepalive)).toBe(true);
    expect(stored().name).toBe("API closing");
  });

  it("takes a new type that was typed", async () => {
    const { user } = show();
    const type = screen.getByRole("combobox", { name: "Type" });

    await user.clear(type);
    await user.type(type, "cache{Enter}");

    await waitFor(() => expect(stored().type).toBe("cache"));
  });
});

describe("connections from inside", () => {
  const list = () => screen.getByRole("list", { name: "From inside" });
  const labels = () => within(list()).getAllByRole("button", { name: /^From/ }).map((row) => row.getAttribute("aria-label"));
  const put = (id: string, name: string, parentId: string): Operation => ({
    op: "addNode",
    node: { id, parentId, type: "", name, description: "", properties: {}, x: 0, y: 0, width: 184, height: 64 },
  });
  const [DOCK, APP, STORE] = [randomId(), randomId(), randomId()];

  /** In API an App, and a Dock that has a Store. */
  beforeEach(() => change(put(DOCK, "Dock", API), put(APP, "App", API), put(STORE, "Store", DOCK)));

  it("lists those of what is inside, below the node's own, incoming first and then by name", () => {
    change(
      edge(randomId(), STORE, LEDGER, "port 10"),
      edge(randomId(), STORE, LEDGER, "port 2"),
      edge(randomId(), APP, WEB, ""),
      edge(randomId(), LEDGER, STORE, "dumps"),
      edge(randomId(), WEB, APP, "browses"),
      edge(randomId(), APP, STORE, "kept within"),
    );
    show();

    expect(labels()).toEqual([
      "From Web, at the top, to App: browses",
      "From Ledger, at the top, to Store, in Dock: dumps",
      "From App to Web, at the top",
      "From Store, in Dock, to Ledger, at the top: port 2",
      "From Store, in Dock, to Ledger, at the top: port 10",
    ]);
    const lists = screen.getAllByRole("list").map((each) => each.getAttribute("aria-label"));
    expect(lists.indexOf("From inside")).toBe(lists.indexOf("Connections") + 1);
    expect(screen.getByRole("heading", { name: "From inside" })).toBeInTheDocument();
  });

  it("says where a deep end is below the node listed, not from the top", () => {
    const deeper = randomId();
    change(put(deeper, "Table", STORE), edge(randomId(), deeper, WEB, "rows"));
    show();

    const row = within(list()).getByRole("button", { name: "From Table, in Dock / Store, to Web, at the top: rows" });
    expect(row).toHaveTextContent("Table, in Dock / Store, to Web, at the top rows");
  });

  it("says nothing of where for what is directly inside", () => {
    change(edge(randomId(), APP, WEB, ""));
    show();

    expect(within(list()).getByRole("button", { name: /^From/ })).toHaveTextContent(/^App to Web, at the top$/);
  });

  it("is not there with nothing to list", () => {
    show();

    expect(screen.queryByRole("list", { name: "From inside" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "From inside" })).not.toBeInTheDocument();
  });

  it("says where an end is by the names its containers have now", async () => {
    change(edge(randomId(), STORE, WEB, ""));
    show();

    change({ op: "updateNode", id: DOCK, set: { name: "Shelf" } });
    await refresh();

    expect(labels()).toEqual(["From Store, in Shelf, to Web, at the top"]);
  });

  it("lists other connections once a container is moved out", async () => {
    change(edge(randomId(), STORE, APP, "keeps"), edge(randomId(), STORE, WEB, "sends"));
    show();
    expect(labels()).toEqual(["From Store, in Dock, to Web, at the top: sends"]);

    change({ op: "updateNode", id: DOCK, set: { parentId: null } });
    await refresh();

    // What stayed within now has an end outside, and what left altogether is no business of this node's.
    expect(labels()).toEqual(["From Store, in Dock, to App: keeps"]);
  });

  it("is kept up to date", async () => {
    show();

    change(edge(randomId(), APP, WEB, "late"));
    await refresh();

    expect(labels()).toEqual(["From App to Web, at the top: late"]);
  });

  it("shows the type of the connection chosen again", async () => {
    const id = randomId();
    change(edge(id, APP, WEB, "browses"), { op: "updateEdge", id, set: { type: "cable" } });
    hiddenTypes(server.document().id).getState().hide("cable");
    const { user } = show();

    await user.click(within(list()).getByRole("button", { name: "From App to Web, at the top: browses (cable)" }));

    expect(hiddenTypes(server.document().id).getState().types.has("cable")).toBe(false);
  });

  /** As many connections from App to Web as asked for, named so that they are listed in order. */
  const many = (count: number) =>
    change(...Array.from({ length: count }, (_, i) => edge(randomId(), APP, WEB, `link ${i + 1}`)));

  it("lists 50 with no button", () => {
    many(50);
    show();

    expect(labels()).toHaveLength(50);
    expect(screen.queryByRole("button", { name: /^Show all/ })).not.toBeInTheDocument();
  });

  it("lists 50 of more until asked for all, and then goes to the first of the others", async () => {
    many(53);
    const { user } = show();
    expect(labels()).toHaveLength(50);

    await user.click(screen.getByRole("button", { name: "Show all 53" }));

    expect(labels()).toHaveLength(53);
    expect(screen.getByRole("button", { name: "From App to Web, at the top: link 51" })).toHaveFocus();
    expect(screen.queryByRole("button", { name: /^Show all/ })).not.toBeInTheDocument();
  });

  it("starts at 50 again for another node", async () => {
    many(51);
    change(put(randomId(), "Disk", LEDGER));
    const disk = [...server.graph.nodes.values()].find((each) => each.name === "Disk")!;
    change(...Array.from({ length: 51 }, () => edge(randomId(), disk.id, WEB, "")));
    const { user } = show();
    await user.click(screen.getByRole("button", { name: "Show all 51" }));

    pick(LEDGER);

    expect(labels()).toHaveLength(50);
    expect(screen.getByRole("button", { name: "Show all 51" })).toBeInTheDocument();
  });

  it("is shown for the open node too", () => {
    change(edge(randomId(), APP, WEB, ""));
    const { ui } = show({}, false, API);

    act(() => ui.setState({ details: true }));

    expect(labels()).toEqual(["From App to Web, at the top"]);
  });
});

describe("a row that goes while it has the focus", () => {
  const row = (name: string) => screen.getByRole("button", { name });
  const remove = async (name: string) => {
    const gone = [...server.graph.edges.values()].find((each) => each.name === name)!;
    change({ op: "removeEdge", id: gone.id });
    await refresh();
  };
  const toLedger = (...names: string[]) => change(...names.map((name) => edge(randomId(), API, LEDGER, name)));

  it("leaves it to the row after, and at the end to the row before", async () => {
    toLedger("a", "b", "c");
    show();
    act(() => row("To Ledger, at the top: a").focus());

    await remove("a");
    await waitFor(() => expect(row("To Ledger, at the top: b")).toHaveFocus());

    act(() => row("To Ledger, at the top: c").focus());
    await remove("c");
    await waitFor(() => expect(row("To Ledger, at the top: b")).toHaveFocus());
  });

  it("leaves it to the panel's close button when none is left", async () => {
    show();
    act(() => row("From Web, at the top: calls").focus());

    await remove("calls");

    await waitFor(() => expect(row("Close")).toHaveFocus());
  });

  it("leaves it to the row before the button for the rest, when that goes", async () => {
    const app = randomId();
    change(
      {
        op: "addNode",
        node: { id: app, parentId: API, type: "", name: "App", description: "", properties: {}, x: 0, y: 0, width: 184, height: 64 },
      },
      ...Array.from({ length: 51 }, (_, i) => edge(randomId(), app, WEB, `link ${i + 1}`)),
    );
    show();
    act(() => row("Show all 51").focus());

    await remove("link 1");

    await waitFor(() => expect(row("From App to Web, at the top: link 50")).toHaveFocus());
  });

  it("does not take the focus from where it has been put since", async () => {
    toLedger("a", "b");
    show();
    act(() => row("To Ledger, at the top: a").focus());
    act(() => name().focus());

    await remove("a");

    expect(name()).toHaveFocus();
  });

  it("does not take a focus that was let go of", async () => {
    toLedger("a", "b");
    show();
    act(() => row("To Ledger, at the top: a").focus());
    // The hook looks again a moment after a blur, to tell it from a removal.
    await act(async () => {
      row("To Ledger, at the top: a").blur();
      await Promise.resolve();
    });

    await remove("a");

    expect(document.body).toHaveFocus();
  });
});

describe("properties", () => {
  const valueOf = (key: string) => stored().properties[key];

  async function add(user: ReturnType<typeof userEvent.setup>, key: string) {
    await user.click(screen.getByRole("button", { name: "Add property" }));
    await user.type(screen.getByRole("combobox", { name: "New property name" }), `${key}{Enter}`);
  }

  async function kindOf(user: ReturnType<typeof userEvent.setup>, key: string, from: string, to: string) {
    await user.click(screen.getByRole("button", { name: `Kind of ${key}: ${from}` }));
    await user.click(await screen.findByRole("menuitemradio", { name: to }));
  }

  it("adds one as text, ready for its value", async () => {
    const { user } = show();

    await add(user, "owner");

    expect(field("owner")).toHaveFocus();
    await user.type(field("owner"), "payments team{Enter}");
    await waitFor(() => expect(valueOf("owner")).toEqual({ kind: "text", value: "payments team" }));
  });

  it.each([
    ["number", "3", 3],
    ["date", "2026-05-01", "2026-05-01"],
    ["link", "https://example.com/run", "https://example.com/run"],
  ])("adds and edits a %s", async (kind, text, value) => {
    const { user } = show();
    await add(user, "thing");

    await kindOf(user, "thing", "text", kind);
    await user.type(field("thing"), `${text}{Enter}`);

    await waitFor(() => expect(valueOf("thing")).toEqual({ kind, value }));
  });

  it("adds and edits a yes or no", async () => {
    const { user } = show();
    await add(user, "public");

    await kindOf(user, "public", "text", "yes/no");
    const choice = screen.getByRole("group", { name: "public" });
    await user.click(within(choice).getByRole("button", { name: "No" }));
    await waitFor(() => expect(valueOf("public")).toEqual({ kind: "boolean", value: false }));
    await user.click(within(choice).getByRole("button", { name: "Yes" }));
    await waitFor(() => expect(valueOf("public")).toEqual({ kind: "boolean", value: true }));
  });

  it("lists them by name, renames one as one change, and removes it", async () => {
    change({
      op: "updateNode",
      id: API,
      properties: { team: { kind: "text", value: "core" }, engine: { kind: "text", value: "go" } },
    });
    const { user } = show();
    const keys = () => screen.getAllByRole("textbox", { name: /^Name of property / }).map((key) => (key as HTMLTextAreaElement).value);
    expect(keys()).toEqual(["engine", "team"]);

    await user.clear(field("Name of property engine"));
    await user.type(field("Name of property engine"), "zz language");
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(sent()).toHaveLength(0);
    await user.tab();

    await waitFor(() => expect(valueOf("zz language")).toEqual({ kind: "text", value: "go" }));
    expect(valueOf("engine")).toBeUndefined();
    expect(sent()).toHaveLength(1);
    // It stays where it was while the list is being worked in.
    expect(keys()).toEqual(["zz language", "team"]);
    await user.click(field("Description"));
    expect(keys()).toEqual(["team", "zz language"]);

    await user.click(screen.getByRole("button", { name: "Remove team" }));
    await waitFor(() => expect(valueOf("team")).toBeUndefined());
    expect(keys()).toEqual(["zz language"]);
  });

  it("refuses a name already in use, beside the field", async () => {
    change({
      op: "updateNode",
      id: API,
      properties: { team: { kind: "text", value: "core" }, engine: { kind: "text", value: "go" } },
    });
    const { user } = show();

    await user.clear(field("Name of property engine"));
    await user.type(field("Name of property engine"), "team{Enter}");

    expect(screen.getByRole("alert")).toHaveTextContent("already has a property called team");
    expect(sent()).toHaveLength(0);
  });

  const many = (n: number): Properties =>
    Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, { kind: "text", value: "" }]));

  it("opens no field for a 101st name when the 100th is taken up by Add property", async () => {
    change({ op: "updateNode", id: API, properties: many(99) });
    const { user } = show();
    await user.click(screen.getByRole("button", { name: "Add property" }));
    await user.type(screen.getByRole("combobox", { name: "New property name" }), "last");

    await user.click(screen.getByRole("button", { name: "Add property" }));

    await waitFor(() => expect(Object.keys(stored().properties)).toHaveLength(100));
    await waitFor(() => expect(screen.queryByRole("combobox", { name: "New property name" })).toBeNull());
    expect(screen.getByText("A thing can hold 100 properties.")).toBeInTheDocument();
  });

  it("says plainly that there is no room, when the last one was taken while a name was typed", async () => {
    change({ op: "updateNode", id: API, properties: many(99) });
    const { user } = show();
    await user.click(screen.getByRole("button", { name: "Add property" }));
    change({ op: "updateNode", id: API, properties: { theirs: { kind: "text", value: "" } } });
    await refresh();

    await user.type(screen.getByRole("combobox", { name: "New property name" }), "mine{Enter}");

    expect(screen.getByRole("alert")).toHaveTextContent(/^A thing can hold 100 properties\.$/);
  });

  const newName = () => screen.getByRole("combobox", { name: "New property name" });
  const complaint = (input: HTMLElement) =>
    document.getElementById(input.getAttribute("aria-describedby") ?? "none")?.textContent;

  it.each([
    ["team", "already has a property called team"],
    ["x".repeat(101), "at most 100"],
    ["__proto__", "cannot be named"],
  ])("keeps a refused new name %s with its reason, on Enter and on leaving", async (typed, reason) => {
    change({ op: "updateNode", id: API, properties: { team: { kind: "text", value: "core" } } });
    const { user } = show();

    await user.click(screen.getByRole("button", { name: "Add property" }));
    await user.type(newName(), `${typed}{Enter}`);

    expect(newName()).toHaveValue(typed);
    expect(complaint(newName())).toContain(reason);
    await user.click(field("Description"));
    expect(newName()).toHaveValue(typed);
    expect(complaint(newName())).toContain(reason);
    expect(sent()).toHaveLength(0);
  });

  it.each(["value", "name"])("leaves the focus where it was clicked when a new name is left for a %s", async (target) => {
    change({ op: "updateNode", id: API, properties: { z: { kind: "text", value: "" } } });
    const { user } = show();
    await user.click(screen.getByRole("button", { name: "Add property" }));
    await user.type(newName(), "owner");
    const clicked = target === "value" ? field("z") : name();

    await user.click(clicked);
    expect(clicked).toHaveFocus();
    await user.keyboard("hello{Enter}");

    await waitFor(() => expect(target === "value" ? valueOf("z")?.value : stored().name).toContain("hello"));
    expect(valueOf("owner")).toEqual({ kind: "text", value: "" });
  });

  it("converts what is in the field, not what was last saved", async () => {
    change({ op: "updateNode", id: API, properties: { replicas: { kind: "number", value: 2 } } });
    const { user } = show();
    await user.clear(field("replicas"));
    await user.type(field("replicas"), "12 apples");

    await kindOf(user, "replicas", "number", "text");

    await waitFor(() => expect(valueOf("replicas")).toEqual({ kind: "text", value: "12 apples" }));
    expect(field("replicas")).toHaveValue("12 apples");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each(["02134", "1.10"])("asks rather than drop characters from %s in making it a number", async (text) => {
    change({ op: "updateNode", id: API, properties: { code: { kind: "text", value: text } } });
    const { user } = show();

    await kindOf(user, "code", "text", "number");

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(field("code")).toHaveValue(text);
    expect(sent()).toHaveLength(0);
  });

  it.each(["number", "date", "link", "yes/no"])("shows no error for a new property made a %s", async (kind) => {
    const { user } = show();
    await add(user, "thing");

    await kindOf(user, "thing", "text", kind);

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("removes a property with invalid text in it without a word", async () => {
    change({ op: "updateNode", id: API, properties: { replicas: { kind: "number", value: 2 } } });
    const { user } = show();
    await user.type(field("replicas"), "x");

    await user.click(screen.getByRole("button", { name: "Remove replicas" }));

    await waitFor(() => expect(valueOf("replicas")).toBeUndefined());
    expect(screen.queryByText(/was not saved/)).not.toBeInTheDocument();
  });

  it("trims a new name in renaming, as in adding", async () => {
    change({ op: "updateNode", id: API, properties: { team: { kind: "text", value: "core" } } });
    const { user } = show();

    await user.clear(field("Name of property team"));
    await user.type(field("Name of property team"), "  squad  {Enter}");

    await waitFor(() => expect(Object.keys(stored().properties)).toEqual(["squad"]));
  });

  it("adds a name still being typed when the page is let go", async () => {
    const { user } = show();
    await user.click(screen.getByRole("button", { name: "Add property" }));
    await user.type(newName(), "owner");
    tab.keepaliveInOrder = true;
    const leaving = new Event("beforeunload", { cancelable: true });

    fireEvent(window, leaving);
    expect(leaving.defaultPrevented).toBe(true);
    fireEvent(window, new Event("pagehide"));

    expect(valueOf("owner")).toEqual({ kind: "text", value: "" });
  });

  const warnsOnClosing = () => {
    const leaving = new Event("beforeunload", { cancelable: true });
    fireEvent(window, leaving);
    return leaving.defaultPrevented;
  };

  it("does not warn about a new name typed and taken out again", async () => {
    const { user } = show();
    await user.click(screen.getByRole("button", { name: "Add property" }));

    await user.type(newName(), "o{Backspace}");

    expect(warnsOnClosing()).toBe(false);
  });

  it("does not warn about a type changed and changed back", async () => {
    const { user } = show();

    await user.type(screen.getByRole("combobox", { name: "Type" }), "s{Backspace}");

    expect(warnsOnClosing()).toBe(false);
  });

  it("starts another name field when Add property is clicked with one still open", async () => {
    const { user } = show();
    await user.click(screen.getByRole("button", { name: "Add property" }));
    await user.type(newName(), "one");

    await user.click(screen.getByRole("button", { name: "Add property" }));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(newName()).toHaveFocus();
    expect(newName()).toHaveValue("");
    await user.keyboard("two{Enter}");
    await waitFor(() => expect(Object.keys(stored().properties).sort()).toEqual(["one", "two"]));
  });

  it("warns before the page closes on anything typed and not saved", async () => {
    const { user } = show();
    await user.type(name(), "!");
    const leaving = new Event("beforeunload", { cancelable: true });

    fireEvent(window, leaving);

    expect(leaving.defaultPrevented).toBe(true);
  });

  it("shows why an invalid value is not saved", async () => {
    change({ op: "updateNode", id: API, properties: { runbook: { kind: "link", value: "https://example.com/" } } });
    const { user } = show();

    await user.clear(field("runbook"));
    await user.type(field("runbook"), "javascript:alert(1)");
    await user.tab();

    expect(screen.getByRole("alert")).toHaveTextContent(/http/);
    expect(field("runbook")).toHaveValue("javascript:alert(1)");
    expect(valueOf("runbook")).toEqual({ kind: "link", value: "https://example.com/" });
    expect(sent()).toHaveLength(0);
  });

  it("says what was lost when an invalid value is left for another node", async () => {
    change({ op: "updateNode", id: API, properties: { replicas: { kind: "number", value: 2 } } });
    const { user } = show();

    await user.type(field("replicas"), "x");
    pick(WEB);

    expect(await screen.findByText(/replicas of API was not saved/i)).toBeInTheDocument();
    expect(valueOf("replicas")).toEqual({ kind: "number", value: 2 });
  });

  it("opens a saved link in a new tab that cannot reach this one", () => {
    change({ op: "updateNode", id: API, properties: { runbook: { kind: "link", value: "https://example.com/" } } });
    show();

    const link = screen.getByRole("link", { name: "Open runbook" });
    expect(link).toHaveAttribute("href", "https://example.com/");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("converts a number to text", async () => {
    change({ op: "updateNode", id: API, properties: { replicas: { kind: "number", value: 2 } } });
    const { user } = show();

    await kindOf(user, "replicas", "number", "text");

    await waitFor(() => expect(valueOf("replicas")).toEqual({ kind: "text", value: "2" }));
  });

  it("asks for a new value when text is not a number, instead of guessing", async () => {
    change({ op: "updateNode", id: API, properties: { replicas: { kind: "text", value: "a few" } } });
    const { user } = show();

    await kindOf(user, "replicas", "text", "number");

    expect(screen.getByRole("alert")).toHaveTextContent("not a number");
    expect(field("replicas")).toHaveValue("a few");
    expect(sent()).toHaveLength(0);
    await user.clear(field("replicas"));
    await user.type(field("replicas"), "3{Enter}");
    await waitFor(() => expect(valueOf("replicas")).toEqual({ kind: "number", value: 3 }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("offers the names used on things of the same type, with their kind", async () => {
    change({ op: "updateNode", id: WEB, properties: { replicas: { kind: "number", value: 2 } } });
    const { user } = show();

    await user.click(screen.getByRole("button", { name: "Add property" }));
    await user.click(await screen.findByRole("option", { name: /^replicas/ }));

    expect(screen.getByRole("button", { name: "Kind of replicas: number" })).toBeInTheDocument();
    expect(sent()).toHaveLength(0);
    await user.type(field("replicas"), "4{Enter}");
    await waitFor(() => expect(valueOf("replicas")).toEqual({ kind: "number", value: 4 }));
  });
});

describe("a connection", () => {
  it("shows its name, type, ends and properties, and saves a name", async () => {
    const { user } = show({ edges: [CALLS] });

    expect(screen.getByRole("complementary", { name: "Web to API" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "From: Web" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "To: API" })).toBeInTheDocument();
    await user.type(name(), " often{Enter}");
    await waitFor(() => expect(server.graph.edges.get(CALLS)?.name).toBe("calls often"));
  });
});

describe("several things", () => {
  it("says how many, and offers to delete them", () => {
    show({ nodes: [WEB, API], edges: [CALLS] });

    expect(screen.getByText("2 nodes and 1 connection")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });
});

describe("nothing selected", () => {
  it("shows the model's name and description only when asked for", async () => {
    const { user, ui } = show({});
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();

    act(() => ui.setState({ details: true }));
    await user.clear(name());
    await user.tab();
    expect(screen.getByRole("alert")).toHaveTextContent("Give the model a name.");
    await user.type(name(), "Store");
    await user.type(field("Description"), "All of it");
    await user.tab();

    await waitFor(() => expect(server.graph.description).toBe("All of it"));
    expect(server.graph.name).toBe("Store");
  });
});
