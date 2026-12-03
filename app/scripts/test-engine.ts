// Offline checks for the pure flow engine. Run: npx tsx scripts/test-engine.ts
import { buildGraph, type Graph } from "../src/lib/flow";
import { runGraph, type Snapshot } from "../src/lib/engine/run";

let fails = 0;
const ck = (n: string, ok: boolean, x = "") => { console.log((ok ? "PASS " : "FAIL ") + n + (ok ? "" : "  " + x)); if (!ok) fails++; };

const snap = (o: Partial<Snapshot> = {}): Snapshot => ({ language: "pt-BR", tags: [], followsAccount: false, followers: 0, optedInVia: "comment", windowOpen: false, hour: 10, ...o });
const wizard = buildGraph({
  postScope: "specific", postId: "p1", anyWord: false, keywords: ["guia"], publicReply: true, publicReplies: ["Enviado!", "Olhe seu DM"],
  dm: { text: { "pt-BR": "Olá!" }, button: { "pt-BR": "Quero" } }, pdf: { name: "g.pdf", size: 1000 }, tag: "lead",
});
const base = { graph: wizard, defaultLang: "pt-BR" as const, publicRotation: 0 };

// comment: tag, public reply, ONE private message with a button, no document before the tap
const c = runGraph({ ...base, start: "trigger", snapshot: snap(), source: "ig_comment", privateReplyAvailable: true });
const kinds = c.effects.map((e) => e.type);
ck("comment: tag + public reply + one message, no document", JSON.stringify(kinds) === JSON.stringify(["tag_add", "public_reply", "message"]), kinds.join(","));
const m = c.effects.find((e) => e.type === "message");
ck("comment: the message is a private reply with its button and no pdf", !!m && m.type === "message" && m.mode === "private_reply" && m.button === "Quero" && !m.pdf);
ck("comment: private reply is marked used", c.privateReplyUsed);

// tap: window is open, the document goes out
const tapNode = wizard.nodes.find((n) => n.data.kind === "message")!;
const t = runGraph({ ...base, start: { nodeId: tapNode.id, handle: "tap" }, snapshot: snap({ windowOpen: true }), source: "ig_comment", privateReplyAvailable: false });
const doc = t.effects.find((e) => e.type === "message");
ck("tap: document sent inside the window", !!doc && doc.type === "message" && doc.pdf?.name === "g.pdf" && doc.mode === "window");

// tap with the window somehow closed: blocked, never sent
const tb = runGraph({ ...base, start: { nodeId: tapNode.id, handle: "tap" }, snapshot: snap({ windowOpen: false }), source: "ig_comment", privateReplyAvailable: false });
ck("closed window: document is blocked", tb.effects.some((e) => e.type === "blocked") && !tb.effects.some((e) => e.type === "message"));

// public replies rotate
const r1 = runGraph({ ...base, publicRotation: 1, start: "trigger", snapshot: snap(), source: "ig_comment", privateReplyAvailable: true });
const pr = r1.effects.find((e) => e.type === "public_reply");
ck("public reply rotates", !!pr && pr.type === "public_reply" && pr.text === "Olhe seu DM");

// DM trigger: the person wrote first, window open, no public reply, the document can go straight away
const dmGraph: Graph = JSON.parse(JSON.stringify(wizard));
const trg = dmGraph.nodes.find((n) => n.data.kind === "trigger")!;
if (trg.data.kind === "trigger") trg.data.source = "dm_keyword";
const d = runGraph({ graph: dmGraph, defaultLang: "pt-BR", publicRotation: 0, start: "trigger", snapshot: snap({ windowOpen: true, optedInVia: "dm" }), source: "dm_keyword", privateReplyAvailable: false });
ck("dm: no public reply, message sent in the window", !d.effects.some((e) => e.type === "public_reply") && d.effects.some((e) => e.type === "message" && e.mode === "window"));
ck("dm: public step is recorded as skipped", d.steps.some((s) => s.nodeType === "public" && s.outcome === "skipped"));

// language fallback
const es = runGraph({ ...base, start: "trigger", snapshot: snap({ language: "es-AR" }), source: "ig_comment", privateReplyAvailable: true });
const em = es.effects.find((e) => e.type === "message");
ck("language falls back to the default", !!em && em.type === "message" && em.text === "Olá!");

