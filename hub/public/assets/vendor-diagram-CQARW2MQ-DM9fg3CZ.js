import { t as c } from "./vendor-chunk-N3CUNPOK-CFcWaQV5.js";
import { j as m } from "./vendor-chunk-G35KUZXD-CfsD4Pfm.js";
import { o as d } from "./vendor-mermaid.esm.min-xKpn4S4K.js";
import { o as Lr } from "./vendor-chunk-3A3SYRXV-CQDOQeFz.js";
import "./vendor-chunk-VHEAKMU3-D515Wz0b.js";
import { G as el, J as ie, N as ai, P as al, ct as tl, et as ll, it as ol, ot as rl, q as hl, st as sl } from "./vendor-chunk-OI4SXON4-BjgtbNhT.js";
import { q as pt } from "./vendor-chunk-NXZFCOWJ-CiwQXcem.js";
import { t as m$1 } from "./vendor-chunk-V3YWWTDH-DjpYRkQQ.js";
// node_modules/.pnpm/mermaid@12.4.1/node_modules/mermaid/dist/chunks/mermaid.esm.min/diagram-CQARW2MQ.mjs
var M = ie.packet;
var y = class {
	constructor() {
		this.packet = [];
		this.setAccTitle = ol;
		this.getAccTitle = el;
		this.setDiagramTitle = ll;
		this.getDiagramTitle = hl;
		this.getAccDescription = al;
		this.setAccDescription = sl;
	}
	static {
		m$1(this, "PacketDB");
	}
	getConfig() {
		let t = Lr({
			...M,
			...ai().packet
		});
		return t.showBits && (t.paddingY += 10), t;
	}
	getPacket() {
		return this.packet;
	}
	pushWord(t) {
		t.length > 0 && this.packet.push(t);
	}
	clear() {
		rl(), this.packet = [];
	}
};
var N = 1e4;
var I = m$1((e, t) => {
	c(e, t);
	let a = -1, o = [], n = 1, { bitsPerRow: l } = t.getConfig();
	for (let { start: r, end: i, bits: d, label: f } of e.blocks) {
		if (r !== void 0 && i !== void 0 && i < r) throw new Error(`Packet block ${r} - ${i} is invalid. End must be greater than start.`);
		if (r ??= a + 1, r !== a + 1) throw new Error(`Packet block ${r} - ${i ?? r} is not contiguous. It should start from ${a + 1}.`);
		if (d === 0) throw new Error(`Packet block ${r} is invalid. Cannot have a zero bit field.`);
		for (i ??= r + (d ?? 1) - 1, d ??= i - r + 1, a = i, pt.debug(`Packet block ${r} - ${a} with label ${f}`); o.length <= l + 1 && t.getPacket().length < N;) {
			let [p, m] = Y({
				start: r,
				end: i,
				bits: d,
				label: f
			}, n, l);
			if (o.push(p), p.end + 1 === n * l && (t.pushWord(o), o = [], n++), !m) break;
			({start: r, end: i, bits: d, label: f} = m);
		}
	}
	t.pushWord(o);
}, "populate");
var Y = m$1((e, t, a) => {
	if (e.start === void 0) throw new Error("start should have been set during first phase");
	if (e.end === void 0) throw new Error("end should have been set during first phase");
	if (e.start > e.end) throw new Error(`Block start ${e.start} is greater than block end ${e.end}.`);
	if (e.end + 1 <= t * a) return [e, void 0];
	let o = t * a - 1, n = t * a;
	return [{
		start: e.start,
		end: o,
		label: e.label,
		bits: o - e.start
	}, {
		start: n,
		end: e.end,
		label: e.label,
		bits: e.end - n
	}];
}, "getNextFittingBlock");
var x = {
	parser: { yy: void 0 },
	parse: m$1(async (e) => {
		let t = await m("packet", e), a = x.parser?.yy;
		if (!(a instanceof y)) throw new Error("parser.parser?.yy was not a PacketDB. This is due to a bug within Mermaid, please report this issue at https://github.com/mermaid-js/mermaid/issues.");
		pt.debug(t), I(t, a);
	}, "parse")
};
var U = m$1((e, t, a, o) => {
	let n = o.db, l = n.getConfig(), { rowHeight: r, paddingY: i, bitWidth: d$1, bitsPerRow: f } = l, p = n.getPacket(), m = n.getDiagramTitle(), b = r + i, s = b * (p.length + 1) - (m ? 0 : r), g = d$1 * f + 2, k = d(t);
	k.attr("viewBox", `0 0 ${g} ${s}`), tl(k, s, g, l.useMaxWidth);
	for (let [B, u] of p.entries()) H(k, u, B, l);
	k.append("text").text(m).attr("x", g / 2).attr("y", s - b / 2).attr("dominant-baseline", "middle").attr("text-anchor", "middle").attr("class", "packetTitle");
}, "draw");
var H = m$1((e, t, a, { rowHeight: o, paddingX: n, paddingY: l, bitWidth: r, bitsPerRow: i, showBits: d, bitOrder: f }) => {
	let p = e.append("g"), m = a * (o + l) + l, b = f === "descending";
	for (let s of t) {
		let g = s.end - s.start + 1, k = s.start % i, u = (b ? i - k - g : k) * r + 1, h = g * r - n;
		if (p.append("rect").attr("x", u).attr("y", m).attr("width", h).attr("height", o).attr("class", "packetBlock"), p.append("text").attr("x", u + h / 2).attr("y", m + o / 2).attr("class", "packetLabel").attr("dominant-baseline", "middle").attr("text-anchor", "middle").text(s.label), !d) continue;
		let [q, L] = b ? [s.end, s.start] : [s.start, s.end], P = g === 1, C = m - 2;
		p.append("text").attr("x", u + (P ? h / 2 : 0)).attr("y", C).attr("class", "packetByte start").attr("dominant-baseline", "auto").attr("text-anchor", P ? "middle" : "start").text(q), P || p.append("text").attr("x", u + h).attr("y", C).attr("class", "packetByte end").attr("dominant-baseline", "auto").attr("text-anchor", "end").text(L);
	}
}, "drawWord");
var _ = { draw: U };
var K = {
	byteFontSize: "10px",
	startByteColor: "black",
	endByteColor: "black",
	labelColor: "black",
	labelFontSize: "12px",
	titleColor: "black",
	titleFontSize: "14px",
	blockStrokeColor: "black",
	blockStrokeWidth: "1",
	blockFillColor: "#efefef"
};
var ht = {
	parser: x,
	get db() {
		return new y();
	},
	renderer: _,
	styles: m$1(({ packet: e } = {}) => {
		let t = Lr(K, e);
		return `
	.packetByte {
		font-size: ${t.byteFontSize};
	}
	.packetByte.start {
		fill: ${t.startByteColor};
	}
	.packetByte.end {
		fill: ${t.endByteColor};
	}
	.packetLabel {
		fill: ${t.labelColor};
		font-size: ${t.labelFontSize};
	}
	.packetTitle {
		fill: ${t.titleColor};
		font-size: ${t.titleFontSize};
	}
	.packetBlock {
		stroke: ${t.blockStrokeColor};
		stroke-width: ${t.blockStrokeWidth};
		fill: ${t.blockFillColor};
	}
	`;
	}, "styles")
};
export { ht as diagram };
