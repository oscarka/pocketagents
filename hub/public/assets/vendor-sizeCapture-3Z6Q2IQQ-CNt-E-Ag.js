import { t as m$1 } from "./vendor-chunk-V3YWWTDH-DjpYRkQQ.js";
// node_modules/.pnpm/mermaid@12.4.1/node_modules/mermaid/dist/chunks/mermaid.esm.min/sizeCapture-3Z6Q2IQQ.mjs
function u(n) {
	return `edge-label-${n.start}-${n.end}-${n.id}`;
}
m$1(u, "edgeLabelFixtureId");
function s(n) {
	return `group-title-${n.id}`;
}
m$1(s, "groupTitleFixtureId");
function p() {
	if (!(typeof globalThis > "u")) return globalThis;
}
m$1(p, "getCaptureGlobal");
function h() {
	return !!p()?.mermaidCaptureSizes;
}
m$1(h, "shouldCaptureSizes");
function c() {
	return typeof location > "u" ? "browser-dev" : `${location.pathname}${location.search}`;
}
m$1(c, "capturedFromLocation");
function m(n, a) {
	let t = p();
	if (!t) return;
	let r = a.node(), d = ((r && "ownerSVGElement" in r ? r.ownerSVGElement : null) ?? r)?.id ?? "(unknown)";
	t.mermaidCapturedSizes ??= [];
	let o = {
		svgId: d,
		sizes: n
	};
	t.mermaidCapturedSizes.push(o), t.mermaidLastCapturedSizes = o;
}
m$1(m, "emitCapturedSizes");
function C(n, a) {
	let t = [];
	for (let e of a.nodes) e.isGroup || t.push({
		id: e.id,
		width: e.width ?? 0,
		height: e.height ?? 0
	});
	let r = new Set(t.map((e) => e.id));
	for (let e of a.edges) {
		let d = typeof e.label == "string" ? e.label.trim() : e.label, o = u(e);
		!d || r.has(o) || typeof e.width != "number" || (r.add(o), t.push({
			id: o,
			width: e.width,
			height: e.height ?? 0
		}));
	}
	for (let e of a.nodes) e.isGroup && e.labelBBox && t.push({
		id: s(e),
		width: e.labelBBox.width,
		height: e.labelBBox.height
	});
	t.length !== 0 && m({
		metadata: {
			captureVersion: 1,
			capturedAt: (/* @__PURE__ */ new Date()).toISOString(),
			capturedFrom: c()
		},
		nodes: t
	}, n);
}
m$1(C, "captureNodeSizes");
export { C as captureNodeSizes };