// "ask them to follow first": not following -> only the gate message; tap while still not following -> gate again; tap after following -> the content
import { validateGraph } from "../src/lib/flow";
const fg = buildGraph({ postScope: "all", postId: null, anyWord: true, keywords: [], publicReply: false, publicReplies: [], dm: { text: { "pt-BR": "Aqui está!" }, button: { "pt-BR": "Quero" } }, pdf: { name: "g.pdf", size: 10 }, tag: "", requireFollow: true });
const fbase = { graph: fg, defaultLang: "pt-BR" as const, publicRotation: 0, source: "ig_comment" as const };
const msgs = (o: ReturnType<typeof runGraph>) => o.effects.filter((e): e is Extract<typeof e, { type: "message" }> => e.type === "message");
const f1 = runGraph({ ...fbase, start: "trigger", snapshot: snap({ followsAccount: false }), privateReplyAvailable: true });
ck("follow gate: not following gets only the ask, as the private reply", msgs(f1).length === 1 && msgs(f1)[0].mode === "private_reply" && /nos seguir/i.test(msgs(f1)[0].text) && msgs(f1)[0].button === "Já estou seguindo", JSON.stringify(f1.effects));
const gate = fg.nodes.find((n) => n.data.kind === "message" && /nos seguir/i.test(n.data.text["pt-BR"] ?? ""))!;
const f2 = runGraph({ ...fbase, start: { nodeId: gate.id, handle: "tap" }, snapshot: snap({ followsAccount: false, windowOpen: true }), privateReplyAvailable: false });
ck("follow gate: tapped but still not following -> asked again", msgs(f2).length === 1 && /nos seguir/i.test(msgs(f2)[0].text));
const f3 = runGraph({ ...fbase, start: { nodeId: gate.id, handle: "tap" }, snapshot: snap({ followsAccount: true, windowOpen: true }), privateReplyAvailable: false });
ck("follow gate: tapped after following -> the content", msgs(f3).length === 1 && msgs(f3)[0].text === "Aqui está!" && msgs(f3)[0].button === "Quero");
const f4 = runGraph({ ...fbase, start: "trigger", snapshot: snap({ followsAccount: true }), privateReplyAvailable: true });
ck("follow gate: already following -> the content right away", msgs(f4).length === 1 && msgs(f4)[0].text === "Aqui está!" && msgs(f4)[0].mode === "private_reply");
const issues = validateGraph(fg, "pt-BR", { requireUpload: false });
ck("follow gate: the graph passes validation (the tap loop is allowed)", !issues.some((i) => i.key === "ed.i.cycle" || i.key === "ed.i.window" || i.key === "ed.i.unreachable"), JSON.stringify(issues));
// the wording is editable per language; empty fields fall back to the default
const cg = buildGraph({ postScope: "all", postId: null, anyWord: true, keywords: [], publicReply: false, publicReplies: [], dm: { text: { "pt-BR": "x" }, button: {} }, pdf: null, tag: "", requireFollow: true, followGate: { text: { "pt-BR": "Siga a gente!" }, button: { "pt-BR": "Pronto" } } });
const cgm = cg.nodes.find((n) => n.data.kind === "message" && n.data.text["pt-BR"] === "Siga a gente!");
ck("follow gate: custom wording is used, other languages keep the default", !!cgm && cgm.data.kind === "message" && cgm.data.button["pt-BR"] === "Pronto" && /follow us/.test(cgm.data.text.en ?? "") && cgm.data.button["es-AR"] === "Ya estoy siguiendo");
const noGate = buildGraph({ postScope: "all", postId: null, anyWord: true, keywords: [], publicReply: false, publicReplies: [], dm: { text: { "pt-BR": "x" }, button: {} }, pdf: null, tag: "" });
ck("without the option there is no follow check", !noGate.nodes.some((n) => n.data.kind === "condition"));

// condition + randomizer + wait + loop guard
const mk = (nodes: Graph["nodes"], edges: Graph["edges"]): Graph => ({ nodes, edges });
const N = (id: string, data: Graph["nodes"][number]["data"]) => ({ id, type: data.kind, position: { x: 0, y: 0 }, data });
const E = (s: string, h: string, t: string) => ({ id: s + h + t, source: s, sourceHandle: h, target: t });
const g2 = mk(
  [
    N("t", { kind: "trigger", source: "dm_keyword", postScope: "all", postId: null, anyWord: true, keywords: [] }),
    N("c", { kind: "condition", mode: "all", rows: [{ field: "tag", op: "is", value: "vip" }] }),
    N("yes", { kind: "actions", items: [{ type: "addTag", value: "saw-yes" }] }),
    N("no", { kind: "actions", items: [{ type: "addTag", value: "saw-no" }] }),
  ],
  [E("t", "next", "c"), E("c", "yes", "yes"), E("c", "no", "no")],
);
const base2 = { graph: g2, defaultLang: "pt-BR" as const, publicRotation: 0, start: "trigger" as const, source: "dm_keyword" as const, privateReplyAvailable: false };
const yes = runGraph({ ...base2, snapshot: snap({ tags: ["VIP"], windowOpen: true }) });
const no = runGraph({ ...base2, snapshot: snap({ windowOpen: true }) });
ck("condition: tag is case-insensitive, yes branch", yes.effects.some((e) => e.type === "tag_add" && e.value === "saw-yes") && !yes.effects.some((e) => e.type === "tag_add" && e.value === "saw-no"));
ck("condition: no branch", no.effects.some((e) => e.type === "tag_add" && e.value === "saw-no"));

