import { ct as tl } from "./vendor-chunk-OI4SXON4-BoZ4ws-H.js";
import { q as pt } from "./vendor-chunk-NXZFCOWJ-CiwQXcem.js";
import { t as m } from "./vendor-chunk-V3YWWTDH-DjpYRkQQ.js";
// node_modules/.pnpm/mermaid@12.4.1/node_modules/mermaid/dist/chunks/mermaid.esm.min/chunk-DLH2IEIQ.mjs
var y = m((t, e, o, n) => {
	t.attr("class", o);
	let { width: r, height: m, x: s, y: b } = w(t, e);
	tl(t, m, r, n);
	let u = x(s, b, r, m, e);
	t.attr("viewBox", u), pt.debug(`viewBox configured: ${u} with padding: ${e}`);
}, "setupViewPortForSVG");
var w = m((t, e) => {
	let o = t.node()?.getBBox() || {
		width: 0,
		height: 0,
		x: 0,
		y: 0
	};
	return {
		width: o.width + e * 2,
		height: o.height + e * 2,
		x: o.x,
		y: o.y
	};
}, "calculateDimensionsWithPadding");
var x = m((t, e, o, n, r) => `${t - r} ${e - r} ${o} ${n}`, "createViewBox");
export { y as t };
