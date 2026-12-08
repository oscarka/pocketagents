import { j as m } from "./vendor-chunk-G35KUZXD-Cx0E0lQy.js";
import { o as d } from "./vendor-mermaid.esm.min-BrVcFr9Z.js";
import { ct as tl } from "./vendor-chunk-OI4SXON4-BoZ4ws-H.js";
import { q as pt } from "./vendor-chunk-NXZFCOWJ-CiwQXcem.js";
import { t as m$1 } from "./vendor-chunk-V3YWWTDH-DjpYRkQQ.js";
// node_modules/.pnpm/mermaid@12.4.1/node_modules/mermaid/dist/chunks/mermaid.esm.min/infoDiagram-2PGZ4SUP.mjs
var a = { parse: m$1(async (t) => {
	let e = await m("info", t);
	pt.debug(e);
}, "parse") };
var g = { version: "12.4.1" };
var z = {
	parser: a,
	db: { getVersion: m$1(() => g.version, "getVersion") },
	renderer: { draw: m$1((t, e, d$1) => {
		pt.debug(`rendering info diagram
` + t);
		let i = d(e);
		tl(i, 100, 400, !0), i.append("g").append("text").attr("x", 100).attr("y", 40).attr("class", "version").attr("font-size", 32).style("text-anchor", "middle").text(`v${d$1}`);
	}, "draw") }
};
export { z as diagram };
