import { n as De, r as V, t as Ce } from "./vendor-chunk-QW6KHEEF-Cqceflmq.js";
import { t as c } from "./vendor-chunk-N3CUNPOK-CFcWaQV5.js";
import { M as p, O as R$1 } from "./vendor-chunk-G35KUZXD-XgPZUPby.js";
import "./vendor-mermaid.esm.min-B3PUiSm8.js";
import "./vendor-chunk-OI4SXON4-DQE3OdEY.js";
import { q as pt } from "./vendor-chunk-NXZFCOWJ-CiwQXcem.js";
import { t as m } from "./vendor-chunk-V3YWWTDH-DjpYRkQQ.js";
// node_modules/.pnpm/mermaid@12.4.1/node_modules/mermaid/dist/chunks/mermaid.esm.min/abnfDiagram-OYRQHF75.mjs
var d = R$1().RailroadAbnf.parser.LangiumParser;
var s = m((e) => {
	let r = e.alternatives.map(y);
	return r.length === 1 ? r[0] : {
		type: "choice",
		alternatives: r
	};
}, "transformAlternation");
var y = m((e) => {
	let r = e.elements.map(R);
	return r.length === 1 ? r[0] : {
		type: "sequence",
		elements: r
	};
}, "transformConcatenation");
var g = m((e) => {
	if (e.includes("*")) {
		let [n, o] = e.split("*");
		return {
			min: n ? parseInt(n, 10) : 0,
			max: o ? parseInt(o, 10) : 1 / 0
		};
	}
	let r = parseInt(e, 10);
	return {
		min: r,
		max: r
	};
}, "parseRepeat");
var R = m((e) => {
	let r = N(e.primary);
	if (!e.repeat) return r;
	let { min: n, max: o } = g(e.repeat);
	return n === 0 && o === 1 ? {
		type: "optional",
		element: r
	} : {
		type: "repetition",
		element: r,
		min: n,
		max: o
	};
}, "transformElement");
var N = m((e) => {
	switch (e.$type) {
		case "AbnfStringLiteral": return {
			type: "terminal",
			value: e.value
		};
		case "AbnfNumVal": return {
			type: "terminal",
			value: e.value
		};
		case "AbnfRuleName": return {
			type: "nonterminal",
			name: e.name
		};
		case "AbnfGroup": return s(e.element);
		case "AbnfOptionalGroup": return {
			type: "optional",
			element: s(e.element)
		};
		default: throw new Error(`Unsupported ABNF primary node: ${e.$type}`);
	}
}, "transformPrimary");
var P = m((e) => ({
	name: e.name,
	definition: s(e.definition)
}), "transformRule");
var S = m((e) => {
	c(e, V), e.title && V.setTitle(e.title), e.rules.map((r) => V.addRule(P(r)));
}, "populateDb");
var C = {
	parser: {
		parse: m((e) => {
			V.clear(), pt.debug("[ABNF Parser] Starting Langium parse");
			let r = d.parse(e);
			if (r.lexerErrors.length > 0 || r.parserErrors.length > 0) throw new p(r);
			let n = r.value;
			pt.debug("[ABNF Parser] Parsed rules:", n.rules.length), S(n), pt.debug("[ABNF Parser] Parse complete");
		}, "parse"),
		parser: { yy: V }
	},
	db: V,
	renderer: De,
	styles: Ce
};
export { C as diagram };
