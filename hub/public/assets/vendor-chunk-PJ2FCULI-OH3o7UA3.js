import { a as Yo } from "./vendor-chunk-CBDDXUFN-etr5rtcB.js";
import { i as Io } from "./vendor-chunk-3A3SYRXV-DtCZM_5g.js";
import { q as pt } from "./vendor-chunk-NXZFCOWJ-CiwQXcem.js";
import { t as m } from "./vendor-chunk-V3YWWTDH-DjpYRkQQ.js";
// node_modules/.pnpm/mermaid@12.4.1/node_modules/mermaid/dist/chunks/mermaid.esm.min/chunk-PJ2FCULI.mjs
var c = m(({ flowchart: e }) => {
	let t = e?.subGraphTitleMargin?.top ?? 0, a = e?.subGraphTitleMargin?.bottom ?? 0;
	return {
		subGraphTitleTopMargin: t,
		subGraphTitleBottomMargin: a,
		subGraphTitleTotalMargin: t + a
	};
}, "getSubGraphTitleMargins");
var l = /* @__PURE__ */ new Map();
async function T(e, t, a) {
	let r, s;
	t.shape === "rect" && (t.rx && t.ry ? t.shape = "roundedRect" : t.shape = "squareRect");
	let o = t.shape ? Yo[t.shape] : void 0;
	if (!o) throw new Error(`No such shape: ${t.shape}. Please check your syntax.`);
	if (t.link) {
		let p;
		a.config.securityLevel === "sandbox" ? p = "_top" : t.linkTarget && (p = t.linkTarget || "_blank"), r = e.insert("svg:a").attr("xlink:href", t.link).attr("target", p ?? null), s = await o(r, t, a);
	} else s = await o(e, t, a), r = s;
	return r.attr("data-look", Io(t.look)), t.tooltip && s.attr("title", t.tooltip), l.set(t.id, r), t.haveCallback && r.attr("class", r.attr("class") + " clickable"), r;
}
m(T, "insertNode");
var G = m((e, t) => {
	l.set(t.id, e);
}, "setNodeElem");
var N = m(() => {
	l.clear();
}, "clear");
var d = m((e) => {
	let t = l.get(e.id);
	pt.trace("Transforming node", e.diff, e, "translate(" + (e.x - e.width / 2 - 5) + ", " + e.width / 2 + ")");
	let a = 8, r = e.diff || 0;
	return e.clusterNode ? t.attr("transform", "translate(" + (e.x + r - e.width / 2) + ", " + (e.y - e.height / 2 - a) + ")") : t.attr("transform", "translate(" + e.x + ", " + e.y + ")"), r;
}, "positionNode");
export { d as a, c as i, N as n, T as r, G as t };
