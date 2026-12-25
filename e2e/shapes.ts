// Made-up models of the shapes the clear-lines design names, none of which any rule knows anything about.
import type { Operation } from "@strata/core";

const WIDE = 256;
const HIGH = 128;

export interface Shape {
  name: string;
  operations: Operation[];
  /** The layers to look at, by the name of the node each is inside; null is the top. */
  layers: (string | null)[];
}

/** Gathers the nodes and connections of one model, each node known by a short key. */
function builder(name: string) {
  const operations: Operation[] = [];
  const ids = new Map<string, string>();
  let made = 0;
  const id = () => `00000000-0000-4000-a000-${(made += 1).toString(16).padStart(12, "0")}`;
  return {
    /** Placed by column and row of a grid with room between the cards. */
    node(key: string, column: number, row: number, fields: { name?: string; type?: string; inside?: string } = {}) {
      ids.set(key, id());
      operations.push({
        op: "addNode",
        node: {
          id: ids.get(key)!,
          parentId: fields.inside === undefined ? null : ids.get(fields.inside)!,
          type: fields.type ?? "",
          name: fields.name ?? key,
          description: "",
          properties: {},
          x: Math.round(column * WIDE),
          y: Math.round(row * HIGH),
          width: 184,
          height: 64,
        },
      });
    },
    edge(source: string, target: string, name = "", type = "") {
      const ends = { sourceId: ids.get(source)!, targetId: ids.get(target)! };
      operations.push({ op: "addEdge", edge: { id: id(), ...ends, type, name, color: null, pattern: null, properties: {} } });
    },
    idOf: (key: string) => ids.get(key)!,
    shape: (...layers: (string | null)[]): Shape & { idOf: (key: string) => string } => ({
      name,
      operations,
      layers,
      idOf: (key) => ids.get(key)!,
    }),
  };
}

/** Services in three groups, with stores and queues beside them, and connections of many types. */
function software() {
  const model = builder("Software system");
  model.node("Clients", 0, 1, { type: "team" });
  model.node("Storefront", 1.5, 0, { type: "domain" });
  model.node("Payments", 1.5, 2, { type: "domain" });
  model.node("Warehouse", 3, 1, { type: "domain" });
  model.node("Event bus", 3, 3, { type: "queue" });
  model.node("Data lake", 4.5, 2, { type: "store" });
  model.node("Monitoring", 4.5, 0, { type: "tool" });
  const parts: [string, string[]][] = [
    ["Storefront", ["Web app", "Mobile API", "Catalog", "Search index", "Session cache"]],
    ["Payments", ["Checkout", "Ledger", "Fraud check", "Invoice job"]],
    ["Warehouse", ["Stock API", "Picking", "Stock store", "Label printer"]],
  ];
  for (const [group, names] of parts) {
    names.forEach((name, n) => model.node(name, (n % 3) * 1.25, Math.floor(n / 3) * 1.5, { inside: group, type: "service" }));
  }
  const links: [string, string, string, string][] = [
    ["Clients", "Web app", "browses", "https"],
    ["Clients", "Mobile API", "calls", "https"],
    ["Web app", "Catalog", "lists", "http"],
    ["Mobile API", "Catalog", "lists", "http"],
    ["Catalog", "Search index", "indexes", "batch"],
    ["Web app", "Session cache", "keeps sessions", "cache"],
    ["Web app", "Checkout", "pays with", "http"],
    ["Checkout", "Fraud check", "asks", "grpc"],
    ["Checkout", "Ledger", "writes", "sql"],
    ["Ledger", "Invoice job", "feeds", "batch"],
    ["Checkout", "Event bus", "order placed", "events"],
    ["Event bus", "Picking", "order placed", "events"],
    ["Picking", "Stock store", "reads and writes", "sql"],
    ["Stock API", "Stock store", "reads", "sql"],
    ["Catalog", "Stock API", "asks stock", "http"],
    ["Picking", "Label printer", "prints", "file"],
    ["Event bus", "Data lake", "copies", "batch"],
    ["Storefront", "Monitoring", "metrics", "metrics"],
    ["Payments", "Monitoring", "metrics", "metrics"],
    ["Warehouse", "Monitoring", "metrics", "metrics"],
    ["Invoice job", "Clients", "mails invoices", "mail"],
  ];
  for (const link of links) model.edge(...link);
  return model.shape(null, "Storefront", "Payments");
}

/** Forty people, each joined to the one they report to. */
function organization() {
  const model = builder("Organization");
  model.node("Director", 6, 0);
  ["Design", "Delivery", "Support"].forEach((area, a) => {
    model.node(area, a * 4.5 + 1.5, 1.5);
    model.edge("Director", area, "leads");
    for (let team = 0; team < 3; team += 1) {
      const lead = `${area} team ${team + 1}`;
      model.node(lead, a * 4.5 + team * 1.5, 3);
      model.edge(area, lead);
      for (let person = 0; person < 3; person += 1) {
        const name = `${area} ${team * 3 + person + 1}`;
        model.node(name, a * 4.5 + team * 1.5, 4.25 + person);
        model.edge(lead, name);
      }
    }
  });
  return model.shape(null);
}

