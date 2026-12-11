import { n as De, r as V, t as Ce } from "./vendor-chunk-QW6KHEEF-ZZXUJMKL.js";
import { t as c$1 } from "./vendor-chunk-N3CUNPOK-CFcWaQV5.js";
import { M as p, T as P } from "./vendor-chunk-G35KUZXD-BsdWyJbL.js";
import "./vendor-mermaid.esm.min-CYFyIACa.js";
import "./vendor-chunk-OI4SXON4-Dfl1WEzE.js";
import { q as pt } from "./vendor-chunk-NXZFCOWJ-CiwQXcem.js";
import { t as m } from "./vendor-chunk-V3YWWTDH-DjpYRkQQ.js";
// node_modules/.pnpm/mermaid@12.4.1/node_modules/mermaid/dist/chunks/mermaid.esm.min/pegDiagram-2TYRA25R.mjs
var c = P().RailroadPeg.parser.LangiumParser;
var g = m((e) => {
	let r = e.alternatives.map(d);
	return r.length === 1 ? r[0] : {
		type: "choice",
		alternatives: r
	};
}, "transformOrderedChoice");
var d = m((e) => {
	let r = e.elements.map(f);
	return r.length === 1 ? r[0] : {
		type: "sequence",
		elements: r
	};
}, "transformSequence");
var f = m((e) => {
	let r = y(e.suffix);
	return e.operator ? {
		type: "special",
		text: e.operator === "&" ? `&${u(r)}` : `!${u(r)}`
	} : r;
}, "transformPrefix");
var u = m((e) => {
	switch (e.type) {
		case "terminal": return `"${e.value}"`;
		case "nonterminal": return e.name;
		case "special": return e.text;
		default: return "(...)";
	}
}, "nodeToLabel");
var y = m((e) => {
	let r = S(e.primary);
	if (!e.operator) return r;
	switch (e.operator) {
		case "?": return {
			type: "optional",
			element: r
		};
		case "*": return {
			type: "repetition",
			element: r,
			min: 0,
			max: 1 / 0
		};
		case "+": return {
			type: "repetition",
			element: r,
			min: 1,
			max: 1 / 0
		};
		default: throw new Error(`Unsupported PEG suffix operator: ${e.operator}`);
	}
}, "transformSuffix");
var S = m((e) => {
	switch (e.$type) {
		case "PegLiteral": return {
			type: "terminal",
			value: e.value
		};
		case "PegIdentifier": return {
			type: "nonterminal",
			name: e.name
		};
		case "PegGroup": return g(e.element);
		case "PegAny": return {
			type: "special",
			text: e.dot
		};
		default: throw new Error(`Unsupported PEG primary node: ${e.$type}`);
	}
}, "transformPrimary");
var h = m((e) => ({
	name: e.name,
	definition: g(e.definition)
}), "transformRule");
var R = m((e) => {
	c$1(e, V), e.title && V.setTitle(e.title), e.rules.map((r) => V.addRule(h(r)));
}, "populateDb");
var N = {
	parser: {
		parse: m((e) => {
			V.clear(), pt.debug("[PEG Parser] Starting Langium parse");
			let r = c.parse(e);
			if (r.lexerErrors.length > 0 || r.parserErrors.length > 0) throw new p(r);
			let o = r.value;
			pt.debug("[PEG Parser] Parsed rules:", o.rules.length), R(o), pt.debug("[PEG Parser] Parse complete");
		}, "parse"),
		parser: { yy: V }
	},
	db: V,
	renderer: De,
	styles: Ce
};
export { N as diagram };
