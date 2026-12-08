import { n as De, r as V, t as Ce } from "./vendor-chunk-QW6KHEEF-BZVmK-Hk.js";
import { t as c$1 } from "./vendor-chunk-N3CUNPOK-CFcWaQV5.js";
import { M as p, i as k } from "./vendor-chunk-G35KUZXD-CvpsKPNF.js";
import "./vendor-mermaid.esm.min-CwoSA2hg.js";
import "./vendor-chunk-OI4SXON4-CX8G9Rqa.js";
import { q as pt } from "./vendor-chunk-NXZFCOWJ-CiwQXcem.js";
import { t as m } from "./vendor-chunk-V3YWWTDH-DjpYRkQQ.js";
// node_modules/.pnpm/mermaid@12.4.1/node_modules/mermaid/dist/chunks/mermaid.esm.min/railroadDiagram-RJA7THFB.mjs
var u = k().Railroad.parser.LangiumParser;
var i = m((r) => {
	switch (r.$type) {
		case "RailroadTerminalExpr": return {
			type: "terminal",
			value: r.value
		};
		case "RailroadNonTerminalExpr": return {
			type: "nonterminal",
			name: r.name
		};
		case "RailroadSpecialExpr": return {
			type: "special",
			text: r.text
		};
		case "RailroadSequenceExpr": {
			let e = r.elements.map(i);
			return e.length === 1 ? e[0] : {
				type: "sequence",
				elements: e
			};
		}
		case "RailroadChoiceExpr": {
			let e = r.alternatives.map(i);
			return e.length === 1 ? e[0] : {
				type: "choice",
				alternatives: e
			};
		}
		case "RailroadOptionalExpr": return {
			type: "optional",
			element: i(r.element)
		};
		case "RailroadOneOrMoreExpr": return {
			type: "repetition",
			element: i(r.element),
			min: 1,
			max: 1 / 0
		};
		case "RailroadZeroOrMoreExpr": return {
			type: "repetition",
			element: i(r.element),
			min: 0,
			max: 1 / 0
		};
		default: throw new Error(`Unsupported railroad expression: ${r.$type}`);
	}
}, "transformExpression");
var c = m((r) => ({
	name: r.name,
	definition: i(r.definition)
}), "transformRule");
var y = m((r) => {
	c$1(r, V), r.title && V.setTitle(r.title), r.rules.map((e) => V.addRule(c(e)));
}, "populateDb");
var E = {
	parser: {
		parse: m((r) => {
			V.clear(), pt.debug("[Railroad Parser] Starting Langium parse");
			let e = u.parse(r);
			if (e.lexerErrors.length > 0 || e.parserErrors.length > 0) throw new p(e);
			let l = e.value;
			pt.debug("[Railroad Parser] Parsed rules:", l.rules.length), y(l), pt.debug("[Railroad Parser] Parse complete");
		}, "parse"),
		parser: { yy: V }
	},
	db: V,
	renderer: De,
	styles: Ce
};
export { E as diagram };
