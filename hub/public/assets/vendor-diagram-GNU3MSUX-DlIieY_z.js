import { t as c } from "./vendor-chunk-N3CUNPOK-CFcWaQV5.js";
import { j as m } from "./vendor-chunk-G35KUZXD-CDGuyBWb.js";
import { o as d } from "./vendor-mermaid.esm.min-Dmbtb-uV.js";
import { o as Lr } from "./vendor-chunk-3A3SYRXV-Cl6W7GR9.js";
import "./vendor-chunk-VHEAKMU3-D515Wz0b.js";
import { G as el, J as ie, N as ai, P as al, ct as tl, et as ll, g as Go, it as ol, ot as rl, q as hl, st as sl } from "./vendor-chunk-OI4SXON4-CPJ6Dz4w.js";
import { q as pt } from "./vendor-chunk-NXZFCOWJ-CiwQXcem.js";
import { t as m$1 } from "./vendor-chunk-V3YWWTDH-DjpYRkQQ.js";
// node_modules/.pnpm/mermaid@12.4.1/node_modules/mermaid/dist/chunks/mermaid.esm.min/diagram-GNU3MSUX.mjs
var f = {
	showLegend: !0,
	ticks: 5,
	max: null,
	min: 0,
	graticule: "circle"
};
var D = 32;
var I = {
	axes: [],
	curves: [],
	options: f
};
var g = structuredClone(I);
var W = ie.radar;
var H = m$1(() => Lr({
	...W,
	...ai().radar
}), "getConfig");
var E = m$1(() => g.axes, "getAxes");
var U = m$1(() => g.curves, "getCurves");
var N = m$1(() => g.options, "getOptions");
var X = m$1((e) => {
	g.axes = e.map((t) => ({
		name: t.name,
		label: t.label ?? t.name
	}));
}, "setAxes");
var K = m$1((e) => {
	g.curves = e.map((t) => ({
		name: t.name,
		label: t.label ?? t.name,
		entries: Y(t.entries)
	}));
}, "setCurves");
var Y = m$1((e) => {
	if (e[0].axis == null) return e.map((r) => r.value);
	let t = E();
	if (t.length === 0) throw new Error("Axes must be populated before curves for reference entries");
	return t.map((r) => {
		let a = e.find((o) => o.axis?.$refText === r.name);
		if (a === void 0) throw new Error("Missing entry for axis " + r.label);
		return a.value;
	});
}, "computeCurveEntries");
var x = {
	getAxes: E,
	getCurves: U,
	getOptions: N,
	setAxes: X,
	setCurves: K,
	setOptions: m$1((e) => {
		let t = e.reduce((r, a) => (r[a.name] = a, r), {});
		g.options = {
			showLegend: t.showLegend?.value ?? f.showLegend,
			ticks: t.ticks?.value ?? f.ticks,
			max: t.max?.value ?? f.max,
			min: t.min?.value ?? f.min,
			graticule: t.graticule?.value ?? f.graticule
		}, g.options.ticks > D && (pt.warn(`Radar diagram ticks (${g.options.ticks}) exceeds maximum allowed (${D}). Using ${D} instead.`), g.options.ticks = D);
	}, "setOptions"),
	getConfig: H,
	clear: m$1(() => {
		rl(), g = structuredClone(I);
	}, "clear"),
	setAccTitle: ol,
	getAccTitle: el,
	setDiagramTitle: ll,
	getDiagramTitle: hl,
	getAccDescription: al,
	setAccDescription: sl
};
var Q = m$1((e) => {
	c(e, x);
	let { axes: t, curves: r, options: a } = e;
	x.setAxes(t), x.setCurves(r), x.setOptions(a);
}, "populate");
var F = { parse: m$1(async (e) => {
	let t = await m("radar", e);
	pt.debug(t), Q(t);
}, "parse") };
var tt = m$1((e, t, r, a) => {
	let o = a.db, c = o.getAxes(), m = o.getCurves(), i = o.getOptions(), s = o.getConfig(), l = o.getDiagramTitle(), d$1 = rt(d(t), s), u = i.max ?? Math.max(...m.map((b) => Math.max(...b.entries))), h = i.min, y = Math.min(s.width, s.height) / 2;
	et(d$1, c, y, i.ticks, i.graticule), at(d$1, c, y, s), ot(d$1, c, m, h, u, i.graticule, s), st(d$1, m, i.showLegend, s), d$1.append("text").attr("class", "radarTitle").text(l).attr("x", 0).attr("y", -s.height / 2 - s.marginTop);
}, "draw");
var rt = m$1((e, t) => {
	let r = t.width + t.marginLeft + t.marginRight, a = t.height + t.marginTop + t.marginBottom, o = {
		x: t.marginLeft + t.width / 2,
		y: t.marginTop + t.height / 2
	};
	return tl(e, a, r, t.useMaxWidth ?? !0), e.attr("viewBox", `0 0 ${r} ${a}`).attr("overflow", "visible"), e.append("g").attr("transform", `translate(${o.x}, ${o.y})`);
}, "drawFrame");
var et = m$1((e, t, r, a, o) => {
	if (o === "circle") for (let c = 0; c < a; c++) {
		let m = r * (c + 1) / a;
		e.append("circle").attr("r", m).attr("class", "radarGraticule");
	}
	else if (o === "polygon") {
		let c = t.length;
		for (let m = 0; m < a; m++) {
			let i = r * (m + 1) / a, s = t.map((l, p) => {
				let d = 2 * p * Math.PI / c - Math.PI / 2;
				return `${i * Math.cos(d)},${i * Math.sin(d)}`;
			}).join(" ");
			e.append("polygon").attr("points", s).attr("class", "radarGraticule");
		}
	}
}, "drawGraticule");
var at = m$1((e, t, r, a) => {
	let o = t.length;
	for (let c = 0; c < o; c++) {
		let m = t[c].label, i = 2 * c * Math.PI / o - Math.PI / 2, s = Math.cos(i), l = Math.sin(i);
		e.append("line").attr("x1", 0).attr("y1", 0).attr("x2", r * a.axisScaleFactor * s).attr("y2", r * a.axisScaleFactor * l).attr("class", "radarAxisLine");
		let p = s > .01 ? "start" : s < -.01 ? "end" : "middle", d = l > .01 ? "hanging" : l < -.01 ? "auto" : "central", u = 4;
		e.append("text").text(m).attr("x", r * a.axisLabelFactor * s + u * s).attr("y", r * a.axisLabelFactor * l + u * l).attr("text-anchor", p).attr("dominant-baseline", d).attr("class", "radarAxisLabel");
	}
}, "drawAxes");
function ot(e, t, r, a, o, c, m) {
	let i = t.length, s = Math.min(m.width, m.height) / 2;
	r.forEach((l, p) => {
		if (l.entries.length !== i) return;
		let d = l.entries.map((u, h) => {
			let y = 2 * Math.PI * h / i - Math.PI / 2, b = nt(u, a, o, s);
			return {
				x: b * Math.cos(y),
				y: b * Math.sin(y)
			};
		});
		c === "circle" ? e.append("path").attr("d", it(d, m.curveTension)).attr("class", `radarCurve-${p}`) : c === "polygon" && e.append("polygon").attr("points", d.map((u) => `${u.x},${u.y}`).join(" ")).attr("class", `radarCurve-${p}`);
	});
}
m$1(ot, "drawCurves");
function nt(e, t, r, a) {
	return a * (Math.min(Math.max(e, t), r) - t) / (r - t);
}
m$1(nt, "relativeRadius");
function it(e, t) {
	let r = e.length, a = `M${e[0].x},${e[0].y}`;
	for (let o = 0; o < r; o++) {
		let c = e[(o - 1 + r) % r], m = e[o], i = e[(o + 1) % r], s = e[(o + 2) % r], l = {
			x: m.x + (i.x - c.x) * t,
			y: m.y + (i.y - c.y) * t
		}, p = {
			x: i.x - (s.x - m.x) * t,
			y: i.y - (s.y - m.y) * t
		};
		a += ` C${l.x},${l.y} ${p.x},${p.y} ${i.x},${i.y}`;
	}
	return `${a} Z`;
}
m$1(it, "closedRoundCurve");
function st(e, t, r, a) {
	if (!r) return;
	let o = (a.width / 2 + a.marginRight) * 3 / 4, c = -(a.height / 2 + a.marginTop) * 3 / 4, m = 20;
	t.forEach((i, s) => {
		let l = e.append("g").attr("transform", `translate(${o}, ${c + s * m})`);
		l.append("rect").attr("width", 12).attr("height", 12).attr("class", `radarLegendBox-${s}`), l.append("text").attr("x", 16).attr("y", 0).attr("class", "radarLegendText").text(i.label);
	});
}
m$1(st, "drawLegend");
var B = { draw: tt };
var ct = m$1((e, t) => {
	let r = "";
	for (let a = 0; a < e.THEME_COLOR_LIMIT; a++) {
		let o = e[`cScale${a}`];
		r += `
		.radarCurve-${a} {
			color: ${o};
			fill: ${o};
			fill-opacity: ${t.curveOpacity};
			stroke: ${o};
			stroke-width: ${t.curveStrokeWidth};
		}
		.radarLegendBox-${a} {
			fill: ${o};
			fill-opacity: ${t.curveOpacity};
			stroke: ${o};
		}
		`;
	}
	return r;
}, "genIndexStyles");
var mt = m$1((e) => {
	let t = Go(), r = ai(), a = Lr(t, r.themeVariables);
	return {
		themeVariables: a,
		radarOptions: Lr(a.radar, e)
	};
}, "buildRadarStyleOptions");
var Vt = {
	parser: F,
	db: x,
	renderer: B,
	styles: m$1(({ radar: e } = {}) => {
		let { themeVariables: t, radarOptions: r } = mt(e);
		return `
	.radarTitle {
		font-size: ${t.fontSize};
		color: ${t.titleColor};
		dominant-baseline: hanging;
		text-anchor: middle;
	}
	.radarAxisLine {
		stroke: ${r.axisColor};
		stroke-width: ${r.axisStrokeWidth};
	}
	.radarAxisLabel {
		font-size: ${r.axisLabelFontSize}px;
		color: ${r.axisColor};
	}
	.radarGraticule {
		fill: ${r.graticuleColor};
		fill-opacity: ${r.graticuleOpacity};
		stroke: ${r.graticuleColor};
		stroke-width: ${r.graticuleStrokeWidth};
	}
	.radarLegendText {
		text-anchor: start;
		font-size: ${r.legendFontSize}px;
		dominant-baseline: hanging;
	}
	${ct(t, r)}
	`;
	}, "styles")
};
export { Vt as diagram };
