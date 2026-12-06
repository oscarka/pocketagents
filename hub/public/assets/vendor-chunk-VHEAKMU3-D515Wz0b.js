import { r as o, t as m } from "./vendor-chunk-V3YWWTDH-DjpYRkQQ.js";
// node_modules/.pnpm/mermaid@12.4.1/node_modules/mermaid/dist/chunks/mermaid.esm.min/chunk-VHEAKMU3.mjs
var g = o((e) => {
	"use strict";
	Object.defineProperty(e, "__esModule", { value: !0 });
	e.BLANK_URL = e.relativeFirstCharacters = e.whitespaceEscapeCharsRegex = e.urlSchemeRegex = e.ctrlCharactersRegex = e.htmlCtrlEntityRegex = e.htmlEntitiesRegex = e.invalidProtocolRegex = void 0;
	e.invalidProtocolRegex = /^([^\w]*)(javascript|data|vbscript)/im;
	e.htmlEntitiesRegex = /&#(\w+)(^\w|;)?/g;
	e.htmlCtrlEntityRegex = /&(newline|tab);/gi;
	e.ctrlCharactersRegex = /[\u0000-\u001F\u007F-\u009F\u2000-\u200D\uFEFF]/gim;
	e.urlSchemeRegex = /^.+(:|&colon;)/gim;
	e.whitespaceEscapeCharsRegex = /(\\|%5[cC])((%(6[eE]|72|74))|[nrt])/g;
	e.relativeFirstCharacters = [".", "/"];
	e.BLANK_URL = "about:blank";
});
var f = o((h) => {
	"use strict";
	Object.defineProperty(h, "__esModule", { value: !0 });
	h.sanitizeUrl = v;
	var t = g();
	function x(r) {
		return t.relativeFirstCharacters.indexOf(r[0]) > -1;
	}
	m(x, "isRelativeUrlWithoutProtocol");
	function C(r) {
		return r.replace(t.ctrlCharactersRegex, "").replace(t.htmlEntitiesRegex, function(a, i) {
			return String.fromCharCode(i);
		});
	}
	m(C, "decodeHtmlCharacters");
	function p(r) {
		return URL.canParse(r);
	}
	m(p, "isValidUrl");
	function d(r) {
		try {
			return decodeURIComponent(r);
		} catch {
			return r;
		}
	}
	m(d, "decodeURI");
	function v(r) {
		if (!r) return t.BLANK_URL;
		var c, a = d(r.trim());
		do
			a = C(a).replace(t.htmlCtrlEntityRegex, "").replace(t.ctrlCharactersRegex, "").replace(t.whitespaceEscapeCharsRegex, "").trim(), a = d(a), c = a.match(t.ctrlCharactersRegex) || a.match(t.htmlEntitiesRegex) || a.match(t.htmlCtrlEntityRegex) || a.match(t.whitespaceEscapeCharsRegex);
		while (c && c.length > 0);
		var i = a;
		if (!i) return t.BLANK_URL;
		if (x(i)) return i;
		var u = i.trimStart(), m = u.match(t.urlSchemeRegex);
		if (!m) return i;
		var l = m[0].toLowerCase().trim();
		if (t.invalidProtocolRegex.test(l)) return t.BLANK_URL;
		var s = u.replace(/\\/g, "/");
		if (l === "mailto:" || l.includes("://")) return s;
		if (l === "http:" || l === "https:") {
			if (!p(s)) return t.BLANK_URL;
			var o = new URL(s);
			return o.protocol = o.protocol.toLowerCase(), o.hostname = o.hostname.toLowerCase(), o.toString();
		}
		return s;
	}
	m(v, "sanitizeUrl");
});
export { f as t };
