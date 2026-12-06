import { i as c } from "./vendor-chunk-PJ2FCULI-DHiYMm17.js";
import { c as tt, o as le, t as Ae } from "./vendor-chunk-CBDDXUFN-CTYPIo6H.js";
import { t as Vt } from "./vendor-chunk-JENJ2NYI-DdWyz-NJ.js";
import { a as w, i as p, t as S } from "./vendor-chunk-J3HIBH47-CxKjaY9W.js";
import { s as x } from "./vendor-chunk-PNVTB6QF-D1PQoB50.js";
import { n as En } from "./vendor-chunk-QMVAV2W2-Bn7jfp8A.js";
import { E as We, f as Er, nt as ne } from "./vendor-chunk-OI4SXON4-X6PHdepO.js";
import { V as ia, q as pt$1 } from "./vendor-chunk-NXZFCOWJ-CiwQXcem.js";
import { t as m } from "./vendor-chunk-V3YWWTDH-DjpYRkQQ.js";
// node_modules/.pnpm/mermaid@12.4.1/node_modules/mermaid/dist/chunks/mermaid.esm.min/chunk-I3TGAWCN.mjs
var it = m(async (h, t, { variant: s = "swimlane" } = {}) => {
	let f = s === "pool", m = f ? "pool swimlane" : "swimlane", x$1 = f ? "pool-label swimlane-label" : "swimlane-label", p = f ? "pool-title swimlane-title" : "swimlane-title", k = f ? "pool-body swimlane-body" : "swimlane-body", T = We(), { theme: B, themeVariables: S$1, handDrawnSeed: o } = T, { clusterBkg: y, clusterBorder: i, borderColorArray: C } = S$1, r = i, { labelStyles: a, nodeStyles: e, borderStyles: w$1, backgroundStyles: n } = S(t), c = h.insert("g").attr("class", "cluster " + m + " " + (t.cssClasses || "")).attr("id", t.domId ?? t.id).attr("data-id", t.id).attr("data-et", "cluster").attr("data-look", t.look);
	x(c, t.colorIndex, B, C);
	let d = Er(T.flowchart.htmlLabels), g = t.direction === "LR", u = c.insert("g").attr("class", "cluster-label " + x$1), D = await En(u, t.label, {
		style: t.labelStyle,
		useHtmlLabels: d,
		isNode: !0,
		width: t.width
	}), l = D.getBBox();
	if (d) {
		let I = D.children[0], H = ia(D);
		l = I.getBoundingClientRect(), H.attr("width", l.width), H.attr("height", l.height);
	}
	let R = t.padding ?? 0, b = t.width <= l.width + R ? l.width + R : t.width;
	t.width <= l.width + R ? t.diff = (b - t.width) / 2 - R : t.diff = -R;
	let $ = t.height, v = t.y - $ / 2, E = t.y + $ / 2, J = t.x - b / 2, gt = t.swimlaneContentTop !== void 0 ? t.swimlaneContentTop : v + $ / 3, at = g ? 4 : 0, lt = l.height + 2 * at, N, U;
	if (g) {
		let I = Math.max(lt, l.height + 2 * at), H = J + I, z = Math.max(0, b - I);
		if (t.look === "handDrawn") {
			let Q = Vt.svg(c), st = w(t, {
				roughness: .7,
				fill: y,
				stroke: r,
				seed: o
			}), Z = w(t, {
				roughness: .7,
				fill: "none",
				stroke: r,
				seed: o
			}), rt = Q.rectangle(J, v, I, $, st);
			N = c.insert(() => rt, ":first-child").attr("class", p);
			let et = Q.rectangle(H, v, z, $, Z);
			U = c.insert(() => et, ":first-child").attr("class", k), N.select("path:nth-child(2)").attr("style", w$1.join(";")), N.select("path").attr("style", n.join(";").replace("fill", "stroke"));
		} else N = c.insert("rect", ":first-child"), U = c.insert("rect", ":first-child"), N.attr("class", p).attr("style", e).attr("x", J).attr("y", v).attr("width", I).attr("height", $).attr("fill", y).attr("stroke", r), U.attr("class", k).attr("style", e).attr("x", H).attr("y", v).attr("width", z).attr("height", $).attr("fill", "none").attr("stroke", r);
		let K = J + I / 2, _ = t.y;
		u.attr("transform", `translate(${K}, ${_}) rotate(-90) translate(${-l.width / 2}, ${-l.height / 2})`);
	} else {
		let I = Math.max(0, gt - v), H = Math.min(lt, I), z = v + H, K = Math.max(0, E - z), _ = t.x - b / 2;
		if (t.look === "handDrawn") {
			let Z = Vt.svg(c), rt = w(t, {
				roughness: .7,
				fill: y,
				stroke: r,
				fillWeight: 3,
				seed: o
			}), et = w(t, {
				roughness: .7,
				fill: "none",
				stroke: r,
				seed: o
			}), ft = Z.rectangle(_, v, b, H, rt);
			N = c.insert(() => ft, ":first-child").attr("class", p);
			let dt = Z.rectangle(_, z, b, K, et);
			U = c.insert(() => dt, ":first-child").attr("class", k), N.select("path:nth-child(2)").attr("style", w$1.join(";")), N.select("path").attr("style", n.join(";").replace("fill", "stroke"));
		} else N = c.insert("rect", ":first-child"), U = c.insert("rect", ":first-child"), N.attr("class", p).attr("style", e).attr("x", _).attr("y", v).attr("width", b).attr("height", H).attr("fill", y).attr("stroke", r), U.attr("class", k).attr("style", e).attr("x", _).attr("y", z).attr("width", b).attr("height", K).attr("fill", "none").attr("stroke", r);
		let Q = t.x - l.width / 2, st = v + (H - l.height) / 2;
		u.attr("transform", `translate(${Q}, ${st})`);
	}
	if (pt$1.trace("Swimlane data ", t, JSON.stringify(t)), a) {
		let I = u.select("span");
		I && I.attr("style", a);
	}
	return t.offsetX = 0, t.width = b, t.height = $, t.offsetY = l.height - R / 2, t.intersect = function(I) {
		return Ae(t, I);
	}, {
		cluster: c,
		labelBBox: l
	};
}, "swimlane");
var ot = m(async (h, t) => {
	pt$1.info("Creating subgraph rect for ", t.id, t);
	let s = We(), { theme: f, themeVariables: m, handDrawnSeed: x$2 } = s, { clusterBkg: p, clusterBorder: k, borderColorArray: T } = m, { labelStyles: B, nodeStyles: S$2, borderStyles: o, backgroundStyles: y } = S(t), i = h.insert("g").attr("class", "cluster " + t.cssClasses).attr("id", t.domId).attr("data-look", t.look);
	x(i, t.colorIndex, f, T);
	let C = ne(s), r = i.insert("g").attr("class", "cluster-label "), a;
	t.labelType === "markdown" ? a = await En(r, t.label, {
		style: t.labelStyle,
		useHtmlLabels: C,
		isNode: !0,
		width: t.width
	}) : a = await le(r, t.label, t.labelStyle || "", !1, !0);
	let e = a.getBBox();
	if (ne(s)) {
		let l = a.children[0], R = ia(a);
		e = l.getBoundingClientRect(), R.attr("width", e.width), R.attr("height", e.height);
	}
	let w$2 = t.width <= e.width + t.padding ? e.width + t.padding : t.width;
	t.width <= e.width + t.padding ? t.diff = (w$2 - t.width) / 2 - t.padding : t.diff = -t.padding;
	let n = t.height, c$1 = t.x - w$2 / 2, d = t.y - n / 2;
	pt$1.trace("Data ", t, JSON.stringify(t));
	let g;
	if (t.look === "handDrawn") {
		let l = Vt.svg(i), R = w(t, {
			roughness: .7,
			fill: p,
			stroke: k,
			fillWeight: 3,
			seed: x$2
		}), b = l.path(tt(c$1, d, w$2, n, 0), R);
		g = i.insert(() => (pt$1.debug("Rough node insert CXC", b), b), ":first-child"), g.select("path:nth-child(2)").attr("style", o.join(";")), g.select("path").attr("style", y.join(";").replace("fill", "stroke"));
	} else g = i.insert("rect", ":first-child"), g.attr("style", S$2).attr("rx", t.rx).attr("ry", t.ry).attr("x", c$1).attr("y", d).attr("width", w$2).attr("height", n);
	let { subGraphTitleTopMargin: u } = c(s);
	if (r.attr("transform", `translate(${t.x - e.width / 2}, ${t.y - t.height / 2 + u})`), B) {
		let l = r.select("span");
		l && l.attr("style", B);
	}
	let D = g.node().getBBox();
	return t.offsetX = 0, t.width = D.width, t.height = D.height, t.offsetY = e.height - t.padding / 2, t.intersect = function(l) {
		return Ae(t, l);
	}, {
		cluster: i,
		labelBBox: e
	};
}, "rect");
var ut = m((h, t) => {
	let s = h.insert("g").attr("class", "note-cluster").attr("id", t.domId), f = s.insert("rect", ":first-child"), m = 0 * t.padding, x = m / 2;
	f.attr("rx", t.rx).attr("ry", t.ry).attr("x", t.x - t.width / 2 - x).attr("y", t.y - t.height / 2 - x).attr("width", t.width + m).attr("height", t.height + m).attr("fill", "none");
	let p = f.node().getBBox();
	return t.width = p.width, t.height = p.height, t.intersect = function(k) {
		return Ae(t, k);
	}, {
		cluster: s,
		labelBBox: {
			width: 0,
			height: 0
		}
	};
}, "noteGroup");
var yt = m(async (h, t) => {
	let s = We(), { theme: f, themeVariables: m, handDrawnSeed: x$3 } = s, { altBackground: p, borderColorArray: k, compositeBackground: T, compositeTitleBackground: B, nodeBorder: S } = m, o = h.insert("g").attr("class", t.cssClasses).attr("id", t.domId).attr("data-id", t.id).attr("data-look", t.look);
	x(o, t.colorIndex, f, k);
	let y = o.insert("g", ":first-child"), i = o.insert("g").attr("class", "cluster-label"), C = o.append("rect"), r = await le(i, t.label, t.labelStyle, void 0, !0), a = r.getBBox();
	if (ne(s)) {
		let b = r.children[0], $ = ia(r);
		a = b.getBoundingClientRect(), $.attr("width", a.width), $.attr("height", a.height);
	}
	let e = 0 * t.padding, w = e / 2, n = (t.width <= a.width + t.padding ? a.width + t.padding : t.width) + e;
	t.width <= a.width + t.padding ? t.diff = (n - t.width) / 2 - t.padding : t.diff = -t.padding;
	let c = t.height + e, d = t.height + e - a.height - 6, g = t.x - n / 2, u = t.y - c / 2;
	t.width = n;
	let D = t.y - t.height / 2 - w + a.height + 2, l;
	if (t.look === "handDrawn") {
		let b = t.cssClasses.includes("statediagram-cluster-alt"), $ = Vt.svg(o), v = t.rx || t.ry ? $.path(tt(g, u, n, c, 10), {
			roughness: .7,
			fill: B,
			fillStyle: "solid",
			stroke: S,
			seed: x$3
		}) : $.rectangle(g, u, n, c, { seed: x$3 });
		l = o.insert(() => v, ":first-child");
		let E = $.rectangle(g, D, n, d, {
			fill: b ? p : T,
			fillStyle: b ? "hachure" : "solid",
			stroke: S,
			seed: x$3
		});
		l = o.insert(() => v, ":first-child"), C = o.insert(() => E), l.attr("class", "outer"), C.attr("class", "inner");
	} else l = y.insert("rect", ":first-child"), l.attr("class", "outer").attr("x", g).attr("y", u).attr("width", n).attr("height", c).attr("data-look", t.look), C.attr("class", "inner").attr("x", g).attr("y", D).attr("width", n).attr("height", d);
	i.attr("transform", `translate(${t.x - a.width / 2}, ${u + 1 - (ne(s) ? 0 : 3)})`);
	return t.height = l.node().getBBox().height, t.offsetX = 0, t.offsetY = a.height - t.padding / 2, t.labelBBox = a, t.intersect = function(b) {
		return Ae(t, b);
	}, {
		cluster: o,
		labelBBox: a
	};
}, "roundedWithTitle");
var wt = m(async (h, t) => {
	pt$1.info("Creating subgraph rect for ", t.id, t);
	let s = We(), { themeVariables: f, handDrawnSeed: m } = s, { clusterBkg: x, clusterBorder: p } = f, { labelStyles: k, nodeStyles: T, borderStyles: B, backgroundStyles: S$3 } = S(t), o = h.insert("g").attr("class", "cluster " + t.cssClasses).attr("id", t.domId).attr("data-look", t.look), y = ne(s), i = o.insert("g").attr("class", "cluster-label "), C = await En(i, t.label, {
		style: t.labelStyle,
		useHtmlLabels: y,
		isNode: !0,
		width: t.width
	}), r = C.getBBox();
	if (ne(s)) {
		let u = C.children[0], D = ia(C);
		r = u.getBoundingClientRect(), D.attr("width", r.width), D.attr("height", r.height);
	}
	let a = t.width <= r.width + t.padding ? r.width + t.padding : t.width;
	t.width <= r.width + t.padding ? t.diff = (a - t.width) / 2 - t.padding : t.diff = -t.padding;
	let e = t.height, w$3 = t.x - a / 2, n = t.y - e / 2;
	pt$1.trace("Data ", t, JSON.stringify(t));
	let c$2;
	if (t.look === "handDrawn") {
		let u = Vt.svg(o), D = w(t, {
			roughness: .7,
			fill: x,
			stroke: p,
			fillWeight: 4,
			seed: m
		}), l = u.path(tt(w$3, n, a, e, t.rx), D);
		c$2 = o.insert(() => (pt$1.debug("Rough node insert CXC", l), l), ":first-child"), c$2.select("path:nth-child(2)").attr("style", B.join(";")), c$2.select("path").attr("style", S$3.join(";").replace("fill", "stroke"));
	} else c$2 = o.insert("rect", ":first-child"), c$2.attr("style", T).attr("rx", t.rx).attr("ry", t.ry).attr("x", w$3).attr("y", n).attr("width", a).attr("height", e);
	let { subGraphTitleTopMargin: d } = c(s);
	if (i.attr("transform", `translate(${t.x - r.width / 2}, ${t.y - t.height / 2 + d})`), k) {
		let u = i.select("span");
		u && u.attr("style", k);
	}
	let g = c$2.node().getBBox();
	return t.offsetX = 0, t.width = g.width, t.height = g.height, t.offsetY = r.height - t.padding / 2, t.intersect = function(u) {
		return Ae(t, u);
	}, {
		cluster: o,
		labelBBox: r
	};
}, "kanbanSection");
var pt = m((h, t) => {
	let { theme: f, themeVariables: m, handDrawnSeed: x$4 } = We(), { altBackground: p, nodeBorder: k, borderColorArray: T } = m, B = h.insert("g").attr("class", t.cssClasses).attr("id", t.domId).attr("data-look", t.look);
	x(B, t.colorIndex, f, T);
	let S = B.insert("g", ":first-child"), o = 0 * t.padding, y = t.width + o;
	t.diff = -t.padding;
	let i = t.height + o, C = t.x - y / 2, r = t.y - i / 2;
	t.width = y;
	let a;
	if (t.look === "handDrawn") {
		let n = Vt.svg(B).rectangle(C, r, y, i, {
			fill: p ?? "#efefef",
			fillStyle: "solid",
			roughness: .5,
			strokeLineDash: [5],
			stroke: k,
			seed: x$4
		});
		a = B.insert(() => n, ":first-child").attr("class", "divider");
	} else {
		a = S.insert("rect", ":first-child");
		let w = "outer";
		t.look, w = "divider", a.attr("class", w).attr("x", C).attr("y", r).attr("width", y).attr("height", i).attr("data-look", t.look);
	}
	return t.height = a.node().getBBox().height, t.offsetX = 0, t.offsetY = 0, t.intersect = function(w) {
		return Ae(t, w);
	}, {
		cluster: B,
		labelBBox: {}
	};
}, "divider");
var bt = m(async (h, t, s) => {
	pt$1.info(`Creating ${s.cssClass} for `, t.id, t);
	let f = We(), { theme: m, themeVariables: x$5, handDrawnSeed: p } = f, { borderColorArray: k } = x$5, { labelStyles: T, borderStyles: B } = S(t), S$4 = h.insert("g").attr("class", "cluster " + s.cssClass + " " + t.cssClasses).attr("id", t.domId ?? t.id).attr("data-look", t.look);
	x(S$4, t.colorIndex, m, k);
	let o = ne(f), y = S$4.insert("g").attr("class", "cluster-label"), i = {
		width: 0,
		height: 0
	}, C = t.label?.trim();
	if (C) {
		let d;
		if (t.labelType === "markdown" ? d = await En(y, t.label, {
			style: t.labelStyle,
			useHtmlLabels: o,
			isNode: !0,
			width: t.width
		}) : d = await le(y, t.label, t.labelStyle || "", !1, !0), i = d.getBBox(), o) {
			let g = d.children[0], u = ia(d);
			i = g.getBoundingClientRect(), u.attr("width", i.width), u.attr("height", i.height);
		}
	}
	let r = t.width <= i.width + t.padding ? i.width + t.padding : t.width;
	t.width <= i.width + t.padding ? t.diff = (r - t.width) / 2 - t.padding : t.diff = -t.padding;
	let a = t.height, e = t.x - r / 2, w$4 = t.y - a / 2, n;
	if (t.look === "handDrawn") {
		let d = Vt.svg(S$4), g = w(t, {
			roughness: s.roughness,
			fill: s.fill,
			stroke: s.stroke,
			strokeWidth: s.strokeWidth,
			seed: p,
			...s.fill === "none" ? { fillWeight: 0 } : { fillStyle: "solid" },
			...s.strokeDash ? { strokeLineDash: s.strokeDash } : {}
		}), u = d.path(tt(e, w$4, r, a, s.rx), g);
		n = S$4.insert(() => u, ":first-child"), n.select("path:nth-child(2)").attr("style", B.join(";"));
	} else n = S$4.insert("rect", ":first-child"), n.attr("rx", s.rx).attr("ry", s.rx).attr("x", e).attr("y", w$4).attr("width", r).attr("height", a).attr("fill", s.fill).attr("stroke", s.stroke).attr("stroke-width", s.strokeWidth + "px"), s.strokeDash && n.attr("stroke-dasharray", s.strokeDash.join(", "));
	if (C) {
		let { subGraphTitleTopMargin: d } = c(f);
		if (y.attr("transform", `translate(${t.x - i.width / 2}, ${t.y - t.height / 2 + d})`), T) {
			let g = y.select("span");
			g && g.attr("style", T);
		}
	}
	let c$3 = n.node().getBBox();
	return t.offsetX = 0, t.width = c$3.width, t.height = c$3.height, t.offsetY = i.height - t.padding / 2, t.intersect = function(d) {
		return Ae(t, d);
	}, {
		cluster: S$4,
		labelBBox: i
	};
}, "createContainerGroup");
var mt = m(async (h, t) => {
	let { themeVariables: s } = We();
	return bt(h, t, {
		cssClass: "flow-cluster",
		rx: 10,
		fill: "none",
		stroke: s.flowContainerStroke || s.secondaryBorderColor,
		strokeWidth: .75,
		roughness: .7
	});
}, "flowGroup");
var xt = m((h, t) => {
	let s = h.boundaryType || "rect", f = s === "package" ? 20 : h.padding, m = s === "package" ? t.height + 10 : 0, x = Math.max(h.width, t.width + f), p = s === "package" ? Math.max(h.height, m + h.padding * 2) : h.height, k = h.x - x / 2, T = h.y - p / 2;
	return {
		boundaryType: s,
		width: x,
		height: p,
		x: k,
		y: T,
		bodyY: T + m,
		bodyHeight: p - m,
		tabHeight: m,
		tabWidth: s === "package" ? Math.min(x, Math.max(80, t.width + 20)) : 0
	};
}, "getUsecaseSystemBoundaryGeometry");
var Ct = {
	rect: ot,
	squareRect: ot,
	roundedWithTitle: yt,
	noteGroup: ut,
	divider: pt,
	kanbanSection: wt,
	flowGroup: mt,
	usecaseSystemBoundary: m(async (h, t) => {
		pt$1.info("Creating usecase system boundary for ", t.id, t);
		let s = We(), { theme: f, themeVariables: m, handDrawnSeed: x$6 } = s, { clusterBkg: p$1, clusterBorder: k, borderColorArray: T } = m, { labelStyles: B, nodeStyles: S$5 } = S(t), { stylesMap: o } = p(t), y = t.boundaryType || "rect", i = h.insert("g").attr("class", `cluster usecase-system-boundary usecase-system-boundary-${y} ${t.cssClasses}`).attr("id", typeof t.domId == "string" ? t.domId : t.id).attr("data-boundary-type", y).attr("data-look", t.look);
		x(i, t.colorIndex, f, T);
		let C = ne(s), r = i.insert("g").attr("class", "cluster-label system-boundary-title"), a = await En(r, t.label, {
			style: B,
			useHtmlLabels: C,
			isNode: !0
		}), e = a.getBBox();
		if (C) {
			let v = a.children[0], E = ia(a);
			e = v.getBoundingClientRect(), E.attr("width", e.width), E.attr("height", e.height);
		}
		let { width: n, height: c$4, x: d, y: g, bodyY: u, bodyHeight: D, tabHeight: l, tabWidth: R } = xt(t, e);
		t.diff = t.width <= e.width + t.padding ? (n - t.width) / 2 - t.padding : -t.padding;
		let b = w(t, {
			fill: o.get("fill") || p$1,
			stroke: o.get("stroke") || k,
			strokeWidth: o.get("stroke-width")?.replace("px", "") || 1,
			seed: x$6
		});
		if (t.look === "handDrawn") {
			let v = Vt.svg(i), E = v.rectangle(d, u, n, D, b);
			if (i.insert(() => E, ":first-child").attr("class", "boundary-body label-container"), y === "package") {
				let J = v.rectangle(d, g, R, l, b);
				i.insert(() => J, ":first-child").attr("class", "boundary-tab system-boundary-package-tab label-container");
			}
		} else i.insert("rect", ":first-child").attr("class", "boundary-body label-container").attr("style", S$5).attr("x", d).attr("y", u).attr("width", n).attr("height", D), y === "package" && i.insert("rect", ":first-child").attr("class", "boundary-tab system-boundary-package-tab label-container").attr("style", S$5).attr("x", d).attr("y", g).attr("width", R).attr("height", l);
		let { subGraphTitleTopMargin: $ } = c(s);
		return y === "package" ? r.attr("transform", `translate(${d + (R - e.width) / 2}, ${g + (l - e.height) / 2})`) : r.attr("transform", `translate(${t.x - e.width / 2}, ${g + $})`), B && (r.attr("style", B), r.select("span").attr("style", B)), t.offsetX = 0, t.width = n, t.height = c$4, t.offsetY = e.height - t.padding / 2, t.labelBBox = e, t.intersect = function(v) {
			return Ae(t, v);
		}, {
			cluster: i,
			labelBBox: e
		};
	}, "usecaseSystemBoundary"),
	swimlane: it,
	pool: m((h, t) => it(h, t, { variant: "pool" }), "pool")
};
var vt = /* @__PURE__ */ new Set(["noteGroup", "divider"]);
var Ft = m((h) => !vt.has(h ?? "rect"), "clusterPaintsTitle");
var nt = /* @__PURE__ */ new Map();
var Kt = m(async (h, t) => {
	let f = await Ct[t.shape || "rect"](h, t);
	return nt.set(t.id, f), f;
}, "insertCluster");
var Qt = m(() => {
	nt = /* @__PURE__ */ new Map();
}, "clear");
export { Kt as n, Qt as r, Ft as t };
