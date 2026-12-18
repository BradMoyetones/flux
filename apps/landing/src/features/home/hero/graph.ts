// The workflow the hero assembles: real Flux nodes, checking a page every morning and messaging on WhatsApp when it
// matters. `at`: centre in the wide layout (fractions of the stage); `tall`: in the narrow one, where wires run downwards.

export const NODES = [
  { id: "schedule", title: "Schedule", detail: "Every day at 9:00", at: [0.1, 0.52], tall: [0.5, 0.16] },
  { id: "http", title: "HTTP request", detail: "GET /api/visits", at: [0.28, 0.36], tall: [0.27, 0.32] },
  { id: "extract", title: "Extract", detail: "body.visits", at: [0.47, 0.36], tall: [0.73, 0.46] },
  { id: "branch", title: "If / else", detail: "visits > 100", at: [0.65, 0.54], tall: [0.5, 0.62] },
  { id: "whatsapp", title: "WhatsApp", detail: "Send a message", at: [0.87, 0.38], tall: [0.27, 0.8] },
  { id: "wait", title: "Wait", detail: "1 hour", at: [0.87, 0.7], tall: [0.73, 0.8] },
] as const;

export type NodeId = (typeof NODES)[number]["id"];

export const EDGES: [NodeId, NodeId][] = [
  ["schedule", "http"],
  ["http", "extract"],
  ["extract", "branch"],
  ["branch", "whatsapp"],
  ["branch", "wait"],
];

/** The path today's run takes: visits were above 100, so Wait is skipped */
export const RUN: NodeId[] = ["schedule", "http", "extract", "branch", "whatsapp"];

/** Below this width the graph is laid out top to bottom */
export const TALL_BELOW = 1024;