const g3 = mk(
  [N("t", { kind: "trigger", source: "dm_keyword", postScope: "all", postId: null, anyWord: true, keywords: [] }), N("r", { kind: "randomizer", paths: [30, 70] }), N("a", { kind: "actions", items: [{ type: "addTag", value: "A" }] }), N("b", { kind: "actions", items: [{ type: "addTag", value: "B" }] })],
  [E("t", "next", "r"), E("r", "p0", "a"), E("r", "p1", "b")],
);
const pick = (x: number) => runGraph({ ...base2, graph: g3, rand: () => x, snapshot: snap({ windowOpen: true }) }).effects.find((e) => e.type === "tag_add");
ck("randomizer: low draw goes to path 0, high draw to path 1", (pick(0.1) as { value: string }).value === "A" && (pick(0.9) as { value: string }).value === "B");

const g4 = mk([N("t", { kind: "trigger", source: "dm_keyword", postScope: "all", postId: null, anyWord: true, keywords: [] }), N("w", { kind: "delay", minutes: 60 }), N("a", { kind: "actions", items: [{ type: "addTag", value: "after" }] })], [E("t", "next", "w"), E("w", "next", "a")]);
const w = runGraph({ ...base2, graph: g4, snapshot: snap({ windowOpen: true }) });
ck("wait: stops at the delay and asks to be resumed", w.effects.some((e) => e.type === "wait" && e.minutes === 60) && !w.effects.some((e) => e.type === "tag_add"));
const w2 = runGraph({ ...base2, graph: g4, start: { nodeId: "w", handle: "next" }, snapshot: snap({ windowOpen: true }) });
ck("wait: resuming continues after the delay", w2.effects.some((e) => e.type === "tag_add" && e.value === "after"));

const loop = mk([N("t", { kind: "trigger", source: "dm_keyword", postScope: "all", postId: null, anyWord: true, keywords: [] }), N("a", { kind: "actions", items: [{ type: "addTag", value: "x" }] }), N("b", { kind: "actions", items: [{ type: "addTag", value: "y" }] })], [E("t", "next", "a"), E("a", "next", "b"), E("b", "next", "a")]);
const lp = runGraph({ ...base2, graph: loop, snapshot: snap({ windowOpen: true }) });
ck("a loop in the graph is cut at 40 steps", lp.truncated && lp.steps.length <= 40);

