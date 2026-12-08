const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/vendor-sizeCapture-3Z6Q2IQQ-CNt-E-Ag.js","assets/vendor-chunk-V3YWWTDH-DjpYRkQQ.js","assets/vendor-rolldown-runtime-Gt63qVrq.js"])))=>i.map(i=>d[i]);
import { o as Hr } from "./vendor-chunk-H3Y7VZGV-rShoNECN.js";
import { n as Kt, r as Qt } from "./vendor-chunk-I3TGAWCN-c2_w2MxR.js";
import { c as Y$1, f as pe$1, l as Za, m as rn, p as qa, s as Va, v as xt, y as za } from "./vendor-chunk-MTL3NAOM-DbU4M2jF.js";
import { a as d, i as c$1, n as N, r as T } from "./vendor-chunk-PJ2FCULI-DDkcm-kc.js";
import { n as G } from "./vendor-chunk-CBDDXUFN-BfG644ZP.js";
import { d as Wo } from "./vendor-chunk-3A3SYRXV-DL0SNg0h.js";
import { E as We, N as ai } from "./vendor-chunk-OI4SXON4-DQE3OdEY.js";
import { q as pt } from "./vendor-chunk-NXZFCOWJ-CiwQXcem.js";
import { t as m } from "./vendor-chunk-V3YWWTDH-DjpYRkQQ.js";
import { t as __vitePreload } from "./index-DUrHM58X.js";
// node_modules/.pnpm/mermaid@12.4.1/node_modules/mermaid/dist/chunks/mermaid.esm.min/chunk-CQYJW6SN.mjs
function I(e, { edgePathsClass: n = "edges edgePaths" } = {}) {
	let t = e.insert("g").attr("class", "root");
	return {
		clusters: t.insert("g").attr("class", "clusters"),
		edgePaths: t.insert("g").attr("class", n),
		edgeLabels: t.insert("g").attr("class", "edgeLabels"),
		nodes: t.insert("g").attr("class", "nodes"),
		rootGroups: t
	};
}
m(I, "createLayoutElementGroups");
async function ee(e, n, t) {
	if (n.label) {
		let { shapeSvg: r, bbox: o } = await G(e, t === void 0 ? n : {
			...n,
			width: t
		});
		n.labelBBox = {
			width: o.width,
			height: o.height
		}, r.remove();
	} else n.labelBBox = {
		width: 0,
		height: 0
	};
}
m(ee, "measureGroupLabel");
async function te(e, n, t) {
	let r = await T(e, n, t), o = r.node()?.getBBox() ?? {
		width: 0,
		height: 0
	};
	return n.width = o.width, n.height = o.height, r;
}
m(te, "insertMeasuredNode");
function ne(e, n, t) {
	let r = e, o = /* @__PURE__ */ new Set();
	for (; r;) {
		if (r.dir) return r.dir;
		if (!r.parentId || o.has(r.parentId)) break;
		o.add(r.parentId), r = n.get(r.parentId);
	}
	return t;
}
m(ne, "resolveNodeDir");
async function H(e, n, t = {}) {
	let r = new Hr({
		multigraph: !0,
		compound: !0
	}), o = [...n.edges], a = We(), u = I(e), { edgeLabels: m, nodes: s } = u, f = /* @__PURE__ */ new Map(), g = new Map(n.nodes.map((d) => [d.id, d])), P = n.direction, y = e.node() != null;
	await Promise.all(n.nodes.map(async (d) => {
		if (d.isGroup) {
			if (y) {
				let L = t.unwrapGroupLabels && d.labelType !== "markdown";
				await ee(s, d, L ? Number.POSITIVE_INFINITY : void 0);
			}
			r.setNode(d.id, { ...d });
		} else {
			if (y) {
				let L = await te(s, d, {
					config: a,
					dir: ne(d, g, P)
				});
				f.set(d.id, L);
			}
			r.setNode(d.id, { ...d });
		}
	}));
	for (let d of o) y && qa(d) && await Va(m, d), r.setEdge(d.start, d.end, { ...d }, d.id), n.edges.some((b) => b.id === d.id) || n.edges.push(d);
	if (globalThis.mermaidCaptureSizes) {
		let { captureNodeSizes: d } = await __vitePreload(async () => {
			const { captureNodeSizes: d } = await import("./vendor-sizeCapture-3Z6Q2IQQ-CNt-E-Ag.js");
			return { captureNodeSizes: d };
		}, __vite__mapDeps([0,1,2]));
		d(e, n);
	}
	return {
		graph: r,
		groups: u,
		nodeElements: f
	};
}
m(H, "createGraphWithElements");
var c = /* @__PURE__ */ new Map();
var p = /* @__PURE__ */ new Map();
var z = /* @__PURE__ */ new Map();
var K = m(() => {
	p.clear(), z.clear(), c.clear();
}, "clear");
var C = m((e, n) => {
	let t = p.get(n) || [];
	return pt.trace("In isDescendant", n, " ", e, " = ", t.includes(e)), t.includes(e);
}, "isDescendant");
var oe = m((e, n) => {
	let t = p.get(n) || [];
	return pt.info("Descendants of ", n, " is ", t), pt.info("Edge is ", e), e.v === n || e.w === n ? !1 : t ? t.includes(e.v) || C(e.v, n) || C(e.w, n) || t.includes(e.w) : (pt.debug("Tilt, ", n, ",not in descendants"), !1);
}, "edgeInCluster");
var W = m((e, n, t, r) => {
	pt.debug("Copying children of ", e, "root", r, "data", n.node(e), r);
	let o = n.children(e) || [];
	e !== r && o.push(e), pt.debug("Copying (nodes) clusterId", e, "nodes", o), o.forEach((a) => {
		if (n.children(a).length > 0) W(a, n, t, r);
		else {
			let u = n.node(a);
			pt.info("cp ", a, " to ", r, " with parent ", e), t.setNode(a, u), r !== n.parent(a) && (pt.debug("Setting parent", a, n.parent(a)), t.setParent(a, n.parent(a))), e !== r && a !== e ? (pt.debug("Setting parent", a, e), t.setParent(a, e)) : (pt.info("In copy ", e, "root", r, "data", n.node(e), r), pt.debug("Not Setting parent for node=", a, "cluster!==rootId", e !== r, "node!==clusterId", a !== e));
			let m = n.edges(a);
			pt.debug("Copying Edges", m), m.forEach((s) => {
				pt.info("Edge", s);
				let f = n.edge(s.v, s.w, s.name);
				pt.info("Edge data", f, r);
				try {
					oe(s, r) ? (pt.info("Copying as ", s.v, s.w, f, s.name), t.setEdge(s.v, s.w, f, s.name), pt.info("newGraph edges ", t.edges(), t.edge(t.edges()[0]))) : pt.info("Skipping copy of edge ", s.v, "-->", s.w, " rootId: ", r, " clusterId:", e);
				} catch (g) {
					pt.error(g);
				}
			});
		}
		pt.debug("Removing node", a), n.removeNode(a);
	});
}, "copy");
var J = m((e, n) => {
	let t = n.children(e), r = [...t];
	for (let o of t) z.set(o, e), r = [...r, ...J(o, n)];
	return r;
}, "extractDescendants");
var re = m((e, n, t) => {
	let r = e.edges().filter((s) => s.v === n || s.w === n), o = e.edges().filter((s) => s.v === t || s.w === t), a = r.map((s) => ({
		v: s.v === n ? t : s.v,
		w: s.w === n ? n : s.w
	})), u = o.map((s) => ({
		v: s.v,
		w: s.w
	}));
	return a.filter((s) => u.some((f) => s.v === f.v && s.w === f.w));
}, "findCommonEdges");
var x = m((e, n, t) => {
	let r = n.children(e);
	if (pt.trace("Searching children of id ", e, r), r.length < 1) return e;
	let o;
	for (let a of r) {
		let u = x(a, n, t), m = re(n, t, u);
		if (u) if (m.length > 0) o = u;
		else return u;
	}
	return o;
}, "findNonClusterChild");
var $ = m((e) => !c.has(e) || !c.get(e).externalConnections ? e : c.has(e) ? c.get(e).id : e, "getAnchorId");
var De = m((e, n) => {
	if (!e || n > 10) {
		pt.debug("Opting out, no graph ");
		return;
	} else pt.debug("Opting in, graph ");
	e.nodes().forEach(function(t) {
		e.children(t).length > 0 && (pt.debug("Cluster identified", t, " Replacement id in edges: ", x(t, e, t)), p.set(t, J(t, e)), c.set(t, {
			id: x(t, e, t),
			clusterData: e.node(t)
		}));
	}), e.nodes().forEach(function(t) {
		let r = e.children(t), o = e.edges();
		r.length > 0 ? (pt.debug("Cluster identified", t, p), o.forEach((a) => {
			C(a.v, t) ^ C(a.w, t) && (pt.debug("Edge: ", a, " leaves cluster ", t), pt.debug("Descendants of XXX ", t, ": ", p.get(t)), c.get(t).externalConnections = !0);
		})) : pt.debug("Not a cluster ", t, p);
	});
	for (let t of c.keys()) {
		let r = c.get(t).id, o = e.parent(r);
		o !== t && c.has(o) && !c.get(o).externalConnections && (c.get(t).id = o);
		let a = e.edges().some((u) => u.v === t);
		if (r && c.get(t)?.externalConnections && a && Q(e, r, t)) {
			let u = ae(e, t, e.parent(r));
			u && (c.get(t).id = u);
		}
	}
	e.edges().forEach(function(t) {
		let r = e.edge(t);
		pt.debug("Edge " + t.v + " -> " + t.w + ": " + JSON.stringify(t)), pt.debug("Edge " + t.v + " -> " + t.w + ": " + JSON.stringify(e.edge(t)));
		let o = t.v, a = t.w;
		if (pt.debug("Fix XXX", c, "ids:", t.v, t.w, "Translating: ", c.get(t.v), " --- ", c.get(t.w)), c.get(t.v) || c.get(t.w)) {
			if (pt.debug("Fixing and trying - removing XXX", t.v, t.w, t.name), o = $(t.v), a = $(t.w), e.removeEdge(t.v, t.w, t.name), o !== t.v) {
				let u = e.parent(o);
				c.get(u).externalConnections = !0, r.fromCluster = t.v;
			}
			if (a !== t.w) {
				let u = e.parent(a);
				c.get(u).externalConnections = !0, r.toCluster = t.w;
			}
			pt.debug("Fix Replacing with XXX", o, a, t.name), e.setEdge(o, a, r, t.name);
		}
	}), Y(e, 0), pt.trace(c);
}, "adjustClustersAndEdges");
var Y = m((e, n) => {
	if (n > 10) {
		pt.error("Bailing out");
		return;
	}
	let t = e.nodes(), r = !1;
	for (let o of t) {
		let a = e.children(o);
		r = r || a.length > 0;
	}
	if (!r) {
		pt.debug("Done, no node has children", e.nodes());
		return;
	}
	pt.debug("Nodes = ", t, n);
	for (let o of t) if (pt.debug("Extracting node", o, c, c.has(o) && !c.get(o).externalConnections, !e.parent(o), e.node(o), e.children("D"), " Depth ", n), !c.has(o)) pt.debug("Not a cluster", o, n);
	else if (!c.get(o).externalConnections && e.children(o) && e.children(o).length > 0) {
		pt.debug("Cluster without external connections, without a parent and with children", o, n);
		let u = e.graph().rankdir === "TB" ? "LR" : "TB";
		c.get(o)?.clusterData?.dir && (u = c.get(o).clusterData.dir, pt.debug("Fixing dir", c.get(o).clusterData.dir, u));
		let m = new Hr({
			multigraph: !0,
			compound: !0
		}).setGraph({
			rankdir: u,
			nodesep: 50,
			ranksep: 50,
			marginx: 8,
			marginy: 8
		}).setDefaultEdgeLabel(function() {
			return {};
		});
		W(o, e, m, o), e.setNode(o, {
			clusterNode: !0,
			id: o,
			clusterData: c.get(o).clusterData,
			label: c.get(o).label,
			graph: m
		});
	} else pt.debug("Cluster ** ", o, " **not meeting the criteria !externalConnections:", !c.get(o).externalConnections, " no parent: ", !e.parent(o), " children ", e.children(o) && e.children(o).length > 0, e.children("D"), n), pt.debug(c);
	t = e.nodes(), pt.debug("New list of nodes", t);
	for (let o of t) {
		let a = e.node(o);
		pt.debug(" Now next level", o, a), a?.clusterNode && Y(a.graph, n + 1);
	}
}, "extractor");
var q = m((e, n) => {
	if (n.length === 0) return [];
	let t = Object.assign([], n);
	return n.forEach((r) => {
		let a = q(e, e.children(r));
		t = [...t, ...a];
	}), t;
}, "sorter");
var Se = m((e) => q(e, e.children()), "sortNodesByHierarchy");
var Q = m((e, n, t) => {
	let r = e.parent(n);
	for (; r && r !== t;) {
		let o = c.get(r);
		if (o && !o.externalConnections) return !0;
		r = e.parent(r);
	}
	return !1;
}, "isNodeInExtractableCluster");
var ae = m((e, n, t) => {
	let r = e.children(n) ?? [];
	for (let o of r) {
		if (o === t || C(o, t)) continue;
		let a = x(o, e, n);
		if (a && !Q(e, a, n)) return a;
	}
	return null;
}, "findSafeAnchorNode");
function _e({ prepareLayout: e, measureLayout: n, runLayoutCore: t, paintLayout: r, afterPaint: o, paintOptions: a }) {
	let u = n ?? ie;
	return m(async function(s, f, g, P) {
		let y = f.select("g");
		(g?.insertMarkers ?? rn)(y, s.markers, s.type, s.diagramId), se();
		let d = {
			element: y,
			helpers: g,
			options: P
		};
		d.preparedLayout = await e?.(s, d);
		let L = await u(s, d), b = await t(s, d), D = {
			...d,
			measure: L
		};
		r ? await r(s, D, b) : await ue(s, D, a), await o?.(s, D, b);
	}, "render");
}
m(_e, "createCommonLayoutRenderer");
function se() {
	N(), za(), Qt(), K();
}
m(se, "clearLayoutRenderState");
async function ie(e, { element: n }, t) {
	return await H(n, e, t);
}
m(ie, "defaultMeasureLayout");
async function ue(e, n, t = {}) {
	let { measure: r } = n, { groups: o } = r;
	for (let u of t.getNodes?.(e, n) ?? e.nodes) t.skipNode?.(u, n) || await le(o, u, n, t);
	let a = de(e.nodes);
	for (let u of e.edges) me(u, t) || await fe(o, u, a, e, t, n);
}
m(ue, "paintLayoutData");
async function le(e, n, t, r) {
	n.clusterNode ? d(n) : ce(n, t, r) ? await Kt(e.clusters, n) : d(n);
}
m(le, "paintLayoutNode");
function ce(e, n, t) {
	return e.isGroup === !0 && (t.isCluster?.(e, n) ?? !0);
}
m(ce, "shouldPaintAsCluster");
function de(e) {
	let n = /* @__PURE__ */ new Map();
	for (let t of e) t?.id && n.set(t.id, t);
	return n;
}
m(de, "buildNodeLookup");
function me(e, n) {
	return e.isLayoutOnly || !!n.skipEdge?.(e);
}
m(me, "shouldSkipPaintEdge");
async function fe(e, n, t, r, o, a) {
	let u = Za(e.edgePaths, { ...n }, o.clusterDb ?? /* @__PURE__ */ new Map(), r.type, U(n.start, n, t, a, o), U(n.end, n, t, a, o), r.diagramId, pe(n, o), r.layoutAlgorithm);
	qa(n) && (xt.has(n.id) || await Va(e.edgeLabels, n), ge(n, u));
}
m(fe, "paintLayoutEdge");
function U(e, n, t, r, o) {
	return o.getEdgeNode?.(e, n, r) ?? (e ? t.get(e) ?? {} : {});
}
m(U, "getRenderedNode");
function pe(e, n) {
	return typeof n.skipIntersect == "function" ? n.skipIntersect(e) : n.skipIntersect ?? !1;
}
m(pe, "shouldSkipIntersect");
function ge(e, n) {
	let t = n?.updatedPath ?? n?.originalPath, r = ai(), { subGraphTitleTotalMargin: o } = c$1({ flowchart: r.flowchart ?? {} });
	if (e.label) {
		let a = xt.get(e.id), { x: u, y: m } = pe$1(e, n);
		a.attr("transform", `translate(${u}, ${m + o / 2})`);
	}
	for (let [a, u] of [
		["startLeft", e.startLabelLeft],
		["startRight", e.startLabelRight],
		["endLeft", e.endLabelLeft],
		["endRight", e.endLabelRight]
	]) if (u) {
		let { x: m, y: s } = Le(e, a, t);
		Y$1.get(e.id)[a].attr("transform", `translate(${m}, ${s})`);
	}
}
m(ge, "positionRenderedEdgeLabel");
var ye = {
	startLeft: "start_left",
	startRight: "start_right",
	endLeft: "end_left",
	endRight: "end_right"
};
function Le(e, n, t) {
	let r = e.terminalLabelCenters?.[n];
	if (r) return { ...r };
	if (!t) return {
		x: e.x,
		y: e.y
	};
	let o = n.startsWith("start") ? e.arrowTypeStart : e.arrowTypeEnd;
	return Wo.calcTerminalLabelPosition(o ? 10 : 0, ye[n], t);
}
m(Le, "terminalLabelTranslate");
export { c as a, te as c, _e as i, x as l, I as n, ie as o, Se as r, se as s, De as t };
