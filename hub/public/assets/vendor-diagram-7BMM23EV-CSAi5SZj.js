import { t as c } from "./vendor-chunk-N3CUNPOK-CFcWaQV5.js";
import { j as m } from "./vendor-chunk-G35KUZXD-CfsD4Pfm.js";
import { t as s } from "./vendor-chunk-ZJBQKVUR-mn-58nvH.js";
import { o as d } from "./vendor-mermaid.esm.min-xKpn4S4K.js";
import { i as Rt, r as Jt } from "./vendor-chunk-JMS3MFCX-CMj2V9dg.js";
import { o as Lr } from "./vendor-chunk-3A3SYRXV-CQDOQeFz.js";
import "./vendor-chunk-VHEAKMU3-D515Wz0b.js";
import { G as el, J as ie$1, L as bt, N as ai, P as al, ct as tl, et as ll, it as ol, ot as rl, q as hl, st as sl } from "./vendor-chunk-OI4SXON4-BjgtbNhT.js";
import { q as pt } from "./vendor-chunk-NXZFCOWJ-CiwQXcem.js";
import { t as m$1 } from "./vendor-chunk-V3YWWTDH-DjpYRkQQ.js";
// node_modules/.pnpm/mermaid@12.4.1/node_modules/mermaid/dist/chunks/mermaid.esm.min/diagram-7BMM23EV.mjs
var q = /[─━│┃└┗├┣]/;
var Y = /[└┗├┣]/;
var ne = /[─━]/;
var X = /^[\s│┃]+$/;
var z = /^\s*(title[\t ]|accTitle[\t ]*:|accDescr[\t ]*[:{])/;
var W = /^\s*%%/;
var re = "    ";
function ie(n) {
	return n.some((t) => q.test(t));
}
m$1(ie, "isBoxDrawingFormat");
function oe(n) {
	for (let t of n) {
		let e = Y.exec(t);
		if (e?.index && e.index > 0) return e.index;
	}
	return 4;
}
m$1(oe, "inferSegmentWidth");
function F(n, t) {
	return n.replace(/\bline\s+(\d+)\b/gi, (e, r) => {
		let s = parseInt(r, 10), i = t.get(s);
		return i ? `line ${i}` : e;
	});
}
m$1(F, "remapErrorLines");
function U(n) {
	let t = n.split(`
`), e = /* @__PURE__ */ new Map(), r = -1;
	for (let [g, c] of t.entries()) if (c.trim() === "treeView-beta") {
		r = g;
		break;
	}
	if (r === -1) return {
		text: n,
		lineMap: e
	};
	let s = [];
	for (let g = r + 1; g < t.length; g++) {
		let c = t[g];
		c.trim() === "" || W.test(c) || z.test(c) || X.test(c) || s.push(c.replace(/\t/g, "    "));
	}
	if (!ie(s)) return {
		text: n,
		lineMap: e
	};
	let i = oe(s), o = [], a = 0;
	for (let g = 0; g <= r; g++) o.push(t[g]), a++, e.set(a, g + 1);
	for (let g = r + 1; g < t.length; g++) {
		let c = t[g], p = c.trim(), m = g + 1;
		if (p === "") {
			o.push(c), a++, e.set(a, m);
			continue;
		}
		if (W.test(c)) {
			o.push(c), a++, e.set(a, m);
			continue;
		}
		if (z.test(c)) {
			o.push(c), a++, e.set(a, m);
			continue;
		}
		if (X.test(c)) continue;
		let d = c.replace(/\t/g, "    "), u = Y.exec(d);
		if (u?.index !== void 0) {
			let f = u.index, w = Math.round(f / i) + 1, h = f + 1;
			for (; h < d.length && ne.test(d[h]);) h++;
			for (; h < d.length && d[h] === " ";) h++;
			let y = d.slice(h).trimEnd();
			if (!y) throw new Error(`Line ${m}: Empty node \u2014 expected a filename or directory name after the box-drawing prefix`);
			let te = re.repeat(w);
			o.push(te + y), a++, e.set(a, m);
		} else {
			if (/^[\s─━│┃└┗├┣]+$/.test(d)) continue;
			if (q.test(d)) o.push(c), a++, e.set(a, m);
			else {
				if (/^\s+/.test(d)) throw new Error(`Line ${m}: Unexpected indentation without box-drawing characters. In box-drawing format, use \u251C\u2500\u2500 or \u2514\u2500\u2500 prefixes for indented nodes.`);
				o.push(c), a++, e.set(a, m);
			}
		}
	}
	return {
		text: o.join(`
`),
		lineMap: e
	};
}
m$1(U, "preprocessBoxDrawing");
var x = new s(() => ({
	cnt: 1,
	stack: [{
		id: 0,
		level: -1,
		name: "/",
		nodeType: "directory",
		children: []
	}]
}));
var se = m$1(() => {
	x.reset(), rl();
}, "clear");
var ae = m$1(() => x.records.stack[0], "getRoot");
var ce = m$1(() => x.records.cnt, "getCount");
var de = ie$1.treeView;
var le = m$1(() => Lr(de, ai().treeView), "getConfig");
var D = {
	clear: se,
	addNode: m$1((n, t, e, r, s, i) => {
		for (; n <= x.records.stack[x.records.stack.length - 1].level;) x.records.stack.pop();
		let o = {
			id: x.records.cnt++,
			level: n,
			name: t,
			nodeType: e,
			icon: s,
			cssClass: r,
			description: i,
			children: []
		};
		x.records.stack[x.records.stack.length - 1].children.push(o), x.records.stack.push(o);
	}, "addNode"),
	getRoot: ae,
	getCount: ce,
	getConfig: le,
	getAccTitle: el,
	getAccDescription: al,
	getDiagramTitle: hl,
	setAccDescription: sl,
	setAccTitle: ol,
	setDiagramTitle: ll
};
var ge = m$1((n) => {
	c(n, D);
	for (let t of n.nodes) {
		let e = typeof t.indent == "number" ? t.indent : 0, r = t.name, s = r.endsWith("/");
		s && (r = r.slice(0, -1));
		let i = s ? "directory" : "file", o = t.classAnnotation || void 0, a = t.iconAnnotation, g = a !== void 0 ? a || "none" : void 0, c = t.descAnnotation || void 0, p = c ? bt(c, ai()) : void 0;
		D.addNode(e, r, i, o, g, p);
	}
}, "populate");
var Z = { parse: m$1(async (n) => {
	let { text: t, lineMap: e } = U(n);
	try {
		let r = await m("treeView", t);
		pt.debug(r), ge(r);
	} catch (r) {
		throw e.size > 0 && r instanceof Error && (r.message = F(r.message, e)), r;
	}
}, "parse") };
var b = {
	prefix: "mermaid-treeview",
	height: 24,
	width: 24,
	icons: {
		folder: { body: "<path fill=\"currentColor\" d=\"M10.59 4.59A2 2 0 0 0 9.17 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.17z\"/>" },
		file: { body: "<path fill=\"currentColor\" fill-rule=\"evenodd\" d=\"M6 2a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8.83a2 2 0 0 0-.59-1.42l-4.82-4.82A2 2 0 0 0 13.17 2H6Zm7.5 1.9l4.6 4.6h-3.6a1 1 0 0 1-1-1V3.9Z\" clip-rule=\"evenodd\"/>" }
	}
};
function fe(n, t) {
	let e = t?.filenameIcons?.[n];
	if (e) return e;
	let r = n.lastIndexOf(".");
	if (r > 0) {
		let s = n.substring(r).toLowerCase(), i = t?.extensionIcons;
		return i?.[s] ?? i?.[s.slice(1)];
	}
}
m$1(fe, "detectIcon");
function J(n, t) {
	return n.includes(":") ? n : n in b.icons || !t ? `${b.prefix}:${n}` : `${t}:${n}`;
}
m$1(J, "qualifyIcon");
function I(n, t) {
	if (n.icon !== "none") {
		if (n.icon) return J(n.icon, t.defaultIconPack);
		if (t.showIcons) {
			if (n.nodeType === "file") {
				let e = fe(n.name, t);
				if (e === "none") return;
				if (e) return J(e, t.defaultIconPack);
			}
			return `${b.prefix}:${n.nodeType === "directory" ? "folder" : "file"}`;
		}
	}
}
m$1(I, "getNodeIcon");
Rt([{
	name: b.prefix,
	icons: b
}]);
var N = 14;
var he = 4;
var ue = 16;
var we = m$1(async (n, t) => {
	let e = [], r = m$1((i) => {
		let o = I(i, t);
		o && e.push({
			icon: o,
			node: i
		}), i.children.forEach(r);
	}, "collect");
	r(n);
	let s = await Promise.all(e.map(async ({ icon: i, node: o }) => ({
		id: o.id,
		svg: await Jt(i, {
			height: N,
			width: N
		})
	})));
	return new Map(s.map(({ id: i, svg: o }) => [i, o]));
}, "resolveNodeIcons");
var xe = m$1((n, t, e, r, s, i) => {
	let o = r.append("g"), a = "treeView-node-label";
	e.nodeType === "directory" && (a += " treeView-node-dir"), e.cssClass && (a += ` ${e.cssClass}`);
	let g = N + he, c = I(e, s), p = c !== void 0;
	c && o.append("g").attr("class", "treeView-node-icon").attr("transform", `translate(${n + s.paddingX}, ${t + s.paddingY})`).html(i.get(e.id) ?? "");
	let m = o.append("text").text(e.name).attr("dominant-baseline", "middle").attr("class", a), { height: d, width: u } = m.node().getBBox(), f = d + s.paddingY * 2, w = n + s.paddingX + (p ? g : 0);
	m.attr("x", w), m.attr("y", t + f / 2);
	let h = w + u;
	return e.BBox = {
		x: n,
		y: t,
		width: u + s.paddingX * 2 + (p ? g : 0),
		height: f
	}, e.cssClass?.split(/\s+/).includes("highlight") && o.insert("rect", ":first-child").attr("x", n).attr("y", t + 1).attr("width", 0).attr("height", f - 2).attr("rx", 3).attr("class", "treeView-highlight-bg"), {
		node: e,
		nodeGroup: o,
		labelRightEdge: h,
		centerY: t + f / 2
	};
}, "positionLabel");
var K = m$1((n, t, e, r, s, i) => n.append("line").attr("x1", t).attr("y1", e).attr("x2", r).attr("y2", s).attr("stroke-width", i).attr("class", "treeView-node-line"), "positionLine");
var ye = m$1((n, t, e, r) => {
	let s = 0, i = 0, o = [], a = m$1((p, m, d, u) => {
		let f = u * (d.rowIndent + d.paddingX), w = xe(f, s, m, p, d, r);
		o.push(w);
		let { height: h, width: y } = m.BBox;
		K(p, f - d.rowIndent, s + h / 2, f, s + h / 2, d.lineThickness), i = Math.max(i, f + y), s += h;
	}, "drawNode"), g = m$1((p, m = 0) => {
		a(n, p, e, m), p.children.forEach((w) => {
			g(w, m + 1);
		});
		let { x: d, y: u, height: f } = p.BBox;
		if (p.children.length) {
			let { y: w, height: h } = p.children[p.children.length - 1].BBox;
			K(n, d + e.paddingX, u + f, d + e.paddingX, w + h / 2 + e.lineThickness / 2, e.lineThickness);
		}
	}, "processNode");
	g(t);
	let c = o.filter((p) => p.node.description);
	if (c.length > 0) {
		let m = Math.max(...o.map((d) => d.labelRightEdge)) + ue;
		for (let d of c) {
			let f = d.nodeGroup.append("text").text(d.node.description).attr("dominant-baseline", "middle").attr("class", "treeView-node-description").attr("x", m).attr("y", d.centerY).node().getBBox();
			i = Math.max(i, m + f.width + e.paddingX);
		}
	}
	for (let p of o) if (p.node.cssClass?.split(/\s+/).includes("highlight")) {
		let m = p.nodeGroup.select(".treeView-highlight-bg");
		if (!m.empty()) {
			let d = i - p.node.BBox.x + 8;
			m.attr("width", d), i = Math.max(i, p.node.BBox.x + d + 2);
		}
	}
	return {
		totalHeight: s,
		totalWidth: i
	};
}, "drawTree");
var Q = { draw: m$1(async (n, t, e, r) => {
	pt.debug(`Rendering treeView diagram
` + n);
	let s = r.db, i = s.getRoot(), o = s.getConfig(), a = d(t), g = a.append("g");
	g.attr("class", "tree-view");
	let { totalHeight: p, totalWidth: m } = ye(g, i, o, await we(i, o));
	a.attr("viewBox", `-${o.lineThickness / 2} 0 ${m} ${p}`), tl(a, p, m, o.useMaxWidth);
}, "draw") };
var Ve = {
	labelFontSize: "16px",
	labelColor: "black",
	lineColor: "black",
	iconColor: "#546e7a",
	descriptionColor: "#6a9955",
	highlightBg: "rgba(255, 193, 7, 0.15)",
	highlightStroke: "#ffc107"
};
var it = {
	db: D,
	renderer: Q,
	parser: Z,
	styles: m$1(({ treeView: n }) => {
		let { labelFontSize: t, labelColor: e, lineColor: r, iconColor: s, descriptionColor: i, highlightBg: o, highlightStroke: a } = Lr(Ve, n);
		return `
    .treeView-node-label {
        font-size: ${t};
        fill: ${e};
        white-space: pre;
    }
    .treeView-node-dir {
        font-weight: bold;
    }
    .treeView-node-line {
        stroke: ${r};
    }
    .treeView-node-icon {
        color: ${s};
    }
    .treeView-node-description {
        font-size: ${t};
        fill: ${i};
        font-style: italic;
        white-space: pre;
    }
    .treeView-highlight-bg {
        fill: ${o};
        stroke: ${a};
        stroke-width: 1;
    }
    `;
	}, "styles")
};
export { it as diagram };
