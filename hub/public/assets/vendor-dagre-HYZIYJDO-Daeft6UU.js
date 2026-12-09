import { a as c, c as te, i as _e$1, l as x, n as I$1, r as Se, t as De } from "./vendor-chunk-CQYJW6SN-pqOZJwW-.js";
import { C as l, D as ur$1, E as sl, O as vd, S as kl, T as rl, _ as Y, a as Fr$1, b as el, c as Kr$1, d as Nt, f as Qm, g as Um, h as Tl, i as El, k as vl, l as Lm, m as Td, n as Cl, o as Hr$1, p as Sl, r as Cu, s as Im, t as B$1, u as Lt, v as Zm, w as md, x as fd, y as dd } from "./vendor-chunk-H3Y7VZGV-rShoNECN.js";
import { n as Kt } from "./vendor-chunk-I3TGAWCN-BbTbm1D2.js";
import { i as Qa, l as Za, s as Va } from "./vendor-chunk-MTL3NAOM-Bxi4MJ0X.js";
import { a as d, i as c$1, t as G } from "./vendor-chunk-PJ2FCULI-DuF_agO0.js";
import { i as P } from "./vendor-chunk-CBDDXUFN-DGVuKdv1.js";
import "./vendor-chunk-JENJ2NYI-DdWyz-NJ.js";
import "./vendor-chunk-J3HIBH47-BYfp24yy.js";
import "./vendor-chunk-PNVTB6QF-D1PQoB50.js";
import "./vendor-chunk-QMVAV2W2-CtYZN-Qx.js";
import "./vendor-chunk-JMS3MFCX-Cz3MnxHw.js";
import "./vendor-chunk-3A3SYRXV-C4CxJKNF.js";
import "./vendor-chunk-VHEAKMU3-D515Wz0b.js";
import { E as We$1 } from "./vendor-chunk-OI4SXON4-ByIj9Mi1.js";
import { q as pt$1 } from "./vendor-chunk-NXZFCOWJ-CiwQXcem.js";
import { t as m } from "./vendor-chunk-V3YWWTDH-DjpYRkQQ.js";
// node_modules/.pnpm/mermaid@12.4.1/node_modules/mermaid/dist/chunks/mermaid.esm.min/dagre-HYZIYJDO.mjs
var Z = class {
	static {
		m(this, "List");
	}
	constructor() {
		var r = {};
		r._next = r._prev = r, this._sentinel = r;
	}
	dequeue() {
		var r = this._sentinel, n = r._prev;
		if (n !== r) return Ye(n), n;
	}
	enqueue(r) {
		var n = this._sentinel;
		r._prev && r._next && Ye(r), r._next = n._next, n._next._prev = r, n._next = r, r._prev = n;
	}
	toString() {
		for (var r = [], n = this._sentinel, t = n._prev; t !== n;) r.push(JSON.stringify(t, Vr)), t = t._prev;
		return "[" + r.join(", ") + "]";
	}
};
function Ye(e) {
	e._prev._next = e._next, e._next._prev = e._prev, delete e._next, delete e._prev;
}
m(Ye, "unlink");
function Vr(e, r) {
	if (e !== "_next" && e !== "_prev") return r;
}
m(Vr, "filterOutLinks");
var Yr = Y(1);
function ze(e, r) {
	if (e.nodeCount() <= 1) return [];
	var n = Ur(e, r || Yr), t = zr(n.graph, n.buckets, n.zeroIdx);
	return Lt(Qm(t, function(o) {
		return e.outEdges(o.v, o.w);
	}));
}
m(ze, "greedyFAS");
function zr(e, r, n) {
	for (var t = [], o = r[r.length - 1], a = r[0], i; e.nodeCount();) {
		for (; i = a.dequeue();) se(e, r, n, i);
		for (; i = o.dequeue();) se(e, r, n, i);
		if (e.nodeCount()) {
			for (var d = r.length - 2; d > 0; --d) if (i = r[d].dequeue(), i) {
				t = t.concat(se(e, r, n, i, !0));
				break;
			}
		}
	}
	return t;
}
m(zr, "doGreedyFAS");
function se(e, r, n, t, o) {
	var a = o ? [] : void 0;
	return B$1(e.inEdges(t.v), function(i) {
		var d = e.edge(i), f = e.node(i.v);
		o && a.push({
			v: i.v,
			w: i.w
		}), f.out -= d, de(r, n, f);
	}), B$1(e.outEdges(t.v), function(i) {
		var d = e.edge(i), f = i.w, c = e.node(f);
		c.in -= d, de(r, n, c);
	}), e.removeNode(t.v), a;
}
m(se, "removeNode");
function Ur(e, r) {
	var n = new Hr$1(), t = 0, o = 0;
	B$1(e.nodes(), function(d) {
		n.setNode(d, {
			v: d,
			in: 0,
			out: 0
		});
	}), B$1(e.edges(), function(d) {
		var f = n.edge(d.v, d.w) || 0, c = r(d), u = f + c;
		n.setEdge(d.v, d.w, u), o = Math.max(o, n.node(d.v).out += c), t = Math.max(t, n.node(d.w).in += c);
	});
	var a = fd(o + t + 3).map(function() {
		return new Z();
	}), i = t + 1;
	return B$1(n.nodes(), function(d) {
		de(a, i, n.node(d));
	}), {
		graph: n,
		buckets: a,
		zeroIdx: i
	};
}
m(Ur, "buildState");
function de(e, r, n) {
	n.out ? n.in ? e[n.out - n.in + r].enqueue(n) : e[e.length - 1].enqueue(n) : e[0].enqueue(n);
}
m(de, "assignBucket");
function Ue(e) {
	var r = e.graph().acyclicer === "greedy" ? ze(e, n(e)) : Wr(e);
	B$1(r, function(t) {
		var o = e.edge(t);
		e.removeEdge(t), o.forwardName = t.name, o.reversed = !0, e.setEdge(t.w, t.v, o, vd("rev"));
	});
	function n(t) {
		return function(o) {
			return t.edge(o).weight;
		};
	}
	m(n, "weightFn");
}
m(Ue, "run");
function Wr(e) {
	var r = [], n = {}, t = {};
	function o(a) {
		Object.prototype.hasOwnProperty.call(t, a) || (t[a] = !0, n[a] = !0, B$1(e.outEdges(a), function(i) {
			Object.prototype.hasOwnProperty.call(n, i.w) ? r.push(i) : o(i.w);
		}), delete n[a]);
	}
	return m(o, "dfs"), B$1(e.nodes(), o), r;
}
m(Wr, "dfsFAS");
function We(e) {
	B$1(e.edges(), function(r) {
		var n = e.edge(r);
		if (n.reversed) {
			e.removeEdge(r);
			var t = n.forwardName;
			delete n.reversed, delete n.forwardName, e.setEdge(r.w, r.v, n, t);
		}
	});
}
m(We, "undo");
function I(e, r, n, t) {
	var o;
	do
		o = vd(t);
	while (e.hasNode(o));
	return n.dummy = r, e.setNode(o, n), o;
}
m(I, "addDummyNode");
function He(e) {
	var r = new Hr$1().setGraph(e.graph());
	return B$1(e.nodes(), function(n) {
		r.setNode(n, e.node(n));
	}), B$1(e.edges(), function(n) {
		var t = r.edge(n.v, n.w) || {
			weight: 0,
			minlen: 1
		}, o = e.edge(n);
		r.setEdge(n.v, n.w, {
			weight: t.weight + o.weight,
			minlen: Math.max(t.minlen, o.minlen)
		});
	}), r;
}
m(He, "simplify");
function $(e) {
	var r = new Hr$1({ multigraph: e.isMultigraph() }).setGraph(e.graph());
	return B$1(e.nodes(), function(n) {
		e.children(n).length || r.setNode(n, e.node(n));
	}), B$1(e.edges(), function(n) {
		r.setEdge(n, e.edge(n));
	}), r;
}
m($, "asNonCompoundGraph");
function fe(e, r) {
	var n = e.x, t = e.y, o = r.x - n, a = r.y - t, i = e.width / 2, d = e.height / 2;
	if (!o && !a) throw new Error("Not possible to find intersection inside of the rectangle");
	var f, c;
	return Math.abs(a) * i > Math.abs(o) * d ? (a < 0 && (d = -d), f = d * o / a, c = d) : (o < 0 && (i = -i), f = i, c = i * a / o), {
		x: n + f,
		y: t + c
	};
}
m(fe, "intersectRect");
function j(e) {
	var r = Qm(fd(ue(e) + 1), function() {
		return [];
	});
	return B$1(e.nodes(), function(n) {
		var t = e.node(n), o = t.rank;
		ur$1(o) || (r[o][t.order] = n);
	}), r;
}
m(j, "buildLayerMatrix");
function Je(e) {
	var r = Cl(Qm(e.nodes(), function(n) {
		return e.node(n).rank;
	}));
	B$1(e.nodes(), function(n) {
		var t = e.node(n);
		sl(t, "rank") && (t.rank -= r);
	});
}
m(Je, "normalizeRanks");
function Ke(e) {
	var r = Cl(Qm(e.nodes(), function(a) {
		return e.node(a).rank;
	})), n = [];
	B$1(e.nodes(), function(a) {
		var i = e.node(a).rank - r;
		n[i] || (n[i] = []), n[i].push(a);
	});
	var t = 0, o = e.graph().nodeRankFactor;
	B$1(n, function(a, i) {
		ur$1(a) && i % o !== 0 ? --t : t && B$1(a, function(d) {
			e.node(d).rank += t;
		});
	});
}
m(Ke, "removeEmptyRanks");
function ce(e, r, n, t) {
	var o = {
		width: 0,
		height: 0
	};
	return arguments.length >= 4 && (o.rank = n, o.order = t), I(e, "border", o, r);
}
m(ce, "addBorderNode");
function ue(e) {
	return Tl(Qm(e.nodes(), function(r) {
		var n = e.node(r).rank;
		if (!ur$1(n)) return n;
	}));
}
m(ue, "maxRank");
function Qe(e, r) {
	var n = {
		lhs: [],
		rhs: []
	};
	return B$1(e, function(t) {
		r(t) ? n.lhs.push(t) : n.rhs.push(t);
	}), n;
}
m(Qe, "partition");
function Ze(e, r) {
	var n = Im();
	try {
		return r();
	} finally {
		console.log(e + " time: " + (Im() - n) + "ms");
	}
}
m(Ze, "time");
function $e(e, r) {
	return r();
}
m($e, "notime");
function rr(e) {
	function r(n) {
		var t = e.children(n), o = e.node(n);
		if (t.length && B$1(t, r), Object.prototype.hasOwnProperty.call(o, "minRank")) {
			o.borderLeft = [], o.borderRight = [];
			for (var a = o.minRank, i = o.maxRank + 1; a < i; ++a) er(e, "borderLeft", "_bl", n, o, a), er(e, "borderRight", "_br", n, o, a);
		}
	}
	m(r, "dfs"), B$1(e.children(), r);
}
m(rr, "addBorderSegments");
function er(e, r, n, t, o, a) {
	var i = {
		width: 0,
		height: 0,
		rank: a,
		borderType: r
	}, d = o[r][a - 1], f = I(e, "border", i, n);
	o[r][a] = f, e.setParent(f, t), d && e.setEdge(d, f, { weight: 1 });
}
m(er, "addBorderNode");
function tr(e) {
	var r = e.graph().rankdir.toLowerCase();
	(r === "lr" || r === "rl") && ar(e);
}
m(tr, "adjust");
function or(e) {
	var r = e.graph().rankdir.toLowerCase();
	(r === "bt" || r === "rl") && qr(e), (r === "lr" || r === "rl") && (Hr(e), ar(e));
}
m(or, "undo");
function ar(e) {
	B$1(e.nodes(), function(r) {
		nr(e.node(r));
	}), B$1(e.edges(), function(r) {
		nr(e.edge(r));
	});
}
m(ar, "swapWidthHeight");
function nr(e) {
	var r = e.width;
	e.width = e.height, e.height = r;
}
m(nr, "swapWidthHeightOne");
function qr(e) {
	B$1(e.nodes(), function(r) {
		le(e.node(r));
	}), B$1(e.edges(), function(r) {
		var n = e.edge(r);
		B$1(n.points, le), Object.prototype.hasOwnProperty.call(n, "y") && le(n);
	});
}
m(qr, "reverseY");
function le(e) {
	e.y = -e.y;
}
m(le, "reverseYOne");
function Hr(e) {
	B$1(e.nodes(), function(r) {
		he(e.node(r));
	}), B$1(e.edges(), function(r) {
		var n = e.edge(r);
		B$1(n.points, he), Object.prototype.hasOwnProperty.call(n, "x") && he(n);
	});
}
m(Hr, "swapXY");
function he(e) {
	var r = e.x;
	e.x = e.y, e.y = r;
}
m(he, "swapXYOne");
function ir(e) {
	e.graph().dummyChains = [], B$1(e.edges(), function(r) {
		Kr(e, r);
	});
}
m(ir, "run");
function Kr(e, r) {
	var n = r.v, t = e.node(n).rank, o = r.w, a = e.node(o).rank, i = r.name, d = e.edge(r), f = d.labelRank;
	if (a !== t + 1) {
		e.removeEdge(r);
		var c = void 0, u, h = 0;
		for (++t; t < a; ++h, ++t) d.points = [], c = {
			width: 0,
			height: 0,
			edgeLabel: d,
			edgeObj: r,
			rank: t
		}, u = I(e, "edge", c, "_d"), t === f && (c.width = d.width, c.height = d.height, c.dummy = "edge-label", c.labelpos = d.labelpos), e.setEdge(n, u, { weight: d.weight }, i), h === 0 && e.graph().dummyChains.push(u), n = u;
		e.setEdge(n, o, { weight: d.weight }, i);
	}
}
m(Kr, "normalizeEdge");
function sr(e) {
	B$1(e.graph().dummyChains, function(r) {
		var n = e.node(r), t = n.edgeLabel, o;
		for (e.setEdge(n.edgeObj, t); n.dummy;) o = e.successors(r)[0], e.removeNode(r), t.points.push({
			x: n.x,
			y: n.y
		}), n.dummy === "edge-label" && (t.x = n.x, t.y = n.y, t.width = n.width, t.height = n.height), r = o, n = e.node(r);
	});
}
m(sr, "undo");
function H(e) {
	var r = {};
	function n(t) {
		var o = e.node(t);
		if (Object.prototype.hasOwnProperty.call(r, t)) return o.rank;
		r[t] = !0;
		var a = Cl(Qm(e.outEdges(t), function(i) {
			return n(i.w) - e.edge(i).minlen;
		}));
		return (a === Number.POSITIVE_INFINITY || a === void 0 || a === null) && (a = 0), o.rank = a;
	}
	m(n, "dfs"), B$1(e.sources(), n);
}
m(H, "longestPath");
function A(e, r) {
	return e.node(r.w).rank - e.node(r.v).rank - e.edge(r).minlen;
}
m(A, "slack");
function ee(e) {
	var r = new Hr$1({ directed: !1 }), n = e.nodes()[0], t = e.nodeCount();
	r.setNode(n, {});
	for (var o, a; Qr(r, e) < t;) o = Zr(r, e), a = r.hasNode(o.v) ? A(e, o) : -A(e, o), $r(r, e, a);
	return r;
}
m(ee, "feasibleTree");
function Qr(e, r) {
	function n(t) {
		B$1(r.nodeEdges(t), function(o) {
			var a = o.v, i = t === a ? o.w : a;
			!e.hasNode(i) && !A(r, o) && (e.setNode(i, {}), e.setEdge(t, i, {}), n(i));
		});
	}
	return m(n, "dfs"), B$1(e.nodes(), n), e.nodeCount();
}
m(Qr, "tightTree");
function Zr(e, r) {
	return El(r.edges(), function(n) {
		if (e.hasNode(n.v) !== e.hasNode(n.w)) return A(r, n);
	});
}
m(Zr, "findMinSlackEdge");
function $r(e, r, n) {
	B$1(e.nodes(), function(t) {
		r.node(t).rank += n;
	});
}
m($r, "shiftRanks");
Y(1);
Y(1);
pe.CycleException = J;
function pe(e) {
	var r = {}, n = {}, t = [];
	function o(a) {
		if (Object.prototype.hasOwnProperty.call(n, a)) throw new J();
		Object.prototype.hasOwnProperty.call(r, a) || (n[a] = !0, r[a] = !0, B$1(e.predecessors(a), o), delete n[a], t.push(a));
	}
	if (m(o, "visit"), B$1(e.sinks(), o), md(r) !== e.nodeCount()) throw new J();
	return t;
}
m(pe, "topsort");
function J() {}
m(J, "CycleException");
J.prototype = /* @__PURE__ */ new Error();
function re(e, r, n) {
	l(r) || (r = [r]);
	var t = (e.isDirected() ? e.successors : e.neighbors).bind(e), o = [], a = {};
	return B$1(r, function(i) {
		if (!e.hasNode(i)) throw new Error("Graph does not have node: " + i);
		fr(e, i, n === "post", a, t, o);
	}), o;
}
m(re, "dfs");
function fr(e, r, n, t, o, a) {
	Object.prototype.hasOwnProperty.call(t, r) || (t[r] = !0, n || a.push(r), B$1(o(r), function(i) {
		fr(e, i, n, t, o, a);
	}), n && a.push(r));
}
m(fr, "doDfs");
function me(e, r) {
	return re(e, r, "post");
}
m(me, "postorder");
function ve(e, r) {
	return re(e, r, "pre");
}
m(ve, "preorder");
B.initLowLimValues = _e;
B.initCutValues = we;
B.calcCutValue = ur;
B.leaveEdge = hr;
B.enterEdge = pr;
B.exchangeEdges = mr;
function B(e) {
	e = He(e), H(e);
	var r = ee(e);
	_e(r), we(r, e);
	for (var n, t; n = hr(r);) t = pr(r, e, n), mr(r, e, n, t);
}
m(B, "networkSimplex");
function we(e, r) {
	var n = me(e, e.nodes());
	n = n.slice(0, n.length - 1), B$1(n, function(t) {
		on(e, r, t);
	});
}
m(we, "initCutValues");
function on(e, r, n) {
	var o = e.node(n).parent;
	e.edge(n, o).cutvalue = ur(e, r, n);
}
m(on, "assignCutValue");
function ur(e, r, n) {
	var o = e.node(n).parent, a = !0, i = r.edge(n, o), d = 0;
	return i || (a = !1, i = r.edge(o, n)), d = i.weight, B$1(r.nodeEdges(n), function(f) {
		var c = f.v === n, u = c ? f.w : f.v;
		if (u !== o) {
			var h = c === a, p = r.edge(f).weight;
			if (d += h ? p : -p, sn(e, n, u)) {
				var v = e.edge(n, u).cutvalue;
				d += h ? -v : v;
			}
		}
	}), d;
}
m(ur, "calcCutValue");
function _e(e, r) {
	arguments.length < 2 && (r = e.nodes()[0]), lr(e, {}, 1, r);
}
m(_e, "initLowLimValues");
function lr(e, r, n, t, o) {
	var a = n, i = e.node(t);
	return r[t] = !0, B$1(e.neighbors(t), function(d) {
		Object.prototype.hasOwnProperty.call(r, d) || (n = lr(e, r, n, d, t));
	}), i.low = a, i.lim = n++, o ? i.parent = o : delete i.parent, n;
}
m(lr, "dfsAssignLowLim");
function hr(e) {
	return Zm(e.edges(), function(r) {
		return e.edge(r).cutvalue < 0;
	});
}
m(hr, "leaveEdge");
function pr(e, r, n) {
	var t = n.v, o = n.w;
	r.hasEdge(t, o) || (t = n.w, o = n.v);
	var a = e.node(t), i = e.node(o), d = a, f = !1;
	a.lim > i.lim && (d = i, f = !0);
	var c = Fr$1(r.edges(), function(u) {
		return f === cr(e, e.node(u.v), d) && f !== cr(e, e.node(u.w), d);
	});
	return El(c, function(u) {
		return A(r, u);
	});
}
m(pr, "enterEdge");
function mr(e, r, n, t) {
	var o = n.v, a = n.w;
	e.removeEdge(o, a), e.setEdge(t.v, t.w, {}), _e(e), we(e, r), an(e, r);
}
m(mr, "exchangeEdges");
function an(e, r) {
	var t = ve(e, Zm(e.nodes(), function(o) {
		return !r.node(o).parent;
	}));
	t = t.slice(1), B$1(t, function(o) {
		var a = e.node(o).parent, i = r.edge(o, a), d = !1;
		i || (i = r.edge(a, o), d = !0), r.node(o).rank = r.node(a).rank + (d ? i.minlen : -i.minlen);
	});
}
m(an, "updateRanks");
function sn(e, r, n) {
	return e.hasEdge(r, n);
}
m(sn, "isTreeEdge");
function cr(e, r, n) {
	return n.low <= r.lim && r.lim <= n.lim;
}
m(cr, "isDescendant");
function ge(e) {
	switch (e.graph().ranker) {
		case "network-simplex":
			vr(e);
			break;
		case "tight-tree":
			fn(e);
			break;
		case "longest-path":
			dn(e);
			break;
		default: vr(e);
	}
}
m(ge, "rank");
var dn = H;
function fn(e) {
	H(e), ee(e);
}
m(fn, "tightTreeRanker");
function vr(e) {
	B(e);
}
m(vr, "networkSimplexRanker");
function wr(e) {
	var r = I(e, "root", {}, "_root"), n = cn(e), t = Tl(Kr$1(n)) - 1, o = 2 * t + 1;
	e.graph().nestingRoot = r, B$1(e.edges(), function(i) {
		e.edge(i).minlen *= o;
	});
	var a = un(e) + 1;
	B$1(e.children(), function(i) {
		_r(e, r, o, a, t, n, i);
	}), e.graph().nodeRankFactor = o;
}
m(wr, "run");
function _r(e, r, n, t, o, a, i) {
	var d = e.children(i);
	if (!d.length) {
		i !== r && e.setEdge(r, i, {
			weight: 0,
			minlen: n
		});
		return;
	}
	var f = ce(e, "_bt"), c = ce(e, "_bb"), u = e.node(i);
	e.setParent(f, i), u.borderTop = f, e.setParent(c, i), u.borderBottom = c, B$1(d, function(h) {
		_r(e, r, n, t, o, a, h);
		var p = e.node(h), v = p.borderTop ? p.borderTop : h, _ = p.borderBottom ? p.borderBottom : h, w = p.borderTop ? t : 2 * t, m = v !== _ ? 1 : o - a[i] + 1;
		e.setEdge(f, v, {
			weight: w,
			minlen: m,
			nestingEdge: !0
		}), e.setEdge(_, c, {
			weight: w,
			minlen: m,
			nestingEdge: !0
		});
	}), e.parent(i) || e.setEdge(r, f, {
		weight: 0,
		minlen: o + a[i]
	});
}
m(_r, "dfs");
function cn(e) {
	var r = {};
	function n(t, o) {
		var a = e.children(t);
		a && a.length && B$1(a, function(i) {
			n(i, o + 1);
		}), r[t] = o;
	}
	return m(n, "dfs"), B$1(e.children(), function(t) {
		n(t, 1);
	}), r;
}
m(cn, "treeDepths");
function un(e) {
	return Nt(e.edges(), function(r, n) {
		return r + e.edge(n).weight;
	}, 0);
}
m(un, "sumWeights");
function gr(e) {
	var r = e.graph();
	e.removeNode(r.nestingRoot), delete r.nestingRoot, B$1(e.edges(), function(n) {
		e.edge(n).nestingEdge && e.removeEdge(n);
	});
}
m(gr, "cleanup");
function yr(e, r, n) {
	var t = {}, o;
	B$1(n, function(a) {
		for (var i = e.parent(a), d, f; i;) {
			if (d = e.parent(i), d ? (f = t[d], t[d] = i) : (f = o, o = i), f && f !== i) {
				r.setEdge(f, i);
				return;
			}
			i = d;
		}
	});
}
m(yr, "addSubgraphConstraints");
function br(e, r, n) {
	var t = hn(e), o = new Hr$1({ compound: !0 }).setGraph({ root: t }).setDefaultNodeLabel(function(a) {
		return e.node(a);
	});
	return B$1(e.nodes(), function(a) {
		var i = e.node(a), d = e.parent(a);
		(i.rank === r || i.minRank <= r && r <= i.maxRank) && (o.setNode(a), o.setParent(a, d || t), B$1(e[n](a), function(f) {
			var c = f.v === a ? f.w : f.v, u = o.edge(c, a), h = ur$1(u) ? 0 : u.weight;
			o.setEdge(c, a, { weight: e.edge(f).weight + h });
		}), Object.prototype.hasOwnProperty.call(i, "minRank") && o.setNode(a, {
			borderLeft: i.borderLeft[r],
			borderRight: i.borderRight[r]
		}));
	}), o;
}
m(br, "buildLayerGraph");
function hn(e) {
	for (var r; e.hasNode(r = vd("_root")););
	return r;
}
m(hn, "createRootNode");
function Er(e, r) {
	for (var n = 0, t = 1; t < r.length; ++t) n += pn(e, r[t - 1], r[t]);
	return n;
}
m(Er, "crossCount");
function pn(e, r, n) {
	for (var t = Td(n, Qm(n, function(c, u) {
		return u;
	})), o = Lt(Qm(r, function(c) {
		return dd(Qm(e.outEdges(c), function(u) {
			return {
				pos: t[u.w],
				weight: e.edge(u).weight
			};
		}), "pos");
	})), a = 1; a < n.length;) a <<= 1;
	var i = 2 * a - 1;
	a -= 1;
	var d = Qm(new Array(i), function() {
		return 0;
	}), f = 0;
	return B$1(o.forEach(function(c) {
		var u = c.pos + a;
		d[u] += c.weight;
		for (var h = 0; u > 0;) u % 2 && (h += d[u + 1]), u = u - 1 >> 1, d[u] += c.weight;
		f += c.weight * h;
	})), f;
}
m(pn, "twoLayerCrossCount");
function xr(e) {
	var r = {}, n = Fr$1(e.nodes(), function(d) {
		return !e.children(d).length;
	}), t = Tl(Qm(n, function(d) {
		return e.node(d).rank;
	})), o = Qm(fd(t + 1), function() {
		return [];
	});
	function a(d) {
		if (!sl(r, d)) {
			r[d] = !0;
			o[e.node(d).rank].push(d), B$1(e.successors(d), a);
		}
	}
	m(a, "dfs");
	var i = dd(n, function(d) {
		return e.node(d).rank;
	});
	return B$1(i, a), o;
}
m(xr, "initOrder");
function kr(e, r) {
	return Qm(r, function(n) {
		var t = e.inEdges(n);
		if (t.length) {
			var o = Nt(t, function(a, i) {
				var d = e.edge(i), f = e.node(i.v);
				return {
					sum: a.sum + d.weight * f.order,
					weight: a.weight + d.weight
				};
			}, {
				sum: 0,
				weight: 0
			});
			return {
				v: n,
				barycenter: o.sum / o.weight,
				weight: o.weight
			};
		} else return { v: n };
	});
}
m(kr, "barycenter");
function Nr(e, r) {
	var n = {};
	B$1(e, function(o, a) {
		var i = n[o.v] = {
			indegree: 0,
			in: [],
			out: [],
			vs: [o.v],
			i: a
		};
		ur$1(o.barycenter) || (i.barycenter = o.barycenter, i.weight = o.weight);
	}), B$1(r.edges(), function(o) {
		var a = n[o.v], i = n[o.w];
		!ur$1(a) && !ur$1(i) && (i.indegree++, a.out.push(n[o.w]));
	});
	return mn(Fr$1(n, function(o) {
		return !o.indegree;
	}));
}
m(Nr, "resolveConflicts");
function mn(e) {
	var r = [];
	function n(a) {
		return function(i) {
			i.merged || (ur$1(i.barycenter) || ur$1(a.barycenter) || i.barycenter >= a.barycenter) && vn(a, i);
		};
	}
	m(n, "handleIn");
	function t(a) {
		return function(i) {
			i.in.push(a), --i.indegree === 0 && e.push(i);
		};
	}
	for (m(t, "handleOut"); e.length;) {
		var o = e.pop();
		r.push(o), B$1(o.in.reverse(), n(o)), B$1(o.out, t(o));
	}
	return Qm(Fr$1(r, function(a) {
		return !a.merged;
	}), function(a) {
		return kl(a, [
			"vs",
			"i",
			"barycenter",
			"weight"
		]);
	});
}
m(mn, "doResolveConflicts");
function vn(e, r) {
	var n = 0, t = 0;
	e.weight && (n += e.barycenter * e.weight, t += e.weight), r.weight && (n += r.barycenter * r.weight, t += r.weight), e.vs = r.vs.concat(e.vs), e.barycenter = n / t, e.weight = t, e.i = Math.min(r.i, e.i), r.merged = !0;
}
m(vn, "mergeEntries");
function Ir(e, r) {
	var n = Qe(e, function(u) {
		return Object.prototype.hasOwnProperty.call(u, "barycenter");
	}), t = n.lhs, o = dd(n.rhs, function(u) {
		return -u.i;
	}), a = [], i = 0, d = 0, f = 0;
	t.sort(wn(!!r)), f = Lr(a, o, f), B$1(t, function(u) {
		f += u.vs.length, a.push(u.vs), i += u.barycenter * u.weight, d += u.weight, f = Lr(a, o, f);
	});
	var c = { vs: Lt(a) };
	return d && (c.barycenter = i / d, c.weight = d), c;
}
m(Ir, "sort");
function Lr(e, r, n) {
	for (var t; r.length && (t = Um(r)).i <= n;) r.pop(), e.push(t.vs), n++;
	return n;
}
m(Lr, "consumeUnsortable");
function wn(e) {
	return function(r, n) {
		return r.barycenter < n.barycenter ? -1 : r.barycenter > n.barycenter ? 1 : e ? n.i - r.i : r.i - n.i;
	};
}
m(wn, "compareWithBias");
function ye(e, r, n, t) {
	var o = e.children(r), a = e.node(r), i = a ? a.borderLeft : void 0, d = a ? a.borderRight : void 0, f = {};
	i && (o = Fr$1(o, function(_) {
		return _ !== i && _ !== d;
	}));
	var c = kr(e, o);
	B$1(c, function(_) {
		if (e.children(_.v).length) {
			var w = ye(e, _.v, n, t);
			f[_.v] = w, Object.prototype.hasOwnProperty.call(w, "barycenter") && gn(_, w);
		}
	});
	var u = Nr(c, n);
	_n(u, f);
	var h = Ir(u, t);
	if (i && (h.vs = Lt([
		i,
		h.vs,
		d
	]), e.predecessors(i).length)) {
		var p = e.node(e.predecessors(i)[0]), v = e.node(e.predecessors(d)[0]);
		Object.prototype.hasOwnProperty.call(h, "barycenter") || (h.barycenter = 0, h.weight = 0), h.barycenter = (h.barycenter * h.weight + p.order + v.order) / (h.weight + 2), h.weight += 2;
	}
	return h;
}
m(ye, "sortSubgraph");
function _n(e, r) {
	B$1(e, function(n) {
		n.vs = Lt(n.vs.map(function(t) {
			return r[t] ? r[t].vs : t;
		}));
	});
}
m(_n, "expandSubgraphs");
function gn(e, r) {
	ur$1(e.barycenter) ? (e.barycenter = r.barycenter, e.weight = r.weight) : (e.barycenter = (e.barycenter * e.weight + r.barycenter * r.weight) / (e.weight + r.weight), e.weight += r.weight);
}
m(gn, "mergeBarycenters");
function Pr(e) {
	var r = ue(e), n = Or(e, fd(1, r + 1), "inEdges"), t = Or(e, fd(r - 1, -1, -1), "outEdges"), o = xr(e);
	Sr(e, o);
	for (var a = Number.POSITIVE_INFINITY, i, d = 0, f = 0; f < 4; ++d, ++f) {
		yn(d % 2 ? n : t, d % 4 >= 2), o = j(e);
		var c = Er(e, o);
		c < a && (f = 0, i = Cu(o), a = c);
	}
	Sr(e, i);
}
m(Pr, "order");
function Or(e, r, n) {
	return Qm(r, function(t) {
		return br(e, t, n);
	});
}
m(Or, "buildLayerGraphs");
function yn(e, r) {
	var n = new Hr$1();
	B$1(e, function(t) {
		var o = t.graph().root, a = ye(t, o, n, r);
		B$1(a.vs, function(i, d) {
			t.node(i).order = d;
		}), yr(t, n, a.vs);
	});
}
m(yn, "sweepLayerGraphs");
function Sr(e, r) {
	B$1(r, function(n) {
		B$1(n, function(t, o) {
			e.node(t).order = o;
		});
	});
}
m(Sr, "assignOrder");
function Cr(e) {
	var r = En(e);
	B$1(e.graph().dummyChains, function(n) {
		for (var t = e.node(n), o = t.edgeObj, a = bn(e, r, o.v, o.w), i = a.path, d = a.lca, f = 0, c = i[f], u = !0; n !== o.w;) {
			if (t = e.node(n), u) {
				for (; (c = i[f]) !== d && e.node(c).maxRank < t.rank;) f++;
				c === d && (u = !1);
			}
			if (!u) {
				for (; f < i.length - 1 && e.node(c = i[f + 1]).minRank <= t.rank;) f++;
				c = i[f];
			}
			e.setParent(n, c), n = e.successors(n)[0];
		}
	});
}
m(Cr, "parentDummyChains");
function bn(e, r, n, t) {
	var o = [], a = [], i = Math.min(r[n].low, r[t].low), d = Math.max(r[n].lim, r[t].lim), f = n, c;
	do
		f = e.parent(f), o.push(f);
	while (f && (r[f].low > i || d > r[f].lim));
	for (c = f, f = t; (f = e.parent(f)) !== c;) a.push(f);
	return {
		path: o.concat(a.reverse()),
		lca: c
	};
}
m(bn, "findPath");
function En(e) {
	var r = {}, n = 0;
	function t(o) {
		var a = n;
		B$1(e.children(o), t), r[o] = {
			low: a,
			lim: n++
		};
	}
	return m(t, "dfs"), B$1(e.children(), t), r;
}
m(En, "postorder");
function xn(e, r) {
	var n = {};
	function t(o, a) {
		var i = 0, d = 0, f = o.length, c = Um(a);
		return B$1(a, function(u, h) {
			var p = Nn(e, u), v = p ? e.node(p).order : f;
			(p || u === c) && (B$1(a.slice(d, h + 1), function(_) {
				B$1(e.predecessors(_), function(w) {
					var m = e.node(w), g = m.order;
					(g < i || v < g) && !(m.dummy && e.node(_).dummy) && Rr(n, w, _);
				});
			}), d = h + 1, i = v);
		}), a;
	}
	return m(t, "visitLayer"), Nt(r, t), n;
}
m(xn, "findType1Conflicts");
function kn(e, r) {
	var n = {};
	function t(a, i, d, f, c) {
		var u;
		B$1(fd(i, d), function(h) {
			u = a[h], e.node(u).dummy && B$1(e.predecessors(u), function(p) {
				var v = e.node(p);
				v.dummy && (v.order < f || v.order > c) && Rr(n, p, u);
			});
		});
	}
	m(t, "scan");
	function o(a, i) {
		var d = -1, f, c = 0;
		return B$1(i, function(u, h) {
			if (e.node(u).dummy === "border") {
				var p = e.predecessors(u);
				p.length && (f = e.node(p[0]).order, t(i, c, h, d, f), c = h, d = f);
			}
			t(i, c, i.length, f, a.length);
		}), i;
	}
	return m(o, "visitLayer"), Nt(r, o), n;
}
m(kn, "findType2Conflicts");
function Nn(e, r) {
	if (e.node(r).dummy) return Zm(e.predecessors(r), function(n) {
		return e.node(n).dummy;
	});
}
m(Nn, "findOtherInnerSegmentNode");
function Rr(e, r, n) {
	if (r > n) {
		var t = r;
		r = n, n = t;
	}
	Object.prototype.hasOwnProperty.call(e, r) || Object.defineProperty(e, r, {
		enumerable: !0,
		configurable: !0,
		value: {},
		writable: !0
	});
	var o = e[r];
	Object.defineProperty(o, n, {
		enumerable: !0,
		configurable: !0,
		value: !0,
		writable: !0
	});
}
m(Rr, "addConflict");
function Ln(e, r, n) {
	if (r > n) {
		var t = r;
		r = n, n = t;
	}
	return !!e[r] && Object.prototype.hasOwnProperty.call(e[r], n);
}
m(Ln, "hasConflict");
function In(e, r, n, t) {
	var o = {}, a = {}, i = {};
	return B$1(r, function(d) {
		B$1(d, function(f, c) {
			o[f] = f, a[f] = f, i[f] = c;
		});
	}), B$1(r, function(d) {
		var f = -1;
		B$1(d, function(c) {
			var u = t(c);
			if (u.length) {
				u = dd(u, function(w) {
					return i[w];
				});
				for (var h = (u.length - 1) / 2, p = Math.floor(h), v = Math.ceil(h); p <= v; ++p) {
					var _ = u[p];
					a[c] === c && f < i[_] && !Ln(n, c, _) && (a[_] = c, a[c] = o[c] = o[_], f = i[_]);
				}
			}
		});
	}), {
		root: o,
		align: a
	};
}
m(In, "verticalAlignment");
function On(e, r, n, t, o) {
	var a = {}, i = Sn(e, r, n, o), d = o ? "borderLeft" : "borderRight";
	function f(h, p) {
		for (var v = i.nodes(), _ = v.pop(), w = {}; _;) w[_] ? h(_) : (w[_] = !0, v.push(_), v = v.concat(p(_))), _ = v.pop();
	}
	m(f, "iterate");
	function c(h) {
		a[h] = i.inEdges(h).reduce(function(p, v) {
			return Math.max(p, a[v.v] + i.edge(v));
		}, 0);
	}
	m(c, "pass1");
	function u(h) {
		var p = i.outEdges(h).reduce(function(_, w) {
			return Math.min(_, a[w.w] - i.edge(w));
		}, Number.POSITIVE_INFINITY), v = e.node(h);
		p !== Number.POSITIVE_INFINITY && v.borderType !== d && (a[h] = Math.max(a[h], p));
	}
	return m(u, "pass2"), f(c, i.predecessors.bind(i)), f(u, i.successors.bind(i)), B$1(t, function(h) {
		a[h] = a[n[h]];
	}), a;
}
m(On, "horizontalCompaction");
function Sn(e, r, n, t) {
	var o = new Hr$1(), a = e.graph(), i = Tn(a.nodesep, a.edgesep, t);
	return B$1(r, function(d) {
		var f;
		B$1(d, function(c) {
			var u = n[c];
			if (o.setNode(u), f) {
				var h = n[f], p = o.edge(h, u);
				o.setEdge(h, u, Math.max(i(e, c, f), p || 0));
			}
			f = c;
		});
	}), o;
}
m(Sn, "buildBlockGraph");
function Pn(e, r) {
	return El(Kr$1(r), function(n) {
		var t = Number.NEGATIVE_INFINITY, o = Number.POSITIVE_INFINITY;
		return rl(n, function(a, i) {
			var d = Mn(e, i) / 2;
			t = Math.max(a + d, t), o = Math.min(a - d, o);
		}), t - o;
	});
}
m(Pn, "findSmallestWidthAlignment");
function Cn(e, r) {
	var n = Kr$1(r), t = Cl(n), o = Tl(n);
	B$1(["u", "d"], function(a) {
		B$1(["l", "r"], function(i) {
			var d = a + i, f = e[d], c;
			if (f !== r) {
				var u = Kr$1(f);
				c = i === "l" ? t - Cl(u) : o - Tl(u), c && (e[d] = vl(f, function(h) {
					return h + c;
				}));
			}
		});
	});
}
m(Cn, "alignCoordinates");
function Rn(e, r) {
	return vl(e.ul, function(n, t) {
		if (r) return e[r.toLowerCase()][t];
		var o = dd(Qm(e, t));
		return (o[1] + o[2]) / 2;
	});
}
m(Rn, "balance");
function Tr(e) {
	var r = j(e), n = Sl(xn(e, r), kn(e, r)), t = {}, o;
	B$1(["u", "d"], function(i) {
		o = i === "u" ? r : Kr$1(r).reverse(), B$1(["l", "r"], function(d) {
			d === "r" && (o = Qm(o, function(h) {
				return Kr$1(h).reverse();
			}));
			var f = (i === "u" ? e.predecessors : e.successors).bind(e), c = In(e, o, n, f), u = On(e, o, c.root, c.align, d === "r");
			d === "r" && (u = vl(u, function(h) {
				return -h;
			})), t[i + d] = u;
		});
	});
	return Cn(t, Pn(e, t)), Rn(t, e.graph().align);
}
m(Tr, "positionX");
function Tn(e, r, n) {
	return function(t, o, a) {
		var i = t.node(o), d = t.node(a), f = 0, c;
		if (f += i.width / 2, Object.prototype.hasOwnProperty.call(i, "labelpos")) switch (i.labelpos.toLowerCase()) {
			case "l":
				c = -i.width / 2;
				break;
			case "r": c = i.width / 2;
		}
		if (c && (f += n ? c : -c), c = 0, f += (i.dummy ? r : e) / 2, f += (d.dummy ? r : e) / 2, f += d.width / 2, Object.prototype.hasOwnProperty.call(d, "labelpos")) switch (d.labelpos.toLowerCase()) {
			case "l":
				c = d.width / 2;
				break;
			case "r": c = -d.width / 2;
		}
		return c && (f += n ? c : -c), c = 0, f;
	};
}
m(Tn, "sep");
function Mn(e, r) {
	return e.node(r).width;
}
m(Mn, "width");
function Mr(e) {
	e = $(e), jn(e), el(Tr(e), function(r, n) {
		e.node(n).x = r;
	});
}
m(Mr, "position");
function jn(e) {
	var r = j(e), n = e.graph().ranksep, t = 0;
	B$1(r, function(o) {
		var a = Tl(Qm(o, function(i) {
			return e.node(i).height;
		}));
		B$1(o, function(i) {
			e.node(i).y = t + a / 2;
		}), t += a + n;
	});
}
m(jn, "positionY");
function xe(e, r) {
	var n = r && r.debugTiming ? Ze : $e;
	n("layout", () => {
		var t = n("  buildLayoutGraph", () => Wn(e));
		n("  runLayout", () => Dn(t, n)), n("  updateInputGraph", () => Bn(e, t));
	});
}
m(xe, "layout");
function Dn(e, r) {
	r("    makeSpaceForEdgeLabels", () => qn(e)), r("    removeSelfEdges", () => nt(e)), r("    acyclic", () => Ue(e)), r("    nestingGraph.run", () => wr(e)), r("    rank", () => ge($(e))), r("    injectEdgeLabelProxies", () => Hn(e)), r("    removeEmptyRanks", () => Ke(e)), r("    nestingGraph.cleanup", () => gr(e)), r("    normalizeRanks", () => Je(e)), r("    assignRankMinMax", () => Jn(e)), r("    removeEdgeLabelProxies", () => Kn(e)), r("    normalize.run", () => ir(e)), r("    parentDummyChains", () => Cr(e)), r("    addBorderSegments", () => rr(e)), r("    order", () => Pr(e)), r("    insertSelfEdges", () => tt(e)), r("    adjustCoordinateSystem", () => tr(e)), r("    position", () => Mr(e)), r("    positionSelfEdges", () => ot(e)), r("    removeBorderNodes", () => rt(e)), r("    normalize.undo", () => sr(e)), r("    fixupEdgeLabelCoords", () => $n(e)), r("    undoCoordinateSystem", () => or(e)), r("    translateGraph", () => Qn(e)), r("    assignNodeIntersects", () => Zn(e)), r("    reversePoints", () => et(e)), r("    acyclic.undo", () => We(e));
}
m(Dn, "runLayout");
function Bn(e, r) {
	B$1(e.nodes(), function(n) {
		var t = e.node(n), o = r.node(n);
		t && (t.x = o.x, t.y = o.y, r.children(n).length && (t.width = o.width, t.height = o.height));
	}), B$1(e.edges(), function(n) {
		var t = e.edge(n), o = r.edge(n);
		t.points = o.points, Object.prototype.hasOwnProperty.call(o, "x") && (t.x = o.x, t.y = o.y);
	}), e.graph().width = r.graph().width, e.graph().height = r.graph().height;
}
m(Bn, "updateInputGraph");
var Xn = [
	"nodesep",
	"edgesep",
	"ranksep",
	"marginx",
	"marginy"
];
var Gn = {
	ranksep: 50,
	edgesep: 20,
	nodesep: 50,
	rankdir: "tb"
};
var An = [
	"acyclicer",
	"ranker",
	"rankdir",
	"align"
];
var Fn = ["width", "height"];
var Vn = {
	width: 0,
	height: 0
};
var Yn = [
	"minlen",
	"weight",
	"width",
	"height",
	"labeloffset"
];
var zn = {
	minlen: 1,
	weight: 1,
	width: 0,
	height: 0,
	labeloffset: 10,
	labelpos: "r"
};
var Un = ["labelpos"];
function Wn(e) {
	var r = new Hr$1({
		multigraph: !0,
		compound: !0
	}), n = Ee(e.graph());
	return r.setGraph(Sl({}, Gn, be(n, Xn), kl(n, An))), B$1(e.nodes(), function(t) {
		var o = Ee(e.node(t));
		r.setNode(t, Lm(be(o, Fn), Vn)), r.setParent(t, e.parent(t));
	}), B$1(e.edges(), function(t) {
		var o = Ee(e.edge(t));
		r.setEdge(t, Sl({}, zn, be(o, Yn), kl(o, Un)));
	}), r;
}
m(Wn, "buildLayoutGraph");
function qn(e) {
	var r = e.graph();
	r.ranksep /= 2, B$1(e.edges(), function(n) {
		var t = e.edge(n);
		t.minlen *= 2, t.labelpos.toLowerCase() !== "c" && (r.rankdir === "TB" || r.rankdir === "BT" ? t.width += t.labeloffset : t.height += t.labeloffset);
	});
}
m(qn, "makeSpaceForEdgeLabels");
function Hn(e) {
	B$1(e.edges(), function(r) {
		var n = e.edge(r);
		if (n.width && n.height) {
			var t = e.node(r.v);
			I(e, "edge-proxy", {
				rank: (e.node(r.w).rank - t.rank) / 2 + t.rank,
				e: r
			}, "_ep");
		}
	});
}
m(Hn, "injectEdgeLabelProxies");
function Jn(e) {
	var r = 0;
	B$1(e.nodes(), function(n) {
		var t = e.node(n);
		t.borderTop && (t.minRank = e.node(t.borderTop).rank, t.maxRank = e.node(t.borderBottom).rank, r = Tl(r, t.maxRank));
	}), e.graph().maxRank = r;
}
m(Jn, "assignRankMinMax");
function Kn(e) {
	B$1(e.nodes(), function(r) {
		var n = e.node(r);
		n.dummy === "edge-proxy" && (e.edge(n.e).labelRank = n.rank, e.removeNode(r));
	});
}
m(Kn, "removeEdgeLabelProxies");
function Qn(e) {
	var r = Number.POSITIVE_INFINITY, n = 0, t = Number.POSITIVE_INFINITY, o = 0, a = e.graph(), i = a.marginx || 0, d = a.marginy || 0;
	function f(c) {
		var u = c.x, h = c.y, p = c.width, v = c.height;
		r = Math.min(r, u - p / 2), n = Math.max(n, u + p / 2), t = Math.min(t, h - v / 2), o = Math.max(o, h + v / 2);
	}
	m(f, "getExtremes"), B$1(e.nodes(), function(c) {
		f(e.node(c));
	}), B$1(e.edges(), function(c) {
		var u = e.edge(c);
		Object.prototype.hasOwnProperty.call(u, "x") && f(u);
	}), r -= i, t -= d, B$1(e.nodes(), function(c) {
		var u = e.node(c);
		u.x -= r, u.y -= t;
	}), B$1(e.edges(), function(c) {
		var u = e.edge(c);
		B$1(u.points, function(h) {
			h.x -= r, h.y -= t;
		}), Object.prototype.hasOwnProperty.call(u, "x") && (u.x -= r), Object.prototype.hasOwnProperty.call(u, "y") && (u.y -= t);
	}), a.width = n - r + i, a.height = o - t + d;
}
m(Qn, "translateGraph");
function Zn(e) {
	B$1(e.edges(), function(r) {
		var n = e.edge(r), t = e.node(r.v), o = e.node(r.w), a, i;
		n.points ? (a = n.points[0], i = n.points[n.points.length - 1]) : (n.points = [], a = o, i = t), n.points.unshift(fe(t, a)), n.points.push(fe(o, i));
	});
}
m(Zn, "assignNodeIntersects");
function $n(e) {
	B$1(e.edges(), function(r) {
		var n = e.edge(r);
		if (Object.prototype.hasOwnProperty.call(n, "x")) switch ((n.labelpos === "l" || n.labelpos === "r") && (n.width -= n.labeloffset), n.labelpos) {
			case "l":
				n.x -= n.width / 2 + n.labeloffset;
				break;
			case "r": n.x += n.width / 2 + n.labeloffset;
		}
	});
}
m($n, "fixupEdgeLabelCoords");
function et(e) {
	B$1(e.edges(), function(r) {
		var n = e.edge(r);
		n.reversed && n.points.reverse();
	});
}
m(et, "reversePointsForReversedEdges");
function rt(e) {
	B$1(e.nodes(), function(r) {
		if (e.children(r).length) {
			var n = e.node(r), t = e.node(n.borderTop), o = e.node(n.borderBottom), a = e.node(Um(n.borderLeft)), i = e.node(Um(n.borderRight));
			n.width = Math.abs(i.x - a.x), n.height = Math.abs(o.y - t.y), n.x = a.x + n.width / 2, n.y = t.y + n.height / 2;
		}
	}), B$1(e.nodes(), function(r) {
		e.node(r).dummy === "border" && e.removeNode(r);
	});
}
m(rt, "removeBorderNodes");
function nt(e) {
	B$1(e.edges(), function(r) {
		if (r.v === r.w) {
			var n = e.node(r.v);
			n.selfEdges || (n.selfEdges = []), n.selfEdges.push({
				e: r,
				label: e.edge(r)
			}), e.removeEdge(r);
		}
	});
}
m(nt, "removeSelfEdges");
function tt(e) {
	var r = j(e);
	B$1(r, function(n) {
		var t = 0;
		B$1(n, function(o, a) {
			var i = e.node(o);
			i.order = a + t, B$1(i.selfEdges, function(d) {
				I(e, "selfedge", {
					width: d.label.width,
					height: d.label.height,
					rank: i.rank,
					order: a + ++t,
					e: d.e,
					label: d.label
				}, "_se");
			}), delete i.selfEdges;
		});
	});
}
m(tt, "insertSelfEdges");
function ot(e) {
	B$1(e.nodes(), function(r) {
		var n = e.node(r);
		if (n.dummy === "selfedge") {
			var t = e.node(n.e.v), o = t.x + t.width / 2, a = t.y, i = n.x - o, d = t.height / 2;
			e.setEdge(n.e, n.label), e.removeNode(r), n.label.points = [
				{
					x: o + 2 * i / 3,
					y: a - d
				},
				{
					x: o + 5 * i / 6,
					y: a - d
				},
				{
					x: o + i,
					y: a
				},
				{
					x: o + 5 * i / 6,
					y: a + d
				},
				{
					x: o + 2 * i / 3,
					y: a + d
				}
			], n.label.x = n.x, n.label.y = n.y;
		}
	});
}
m(ot, "positionSelfEdges");
function be(e, r) {
	return vl(kl(e, r), Number);
}
m(be, "selectNumberAttrs");
function Ee(e) {
	var r = {};
	return B$1(e, function(n, t) {
		r[t.toLowerCase()] = n;
	}), r;
}
m(Ee, "canonicalize");
var jr = m((e, r, n) => Math.max(r, Math.min(n, e)), "clamp");
var Dr = m((e = "TB") => {
	switch (e) {
		case "BT": return "bottom";
		case "LR": return "right";
		case "RL": return "left";
		default: return "top";
	}
}, "getDefaultSelfLoopSide");
var at = m((e) => e === "flowchart" || e === "flowchart-v2" || e === "stateDiagram" || e === "er" || e === "classDiagram", "shouldMergeSelfLoopSegments");
var it = [
	"x",
	"y",
	"width",
	"height",
	"labelBBox",
	"intersect",
	"calcIntersect",
	"diff",
	"clusterNode"
];
var st = m((e, r, n, t, o) => {
	let a = [], i = /* @__PURE__ */ new Set();
	if (n.forEach(({ start: u, end: h }) => {
		u !== t && i.add(u), h !== t && i.add(h);
	}), i.forEach((u) => {
		let h = e.node(u);
		typeof h?.x == "number" && typeof h?.y == "number" && a.push(h);
	}), a.length === 0 && n.forEach(({ edge: u }) => {
		(u.points ?? []).forEach((h) => {
			typeof h?.x == "number" && typeof h?.y == "number" && a.push(h);
		});
	}), a.length === 0) return Dr(o);
	let d = a.reduce((u, h) => ({
		x: u.x + h.x / a.length,
		y: u.y + h.y / a.length
	}), {
		x: 0,
		y: 0
	}), f = d.x - r.x, c = d.y - r.y;
	return Math.abs(f) > Math.abs(c) ? f > 0 ? "right" : "left" : Math.abs(c) > 0 ? c > 0 ? "bottom" : "top" : Dr(o);
}, "getSelfLoopSide");
var dt = m((e, r = "top", n = 0, t = 0) => {
	let o = e.x, a = e.y - n, i = e.width / 2, d = e.height / 2, f = Math.max(36, Math.min(100, e.width * .8)), c = jr(Math.max(t, e.width * .35), 36, f), u = jr(Math.min(e.width, e.height) * .45, 24, 48);
	switch (r) {
		case "bottom": {
			let h = a + d;
			return [
				{
					x: o - c / 2,
					y: h
				},
				{
					x: o - c / 2,
					y: h + u
				},
				{
					x: o + c / 2,
					y: h + u
				},
				{
					x: o + c / 2,
					y: h
				}
			];
		}
		case "right": {
			let h = o + i;
			return [
				{
					x: h,
					y: a - c / 2
				},
				{
					x: h + u,
					y: a - c / 2
				},
				{
					x: h + u,
					y: a + c / 2
				},
				{
					x: h,
					y: a + c / 2
				}
			];
		}
		case "left": {
			let h = o - i;
			return [
				{
					x: h,
					y: a - c / 2
				},
				{
					x: h - u,
					y: a - c / 2
				},
				{
					x: h - u,
					y: a + c / 2
				},
				{
					x: h,
					y: a + c / 2
				}
			];
		}
		default: {
			let h = a - d;
			return [
				{
					x: o - c / 2,
					y: h
				},
				{
					x: o - c / 2,
					y: h - u
				},
				{
					x: o + c / 2,
					y: h - u
				},
				{
					x: o + c / 2,
					y: h
				}
			];
		}
	}
}, "getSelfLoopPoints");
var ft = m((e, r, n = "top", t = 0, o = {}) => {
	let i = e.x, d = e.y - t, f = o.width ?? 0, c = o.height ?? 0;
	switch (n) {
		case "bottom": return {
			x: i,
			y: Math.max(...r.map((u) => u.y)) + c / 2 + 4
		};
		case "right": return {
			x: Math.max(...r.map((u) => u.x)) + f / 2 + 4,
			y: d
		};
		case "left": return {
			x: Math.min(...r.map((u) => u.x)) - f / 2 - 4,
			y: d
		};
		default: return {
			x: i,
			y: Math.min(...r.map((u) => u.y)) - c / 2 - 4
		};
	}
}, "getSelfLoopLabelPosition");
var Xr = m((e, r = 0, { mergeSelfLoops: n = !0 } = {}) => {
	let t = /* @__PURE__ */ new Map(), o = [], a = e.graph()?.rankdir;
	return e.edges().forEach((i) => {
		let d = e.edge(i);
		if (n && d.selfLoop) {
			let f = d.selfLoop.id;
			t.has(f) || t.set(f, []), t.get(f).push({
				edge: d,
				start: i.v,
				end: i.w
			});
		} else o.push({
			edge: d,
			start: i.v,
			end: i.w
		});
	}), t.forEach((i) => {
		if (i.length !== 3) {
			i.forEach((g) => o.push(g));
			return;
		}
		i.sort((g, R) => g.edge.selfLoop.order - R.edge.selfLoop.order);
		let [d, f, c] = i, u = d.edge.originalEdge ?? f.edge.originalEdge ?? c.edge.originalEdge ?? f.edge, h = e.node(u.start);
		if (!h) {
			i.forEach((g) => o.push(g));
			return;
		}
		let p = {
			width: f.edge.width,
			height: f.edge.height
		}, v = st(e, h, i, u.start, a), _ = dt(h, v, r, p.width ?? 0), w = ft(h, _, v, r, p), m = {
			...f.edge,
			...u,
			id: u.id,
			points: _,
			start: u.start,
			end: u.end,
			x: w.x,
			y: w.y,
			width: p.width,
			height: p.height,
			labelStyle: f.edge.labelStyle,
			fromCluster: d.edge.fromCluster ?? f.edge.fromCluster ?? c.edge.fromCluster,
			toCluster: d.edge.toCluster ?? f.edge.toCluster ?? c.edge.toCluster
		};
		delete m.selfLoop, delete m.originalEdge, o.push({
			edge: m,
			start: m.start,
			end: m.end
		});
	}), o;
}, "getEdgesToRender");
var Gr = m(async ({ element: e, graph: r, diagramType: n, id: t, parentCluster: o, siteConfig: a }) => {
	let i = r.graph().rankdir;
	pt$1.trace("Dir in recursive render - dir:", i);
	let { clusters: d, edgePaths: f, edgeLabels: c$2, nodes: u, rootGroups: h } = I$1(e, { edgePathsClass: "edgePaths" });
	r.nodes() ? pt$1.info("Recursive render XXX", r.nodes()) : pt$1.info("No nodes found for", r), r.edges().length > 0 && pt$1.info("Recursive edges", r.edge(r.edges()[0]));
	let p = at(n);
	await Promise.all(r.nodes().map(async function(w) {
		let m = r.node(w);
		if (o !== void 0) {
			let g = JSON.parse(JSON.stringify(o.clusterData));
			pt$1.trace(`Setting data for parent cluster XXX
 Node.id = `, w, `
 data=`, g.height, `
Parent cluster`, o.height), r.setNode(o.id, g), r.parent(w) || (pt$1.trace("Setting parent", w, o.id), r.setParent(w, o.id, g));
		}
		if (pt$1.info("(Insert) Node XXX" + w + ": " + JSON.stringify(r.node(w))), m?.clusterNode) {
			pt$1.info("Cluster identified XBX", w, m.width, r.node(w));
			let { ranksep: g, nodesep: R } = r.graph();
			m.graph.setGraph({
				...m.graph.graph(),
				ranksep: g + 25,
				nodesep: R
			});
			let ke = await pt({
				element: u,
				graph: m.graph,
				diagramType: n,
				id: t,
				parentCluster: r.node(w),
				siteConfig: a
			}), Ne = ke.elem;
			P(m, Ne), m.diff = ke.diff || 0, pt$1.info("New compound node after recursive render XAX", w, "width", m.width, "height", m.height), G(Ne, m);
		} else r.children(w).length > 0 ? (pt$1.trace("Cluster - the non recursive path XBX", w, m.id, m, m.width, "Graph:", r), pt$1.trace(x(m.id, r)), c.set(m.id, {
			id: x(m.id, r),
			node: m
		})) : (pt$1.trace("Node - the non recursive path XAX", w, u, r.node(w), i), await te(u, r.node(w), {
			config: a,
			dir: i
		}));
	})), await m(async () => {
		let w = r.edges().map(async function(m) {
			let g = r.edge(m.v, m.w, m.name);
			if (pt$1.info("Edge " + m.v + " -> " + m.w + ": " + JSON.stringify(m)), pt$1.info("Edge " + m.v + " -> " + m.w + ": ", m, " ", JSON.stringify(r.edge(m))), pt$1.info("Fix", c, "ids:", m.v, m.w, "Translating: ", c.get(m.v), c.get(m.w)), p && g.selfLoop) {
				if (g.selfLoop.order !== 1) return;
				let R = {
					...g.originalEdge,
					...g,
					id: g.selfLoop.id,
					startLabelLeft: g.originalEdge?.startLabelLeft ?? g.startLabelLeft,
					startLabelRight: g.originalEdge?.startLabelRight ?? g.startLabelRight,
					endLabelLeft: g.originalEdge?.endLabelLeft ?? g.endLabelLeft,
					endLabelRight: g.originalEdge?.endLabelRight ?? g.endLabelRight
				};
				await Va(c$2, R), g.width = R.width, g.height = R.height, g.labelStyle = R.labelStyle;
				return;
			}
			await Va(c$2, g);
		});
		await Promise.all(w);
	}, "processEdges")();
	let { subGraphTitleTotalMargin: _ } = c$1(a);
	return {
		elem: h,
		graph: r,
		groups: {
			clusters: d,
			edgePaths: f,
			edgeLabels: c$2,
			nodes: u,
			rootGroups: h
		},
		diagramType: n,
		id: t,
		mergeSelfLoops: p,
		subGraphTitleTotalMargin: _
	};
}, "measureDagreGraph");
var Ar = m((e) => {
	pt$1.info("############################################# XXX"), pt$1.info("###                Layout                 ### XXX"), pt$1.info("############################################# XXX"), xe(e);
}, "runDagreGraphLayout");
var ct = m((e, r, n) => {
	let t = e.node(r);
	if (!t) return;
	let o = { ...t };
	return t?.clusterNode ? o.y = (t.y ?? 0) + n : e.children(r).length > 0 ? o.height = (t.height ?? 0) + n : o.y = (t.y ?? 0) + n / 2, o;
}, "normalizeDagreNode");
var Br = m((e, r) => {
	it.forEach((n) => {
		r[n] !== void 0 && (e[n] = r[n]);
	});
}, "applyDagreNodeLayout");
var ut = m((e, r, n, t) => ({
	...e,
	start: e.start ?? r,
	end: e.end ?? n,
	points: (e.points ?? []).map((o) => ({
		...o,
		y: typeof o.y == "number" ? o.y + t : o.y
	}))
}), "normalizeDagreEdge");
var lt = m((e, r) => {
	let { graph: n, mergeSelfLoops: t, subGraphTitleTotalMargin: o = 0 } = r, a = new Map(e.nodes.map((d) => [d.id, d]));
	Se(n).forEach((d) => {
		let f = ct(n, d, o);
		if (!f) return;
		Br(n.node(d), f);
		let c = a.get(d);
		c && Br(c, f);
	});
	let i = o / 2;
	return e.edges = Xr(n, i, { mergeSelfLoops: t }).map(({ edge: d, start: f, end: c }) => ut(d, f, c, i)), e;
}, "applyDagreLayoutResult");
var ht = m(async ({ elem: e, graph: r, groups: { clusters: n, edgePaths: t }, diagramType: o, id: a, mergeSelfLoops: i, subGraphTitleTotalMargin: d$1 }) => {
	let f = 0;
	await Promise.all(Se(r).map(async function(h) {
		let p = r.node(h);
		if (pt$1.info("Position XBX => " + h + ": (" + p.x, "," + p.y, ") width: ", p.width, " height: ", p.height), p?.clusterNode) p.y += d$1, pt$1.info("A tainted cluster node XBX1", h, p.id, p.width, p.height, p.x, p.y, r.parent(h)), c.get(p.id).node = p, d(p);
		else if (r.children(h).length > 0) {
			pt$1.info("A pure cluster node XBX1", h, p.id, p.x, p.y, p.width, p.height, r.parent(h)), p.height += d$1, r.node(p.parentId);
			let v = p?.padding / 2 || 0, _ = p?.labelBBox?.height || 0, w = _ - v || 0;
			pt$1.debug("OffsetY", w, "labelHeight", _, "halfPadding", v), await Kt(n, p), c.get(p.id).node = p;
		} else {
			let v = r.node(p.parentId);
			p.y += d$1 / 2, pt$1.info("A regular node XBX1 - using the padding", p.id, "parent", p.parentId, p.width, p.height, p.x, p.y, "offsetY", p.offsetY, "parent", v, v?.offsetY, p), d(p);
		}
	}));
	let c$3 = d$1 / 2;
	return Xr(r, c$3, { mergeSelfLoops: i }).forEach(function({ edge: h, start: p, end: v }) {
		pt$1.info("Edge " + p + " -> " + v + ": " + JSON.stringify(h), h), h.points.forEach((g) => g.y += c$3);
		let _ = r.node(p), w = r.node(v), m = Za(t, h, c, o, _, w, a);
		Qa(h, m);
	}), r.nodes().forEach(function(h) {
		let p = r.node(h);
		pt$1.info(h, p.type, p.diff), p.isGroup && (f = p.diff);
	}), pt$1.warn("Returning from recursive render XAX", e, f), {
		elem: e,
		diff: f
	};
}, "paintDagreLayoutCore");
var pt = m(async (e) => {
	let r = await Gr(e);
	return Ar(r.graph), await ht(r);
}, "renderDagreSubgraph");
var Fr = m((e) => {
	let r = new Hr$1({
		multigraph: !0,
		compound: !0
	}).setGraph({
		rankdir: e.direction,
		nodesep: e.config?.nodeSpacing || e.nodeSpacing || e.config?.flowchart?.nodeSpacing,
		ranksep: e.config?.rankSpacing || e.rankSpacing || e.config?.flowchart?.rankSpacing,
		marginx: 8,
		marginy: 8
	}).setDefaultEdgeLabel(function() {
		return {};
	});
	return e.nodes.forEach((n) => {
		r.setNode(n.id, { ...n }), n.parentId && r.setParent(n.id, n.parentId);
	}), pt$1.debug("Edges:", e.edges), e.edges.forEach((n) => {
		if (n.start === n.end) {
			let t = n.start, o = t + "---" + t + "---1", a = t + "---" + t + "---2", i = r.node(t);
			r.setNode(o, {
				domId: o,
				id: o,
				parentId: i.parentId,
				labelStyle: "",
				label: "",
				padding: 0,
				shape: "labelRect",
				style: "",
				width: 10,
				height: 10
			}), r.setParent(o, i.parentId), r.setNode(a, {
				domId: a,
				id: a,
				parentId: i.parentId,
				labelStyle: "",
				padding: 0,
				shape: "labelRect",
				label: "",
				style: "",
				width: 10,
				height: 10
			}), r.setParent(a, i.parentId);
			let d = structuredClone(n), f = structuredClone(n), c = structuredClone(n), u = structuredClone(n);
			f.originalEdge = d, f.selfLoop = {
				id: d.id,
				order: 0
			}, c.originalEdge = d, c.selfLoop = {
				id: d.id,
				order: 1
			}, u.originalEdge = d, u.selfLoop = {
				id: d.id,
				order: 2
			}, f.label = "", f.arrowTypeEnd = "none", f.endLabelLeft = "", f.endLabelRight = "", f.startLabelLeft = "", f.id = t + "-cyclic-special-1", c.startLabelRight = "", c.startLabelLeft = "", c.endLabelLeft = "", c.endLabelRight = "", c.arrowTypeStart = "none", c.arrowTypeEnd = "none", c.id = t + "-cyclic-special-mid", u.label = "", u.startLabelRight = "", u.startLabelLeft = "", u.arrowTypeStart = "none", i.isGroup && (f.fromCluster = t, u.toCluster = t), u.id = t + "-cyclic-special-2", u.arrowTypeStart = "none", r.setEdge(t, o, f, t + "-cyclic-special-0"), r.setEdge(o, a, c, t + "-cyclic-special-1"), r.setEdge(a, t, u, t + "-cyclic-special-2");
		} else r.setEdge(n.start, n.end, { ...n }, n.id);
	}), De(r), { graph: r };
}, "prepareLayoutForDagre");
var mt = m(async (e, { element: r, preparedLayout: n }) => {
	let t = n ?? Fr(e), o = We$1(), a = await Gr({
		element: r,
		graph: t.graph,
		diagramType: e.type,
		id: e.diagramId,
		parentCluster: void 0,
		siteConfig: o
	});
	return t.measuredLayout = a, a;
}, "measureDagreLayout");
var vt = m((e, r) => {
	let n = r.preparedLayout?.measuredLayout;
	if (!n) throw new Error("runDagreLayoutCore requires measureDagreLayout to run first");
	return Ar(n.graph), lt(e, n), n;
}, "runDagreLayoutCore");
var wt = m((e, { measure: r }) => Se(r.graph).map((n) => r.graph.node(n)).filter(Boolean), "getDagrePaintNodes");
var _t = m((e, r, { measure: n }) => e ? n.graph.node(e) : void 0, "getDagreEdgeNode");
var ti = _e$1({
	prepareLayout: Fr,
	measureLayout: mt,
	runLayoutCore: vt,
	paintOptions: {
		clusterDb: c,
		getNodes: wt,
		getEdgeNode: _t,
		skipNode: m((e, { measure: r }) => !r.graph.hasNode(e.id), "skipNode"),
		isCluster: m((e, { measure: r }) => r.graph.hasNode(e.id) && (r.graph.children(e.id) ?? []).length > 0, "isCluster")
	}
});
export { lt as applyDagreLayoutResult, Xr as getEdgesToRender, mt as measureDagreLayout, Fr as prepareLayoutForDagre, ti as render, vt as runDagreLayoutCore, at as shouldMergeSelfLoopSegments };
