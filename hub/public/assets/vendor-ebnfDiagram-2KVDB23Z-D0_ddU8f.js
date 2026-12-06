import { n as De, r as V, t as Ce } from "./vendor-chunk-QW6KHEEF-B1Xee2rl.js";
import { t as c$1 } from "./vendor-chunk-N3CUNPOK-CFcWaQV5.js";
import { A as S, M as p } from "./vendor-chunk-G35KUZXD-22XUTf5v.js";
import "./vendor-mermaid.esm.min-BW-a3mqi.js";
import "./vendor-chunk-OI4SXON4-X6PHdepO.js";
import { q as pt } from "./vendor-chunk-NXZFCOWJ-CiwQXcem.js";
import { t as m } from "./vendor-chunk-V3YWWTDH-DjpYRkQQ.js";
// node_modules/.pnpm/mermaid@12.4.1/node_modules/mermaid/dist/chunks/mermaid.esm.min/ebnfDiagram-2KVDB23Z.mjs
var b = S().RailroadEbnf.parser.LangiumParser;
var a = m((e) => {
	let t = e.alternatives.map(c);
	return t.length === 1 ? t[0] : {
		type: "choice",
		alternatives: t
	};
}, "transformChoice");
var c = m((e) => {
	let t = e.elements.map(d);
	return t.length === 1 ? t[0] : {
		type: "sequence",
		elements: t
	};
}, "transformSequence");
var u = m((e) => {
	switch (e.$type) {
		case "EbnfTerminal": return {
			type: "terminal",
			value: e.value
		};
		case "EbnfNonTerminal": return {
			type: "nonterminal",
			name: e.name
		};
		case "EbnfSpecial": return {
			type: "special",
			text: e.text
		};
		case "EbnfGroup": return a(e.element);
		case "EbnfOptional": return {
			type: "optional",
			element: a(e.element)
		};
		case "EbnfRepetition": return {
			type: "repetition",
			element: a(e.element),
			min: 0,
			max: 1 / 0
		};
		default: throw new Error(`Unsupported EBNF primary node: ${e.$type}`);
	}
}, "transformPrimary");
var y = m((e, t) => {
	switch (t.$type) {
		case "EbnfOptionalPostfix": return {
			type: "optional",
			element: e
		};
		case "EbnfZeroOrMorePostfix": return {
			type: "repetition",
			element: e,
			min: 0,
			max: 1 / 0
		};
		case "EbnfOneOrMorePostfix": return {
			type: "repetition",
			element: e,
			min: 1,
			max: 1 / 0
		};
		case "EbnfExceptionPostfix": return {
			type: "sequence",
			elements: [
				e,
				{
					type: "terminal",
					value: "-"
				},
				u(t.except)
			]
		};
		default: throw new Error(`Unsupported EBNF postfix node: ${t.$type}`);
	}
}, "transformPostfix");
var d = m((e) => e.postfixes.reduce((t, o) => y(t, o), u(e.base)), "transformTerm");
var g = m((e) => ({
	name: e.name,
	definition: a(e.definition)
}), "transformRule");
var x = m((e) => {
	c$1(e, V), e.title && V.setTitle(e.title), e.rules.map((t) => V.addRule(g(t)));
}, "populateDb");
var O = {
	parser: {
		parse: m((e) => {
			V.clear(), pt.debug("[EBNF Parser] Starting Langium parse");
			let t = b.parse(e);
			if (t.lexerErrors.length > 0 || t.parserErrors.length > 0) throw new p(t);
			let o = t.value;
			pt.debug("[EBNF Parser] Parsed rules:", o.rules.length), x(o), pt.debug("[EBNF Parser] Parse complete");
		}, "parse"),
		parser: { yy: V }
	},
	db: V,
	renderer: De,
	styles: Ce
};
export { O as diagram };
