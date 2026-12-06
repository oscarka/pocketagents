import { n as __require } from "./vendor-rolldown-runtime-Gt63qVrq.js";
// node_modules/.pnpm/mermaid@12.4.1/node_modules/mermaid/dist/chunks/mermaid.esm.min/chunk-V3YWWTDH.mjs
var g = Object.create;
var e = Object.defineProperty;
var h = Object.getOwnPropertyDescriptor;
var i = Object.getOwnPropertyNames;
var j = Object.getPrototypeOf;
var k = Object.prototype.hasOwnProperty;
var m = (a, b) => e(a, "name", {
	value: b,
	configurable: !0
});
var n = ((a) => typeof __require < "u" ? __require : typeof Proxy < "u" ? new Proxy(a, { get: (b, c) => (typeof __require < "u" ? __require : b)[c] }) : a)(function(a) {
	if (typeof __require < "u") return __require.apply(this, arguments);
	throw Error("Dynamic require of \"" + a + "\" is not supported");
});
var o = (a, b) => () => {
	try {
		return b || a((b = { exports: {} }).exports, b), b.exports;
	} catch (c) {
		throw b = 0, c;
	}
};
var p = (a, b) => {
	for (var c in b) e(a, c, {
		get: b[c],
		enumerable: !0
	});
};
var l = (a, b, c, f) => {
	if (b && typeof b == "object" || typeof b == "function") for (let d of i(b)) !k.call(a, d) && d !== c && e(a, d, {
		get: () => b[d],
		enumerable: !(f = h(b, d)) || f.enumerable
	});
	return a;
};
var q = (a, b, c) => (c = a != null ? g(j(a)) : {}, l(b || !a || !a.__esModule ? e(c, "default", {
	value: a,
	enumerable: !0
}) : c, a));
export { q as a, p as i, n, o as r, m as t };