/** Sixty cards side by side with more than twice as many connections between them, and no layers. */
function dense() {
  const model = builder("Dense graph");
  const names: string[] = [];
  for (let n = 0; n < 60; n += 1) {
    names.push(`Node ${n + 1}`);
    model.node(names[n]!, n % 8, Math.floor(n / 8));
  }
  for (let n = 0; n < 140; n += 1) {
    const from = (n * 7) % 60;
    const to = (from + (n % 3 === 0 ? 1 : n % 3 === 1 ? 8 : 11 + (n % 13))) % 60;
    model.edge(names[from]!, names[to]!, n % 2 === 0 ? ["uses", "calls", "waits for"][n % 3]! : "", ["a", "b", "c", ""][n % 4]);
  }
  return model.shape(null);
}

/** One node joined to two hundred others, and the same node inside a group, where they are all outside. */
function hub() {
  const model = builder("Hub and 200");
  model.node("Room", 7, 7);
  model.node("Hub", 0, 0, { inside: "Room" });
  let placed = 0;
  for (let n = 0; placed < 200; n += 1) {
    const [column, row] = [n % 15, Math.floor(n / 15)];
    if (column === 7 && row === 7) continue;
    placed += 1;
    model.node(`Client ${placed}`, column, row);
    model.edge(placed % 2 === 0 ? "Hub" : `Client ${placed}`, placed % 2 === 0 ? `Client ${placed}` : "Hub", "", placed % 3 === 0 ? "wired" : "");
  }
  return model.shape(null, "Room");
}

/** Seven levels, one inside the next, with connections that reach down into them. */
function nested() {
  const model = builder("Seven levels");
  const levels = ["Region", "Site", "Building", "Floor", "Room", "Cabinet", "Shelf"];
  levels.forEach((level, depth) => {
    const inside = depth === 0 ? undefined : levels[depth - 1];
    model.node(level, 1, 1, { inside });
    model.node(`${level} left`, 0, 0, { inside });
    model.node(`${level} right`, 2, 2, { inside });
    model.edge(`${level} left`, level, "feeds");
    model.edge(level, `${level} right`, "reports to");
  });
  model.edge("Region left", "Shelf", "reaches all the way down", "long");
  model.edge("Shelf right", "Region right", "comes all the way up", "long");
  return model.shape(null, "Region", "Building", "Cabinet");
}

/** Nothing has a name or a type. */
function unnamed() {
  const model = builder("No names or types");
  for (let n = 0; n < 16; n += 1) model.node(`${n}`, n % 4, Math.floor(n / 4) * 1.5, { name: "" });
  for (let n = 0; n < 6; n += 1) model.node(`in ${n}`, n % 3, Math.floor(n / 3) * 1.5, { name: "", inside: "5" });
  for (let n = 0; n < 15; n += 1) model.edge(`${n}`, `${n + 1}`);
  for (let n = 0; n < 6; n += 1) model.edge(`in ${n}`, `${(n * 3) % 16}`);
  model.edge("0", "10");
  model.edge("in 0", "in 4");
  return model.shape(null, "5");
}

/** A gateway with its ports, and what hangs on them by cable or without. */
function home() {
  const model = builder("Home network");
  model.node("Internet", 0, 1.5);
  model.node("Gateway", 1.5, 1.5, { type: "router" });
  model.node("Office", 3.5, 0, { type: "room" });
  model.node("Living room", 3.5, 1.5, { type: "room" });
  model.node("Cupboard", 3.5, 3, { type: "room" });
  ["WAN", "LAN 1", "LAN 2", "Wi-Fi"].forEach((port, n) => model.node(port, 0, n * 1.25, { inside: "Gateway", type: "port" }));
  ["Desktop", "Laptop", "Printer"].forEach((name, n) => model.node(name, n, 0, { inside: "Office" }));
  ["Television", "Console", "Speaker", "Phone", "Tablet"].forEach((name, n) =>
    model.node(name, n % 3, Math.floor(n / 3) * 1.5, { inside: "Living room" }),
  );
  ["Switch", "Storage", "Hub bridge"].forEach((name, n) => model.node(name, n, 0, { inside: "Cupboard" }));
  model.edge("Internet", "WAN", "fiber", "cable");
  model.edge("LAN 1", "Desktop", "blue lead", "cable");
  model.edge("LAN 2", "Switch", "uplink", "cable");
  model.edge("Switch", "Storage", "", "cable");
  model.edge("Switch", "Hub bridge", "", "cable");
  model.edge("Switch", "Television", "long run", "cable");
  for (const name of ["Laptop", "Printer", "Console", "Speaker", "Phone", "Tablet"]) model.edge("Wi-Fi", name, "", "wi-fi");
  model.edge("Laptop", "Storage", "backs up to", "traffic");
  model.edge("Phone", "Speaker", "plays on", "traffic");
  return model.shape(null, "Gateway", "Office", "Living room", "Cupboard");
}

export const SHAPES = [software, organization, dense, hub, nested, unnamed, home];
