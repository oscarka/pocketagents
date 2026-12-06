import { t as m } from "./vendor-chunk-V3YWWTDH-DjpYRkQQ.js";
// node_modules/.pnpm/mermaid@12.4.1/node_modules/mermaid/dist/chunks/mermaid.esm.min/chunk-PNVTB6QF.mjs
var i = /* @__PURE__ */ new Set(["redux-color", "redux-dark-color"]);
var p = 12;
var d = 64;
var r = m((n) => Array.isArray(n) && n.length > 0, "hasPalette");
var S = m((n, o) => n != null && i.has(n) && r(o), "isColorTheme");
var a = /^[\w-]+$/;
var l = m((n) => {
	let o = typeof n == "string" || typeof n == "number" ? String(n) : "";
	return a.test(o) ? o : "classic";
}, "safeLook");
var s = m((n) => r(n) ? n.length : 0, "paletteSlotCount");
var f = m((n, o) => r(o) ? s(o) : typeof n == "number" && Number.isInteger(n) && n > 0 && n <= d ? n : p, "colorSlotCount");
var x = m((n, o, u, e) => {
	if (o === void 0 || !S(u, e)) return;
	let c = o % s(e);
	n.attr("data-color-id", `color-${c}`);
}, "stampColorSlot");
export { r as a, l as i, f as n, s as o, i as r, x as s, S as t };