// ---- a message with three buttons: a small menu, each button its own path
import { buttonsOf, handlesOf } from "../src/lib/flow";
import { buildRequest } from "../src/lib/engine/sender";
const menuMsg = { kind: "message" as const, text: { "pt-BR": "Escolha:" }, button: { "pt-BR": "Preços", "en": "Prices" }, button2: { "pt-BR": "Demo" }, button3: { "pt-BR": "Falar com alguém" }, pdf: null };
const menu = mk(
  [
    N("t", { kind: "trigger", source: "dm_keyword", postScope: "all", postId: null, anyWord: true, keywords: [] }),
    N("m", menuMsg),
    N("a", { kind: "actions", items: [{ type: "addTag", value: "preco" }] }),
    N("b", { kind: "actions", items: [{ type: "addTag", value: "demo" }] }),
    N("c", { kind: "actions", items: [{ type: "addTag", value: "humano" }] }),
  ],
  [E("t", "next", "m"), E("m", "tap", "a"), E("m", "tap2", "b"), E("m", "tap3", "c")],
);
const mr = runGraph({ ...base2, graph: menu, snapshot: snap({ windowOpen: true }) });
const me = mr.effects.find((e) => e.type === "message");
ck("menu: the message carries three buttons in order", !!me && me.type === "message" && JSON.stringify(me.buttons) === JSON.stringify([{ handle: "tap", title: "Preços" }, { handle: "tap2", title: "Demo" }, { handle: "tap3", title: "Falar com alguém" }]));
ck("menu: the first button is also in `button` (older readers)", !!me && me.type === "message" && me.button === "Preços");
ck("menu: sending alone does not take any button's path", !mr.effects.some((e) => e.type === "tag_add"));
for (const [h, tag] of [["tap", "preco"], ["tap2", "demo"], ["tap3", "humano"]] as const) {
  const r = runGraph({ ...base2, graph: menu, start: { nodeId: "m", handle: h }, snapshot: snap({ windowOpen: true }) });
  ck(`menu: tapping ${h} follows only its own path`, r.effects.filter((e) => e.type === "tag_add").map((e) => (e as { value: string }).value).join() === tag);
}
ck("menu: button text follows the person's language, falling back to the default", buttonsOf(menuMsg, "en", "pt-BR").map((b) => b.title).join("|") === "Prices|Demo|Falar com alguém");
ck("menu: the node shows an output per button", handlesOf(menu.nodes[1]).map((h) => h.id).join() === "next,tap,tap2,tap3");
ck("menu: one button only still gives next + tap", handlesOf(N("x", { kind: "message", text: {}, button: { "pt-BR": "Ok" }, pdf: null })).map((h) => h.id).join() === "next,tap");
ck("menu: no button gives only next", handlesOf(N("x", { kind: "message", text: {}, button: {}, pdf: null })).map((h) => h.id).join() === "next");
ck("menu: a graph with three connected buttons is valid", validateGraph(menu, "pt-BR", { requireUpload: false }).length === 0, JSON.stringify(validateGraph(menu, "pt-BR")));
const longBtn = mk([menu.nodes[0], { ...menu.nodes[1], data: { ...menuMsg, button3: { "pt-BR": "x".repeat(21) } } }], [E("t", "next", "m")]);
ck("menu: a third button over 20 characters is flagged", validateGraph(longBtn, "pt-BR").some((i) => i.key === "ed.i.btn"));
const noDefault = mk([menu.nodes[0], { ...menu.nodes[1], data: { ...menuMsg, button2: { en: "Demo" } } }], [E("t", "next", "m")]);
ck("menu: a second button without the default-language label is flagged", validateGraph(noDefault, "pt-BR").some((i) => i.key === "ed.i.btndef"));
const loopMenu = mk([menu.nodes[0], menu.nodes[1]], [E("t", "next", "m"), E("m", "tap2", "m")]);
ck("menu: a button that loops back to its own message is allowed", !validateGraph(loopMenu, "pt-BR").some((i) => i.key === "ed.i.cycle"), JSON.stringify(validateGraph(loopMenu, "pt-BR")));

// what goes to Instagram
process.env.META_GRAPH_VERSION ??= "v21.0";
const baseMsg = { kind: "text", created_at: new Date().toISOString() };
const rq = (body: unknown) => buildRequest({ ...baseMsg, body }, "IG1", { window_expires_at: new Date(Date.now() + 3600_000).toISOString() }, new Date());
const sent = rq({ text: "Escolha:", mode: "window", recipient: { id: "U1" }, buttons: [{ title: "Preços", payload: "tap:a:m:r" }, { title: "Demo", payload: "tap2:a:m:r" }, { title: "Falar com alguém e mais coisas", payload: "tap3:a:m:r" }, { title: "extra", payload: "tap:z" }] }) as { body: any };
const tb2 = sent.body?.message?.attachment?.payload;
ck("send: a button template with exactly 3 postback buttons", tb2?.template_type === "button" && tb2.buttons.length === 3 && tb2.buttons.every((b: any) => b.type === "postback"));
ck("send: payloads say which button was tapped", tb2?.buttons.map((b: any) => b.payload.split(":")[0]).join() === "tap,tap2,tap3");
ck("send: titles are cut to 20 characters", tb2?.buttons.every((b: any) => [...b.title].length <= 20));
const legacy = rq({ text: "Oi", button: "Quero", payload: "tap:a:m:r", mode: "window", recipient: { id: "U1" } }) as { body: any };
ck("send: an older queued message with one button still works", legacy.body?.message?.attachment?.payload?.buttons?.length === 1);
const plain = rq({ text: "Oi", mode: "window", recipient: { id: "U1" } }) as { body: any };
ck("send: no buttons is a plain text message", plain.body?.message?.text === "Oi");

console.log(fails ? fails + " failed" : "all passed");
process.exit(fails ? 1 : 0);
