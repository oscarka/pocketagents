import { t as c } from "./vendor-chunk-N3CUNPOK-CFcWaQV5.js";
import { j as m$1 } from "./vendor-chunk-G35KUZXD-Qmr3j4fN.js";
import { t as s } from "./vendor-chunk-ZJBQKVUR-mn-58nvH.js";
import { c as Or, d as Wo, o as Lr } from "./vendor-chunk-3A3SYRXV-CWVyjqdx.js";
import "./vendor-chunk-VHEAKMU3-D515Wz0b.js";
import { E as We$1, F as bd, G as el, J as ie, N as ai, P as al, U as dl, et as ll, it as ol, ot as rl, q as hl, st as sl } from "./vendor-chunk-OI4SXON4-Br2GzWGm.js";
import { V as ia, q as pt$1 } from "./vendor-chunk-NXZFCOWJ-CiwQXcem.js";
import { t as m$2 } from "./vendor-chunk-V3YWWTDH-DjpYRkQQ.js";
// node_modules/.pnpm/mermaid@12.4.1/node_modules/mermaid/dist/chunks/mermaid.esm.min/gitGraphDiagram-QG6JBAR7.mjs
var $ = {
	NORMAL: 0,
	REVERSE: 1,
	HIGHLIGHT: 2,
	MERGE: 3,
	CHERRY_PICK: 4
};
var De = ie.gitGraph;
var v = m$2(() => Lr({
	...De,
	...ai().gitGraph
}), "getConfig");
var m = new s(() => {
	let e = v(), t = e.mainBranchName, r = e.mainBranchOrder;
	return {
		mainBranchName: t,
		commits: /* @__PURE__ */ new Map(),
		head: null,
		branchConfig: /* @__PURE__ */ new Map([[t, {
			name: t,
			order: r
		}]]),
		branches: /* @__PURE__ */ new Map([[t, null]]),
		currBranch: t,
		direction: "LR",
		seq: 0,
		options: {}
	};
});
function Z() {
	return Or({ length: 7 });
}
m$2(Z, "getID");
function Le(e, t) {
	let r = Object.create(null);
	return e.reduce((a, s) => {
		let c = t(s);
		return r[c] || (r[c] = !0, a.push(s)), a;
	}, []);
}
m$2(Le, "uniqBy");
var Ge = m$2(function(e) {
	m.records.direction = e;
}, "setDirection");
var Pe = m$2(function(e) {
	pt$1.debug("options str", e), e = e?.trim(), e = e || "{}";
	try {
		m.records.options = JSON.parse(e);
	} catch (t) {
		pt$1.error("error while parsing gitGraph options", t.message);
	}
}, "setOptions");
var Oe = m$2(function() {
	return m.records.options;
}, "getOptions");
var Re = m$2(function(e) {
	let t = e.msg, r = e.id, a = e.type, s = e.tags;
	pt$1.info("commit", t, r, a, s), pt$1.debug("Entering commit:", t, r, a, s);
	let c = v();
	r = bd.sanitizeText(r, c), t = bd.sanitizeText(t, c), s = s?.map((n) => bd.sanitizeText(n, c));
	let o = {
		id: r || m.records.seq + "-" + Z(),
		message: t,
		seq: m.records.seq++,
		type: a ?? $.NORMAL,
		tags: s ?? [],
		parents: m.records.head == null ? [] : [m.records.head.id],
		branch: m.records.currBranch
	};
	m.records.head = o, pt$1.info("main branch", c.mainBranchName), m.records.commits.has(o.id) && pt$1.warn(`Commit ID ${o.id} already exists`), m.records.commits.set(o.id, o), m.records.branches.set(m.records.currBranch, o.id), pt$1.debug("in pushCommit " + o.id);
}, "commit");
var ve = m$2(function(e) {
	let t = e.name, r = e.order;
	if (t = bd.sanitizeText(t, v()), m.records.branches.has(t)) throw new Error(`Trying to create an existing branch. (Help: Either use a new name if you want create a new branch or try using "checkout ${t}")`);
	m.records.branches.set(t, m.records.head != null ? m.records.head.id : null), m.records.branchConfig.set(t, {
		name: t,
		order: r
	}), $e(t), pt$1.debug("in createBranch");
}, "branch");
var Ae = m$2((e) => {
	let t = e.branch, r = e.id, a = e.type, s = e.tags, c = v();
	t = bd.sanitizeText(t, c), r && (r = bd.sanitizeText(r, c));
	let o = m.records.branches.get(m.records.currBranch), n = m.records.branches.get(t), d = o ? m.records.commits.get(o) : void 0, l = n ? m.records.commits.get(n) : void 0;
	if (d && l && d.branch === t) throw new Error(`Cannot merge branch '${t}' into itself.`);
	if (m.records.currBranch === t) {
		let i = /* @__PURE__ */ new Error("Incorrect usage of \"merge\". Cannot merge a branch to itself");
		throw i.hash = {
			text: `merge ${t}`,
			token: `merge ${t}`,
			expected: ["branch abc"]
		}, i;
	}
	if (d === void 0 || !d) {
		let i = /* @__PURE__ */ new Error(`Incorrect usage of "merge". Current branch (${m.records.currBranch})has no commits`);
		throw i.hash = {
			text: `merge ${t}`,
			token: `merge ${t}`,
			expected: ["commit"]
		}, i;
	}
	if (!m.records.branches.has(t)) {
		let i = /* @__PURE__ */ new Error("Incorrect usage of \"merge\". Branch to be merged (" + t + ") does not exist");
		throw i.hash = {
			text: `merge ${t}`,
			token: `merge ${t}`,
			expected: [`branch ${t}`]
		}, i;
	}
	if (l === void 0 || !l) {
		let i = /* @__PURE__ */ new Error("Incorrect usage of \"merge\". Branch to be merged (" + t + ") has no commits");
		throw i.hash = {
			text: `merge ${t}`,
			token: `merge ${t}`,
			expected: ["\"commit\""]
		}, i;
	}
	if (d === l) {
		let i = /* @__PURE__ */ new Error("Incorrect usage of \"merge\". Both branches have same head");
		throw i.hash = {
			text: `merge ${t}`,
			token: `merge ${t}`,
			expected: ["branch abc"]
		}, i;
	}
	if (r && m.records.commits.has(r)) {
		let i = /* @__PURE__ */ new Error("Incorrect usage of \"merge\". Commit with id:" + r + " already exists, use different custom id");
		throw i.hash = {
			text: `merge ${t} ${r} ${a} ${s?.join(" ")}`,
			token: `merge ${t} ${r} ${a} ${s?.join(" ")}`,
			expected: [`merge ${t} ${r}_UNIQUE ${a} ${s?.join(" ")}`]
		}, i;
	}
	let p = n || "", g = {
		id: r || `${m.records.seq}-${Z()}`,
		message: `merged branch ${t} into ${m.records.currBranch}`,
		seq: m.records.seq++,
		parents: m.records.head == null ? [] : [m.records.head.id, p],
		branch: m.records.currBranch,
		type: $.MERGE,
		customType: a,
		customId: !!r,
		tags: s ?? []
	};
	m.records.head = g, m.records.commits.set(g.id, g), m.records.branches.set(m.records.currBranch, g.id), pt$1.debug(m.records.branches), pt$1.debug("in mergeBranch");
}, "merge");
var Ie = m$2(function(e) {
	let t = e.id, r = e.targetId, a = e.tags, s = e.parent;
	pt$1.debug("Entering cherryPick:", t, r, a);
	let c = v();
	if (t = bd.sanitizeText(t, c), r = bd.sanitizeText(r, c), a = a?.map((d) => bd.sanitizeText(d, c)), s = bd.sanitizeText(s, c), !t || !m.records.commits.has(t)) {
		let d = /* @__PURE__ */ new Error("Incorrect usage of \"cherryPick\". Source commit id should exist and provided");
		throw d.hash = {
			text: `cherryPick ${t} ${r}`,
			token: `cherryPick ${t} ${r}`,
			expected: ["cherry-pick abc"]
		}, d;
	}
	let o = m.records.commits.get(t);
	if (o === void 0 || !o) throw new Error("Incorrect usage of \"cherryPick\". Source commit id should exist and provided");
	if (s && !(Array.isArray(o.parents) && o.parents.includes(s))) throw new Error("Invalid operation: The specified parent commit is not an immediate parent of the cherry-picked commit.");
	let n = o.branch;
	if (o.type === $.MERGE && !s) throw new Error("Incorrect usage of cherry-pick: If the source commit is a merge commit, an immediate parent commit must be specified.");
	if (!r || !m.records.commits.has(r)) {
		if (n === m.records.currBranch) {
			let g = /* @__PURE__ */ new Error("Incorrect usage of \"cherryPick\". Source commit is already on current branch");
			throw g.hash = {
				text: `cherryPick ${t} ${r}`,
				token: `cherryPick ${t} ${r}`,
				expected: ["cherry-pick abc"]
			}, g;
		}
		let d = m.records.branches.get(m.records.currBranch);
		if (d === void 0 || !d) {
			let g = /* @__PURE__ */ new Error(`Incorrect usage of "cherry-pick". Current branch (${m.records.currBranch})has no commits`);
			throw g.hash = {
				text: `cherryPick ${t} ${r}`,
				token: `cherryPick ${t} ${r}`,
				expected: ["cherry-pick abc"]
			}, g;
		}
		let l = m.records.commits.get(d);
		if (l === void 0 || !l) {
			let g = /* @__PURE__ */ new Error(`Incorrect usage of "cherry-pick". Current branch (${m.records.currBranch})has no commits`);
			throw g.hash = {
				text: `cherryPick ${t} ${r}`,
				token: `cherryPick ${t} ${r}`,
				expected: ["cherry-pick abc"]
			}, g;
		}
		let p = {
			id: m.records.seq + "-" + Z(),
			message: `cherry-picked ${o?.message} into ${m.records.currBranch}`,
			seq: m.records.seq++,
			parents: m.records.head == null ? [] : [m.records.head.id, o.id],
			branch: m.records.currBranch,
			type: $.CHERRY_PICK,
			tags: a ? a.filter(Boolean) : [`cherry-pick:${o.id}${o.type === $.MERGE ? `|parent:${s}` : ""}`]
		};
		m.records.head = p, m.records.commits.set(p.id, p), m.records.branches.set(m.records.currBranch, p.id), pt$1.debug(m.records.branches), pt$1.debug("in cherryPick");
	}
}, "cherryPick");
var $e = m$2(function(e) {
	if (e = bd.sanitizeText(e, v()), m.records.branches.has(e)) {
		m.records.currBranch = e;
		let t = m.records.branches.get(m.records.currBranch);
		t === void 0 || !t ? m.records.head = null : m.records.head = m.records.commits.get(t) ?? null;
	} else {
		let t = /* @__PURE__ */ new Error(`Trying to checkout branch which is not yet created. (Help try using "branch ${e}")`);
		throw t.hash = {
			text: `checkout ${e}`,
			token: `checkout ${e}`,
			expected: [`branch ${e}`]
		}, t;
	}
}, "checkout");
function ye(e, t, r) {
	let a = e.indexOf(t);
	a === -1 ? e.push(r) : e.splice(a, 1, r);
}
m$2(ye, "upsert");
function ue(e) {
	let t = e.reduce((s, c) => s.seq > c.seq ? s : c, e[0]), r = "";
	e.forEach(function(s) {
		s === t ? r += "	*" : r += "	|";
	});
	let a = [
		r,
		t.id,
		t.seq
	];
	for (let s in m.records.branches) m.records.branches.get(s) === t.id && a.push(s);
	if (pt$1.debug(a.join(" ")), t.parents && t.parents.length == 2 && t.parents[0] && t.parents[1]) {
		let s = m.records.commits.get(t.parents[0]);
		ye(e, t, s), t.parents[1] && e.push(m.records.commits.get(t.parents[1]));
	} else {
		if (t.parents.length == 0) return;
		if (t.parents[0]) {
			let s = m.records.commits.get(t.parents[0]);
			ye(e, t, s);
		}
	}
	e = Le(e, (s) => s.id), ue(e);
}
m$2(ue, "prettyPrintCommitHistory");
var He = m$2(function() {
	pt$1.debug(m.records.commits);
	let e = xe()[0];
	ue([e]);
}, "prettyPrint");
var Se = m$2(function() {
	m.reset(), rl();
}, "clear");
var _e = m$2(function() {
	return [...m.records.branchConfig.values()].map((t, r) => t.order !== null && t.order !== void 0 ? t : {
		...t,
		order: parseFloat(`0.${r}`)
	}).sort((t, r) => (t.order ?? 0) - (r.order ?? 0)).map(({ name: t }) => ({ name: t }));
}, "getBranchesAsObjArray");
var qe = m$2(function() {
	return m.records.branches;
}, "getBranches");
var We = m$2(function() {
	return m.records.commits;
}, "getCommits");
var xe = m$2(function() {
	let e = [...m.records.commits.values()];
	return e.forEach(function(t) {
		pt$1.debug(t.id);
	}), e.sort((t, r) => t.seq - r.seq), e;
}, "getCommitsArray");
var F = {
	commitType: $,
	getConfig: v,
	setDirection: Ge,
	setOptions: Pe,
	getOptions: Oe,
	commit: Re,
	branch: ve,
	merge: Ae,
	cherryPick: Ie,
	checkout: $e,
	prettyPrint: He,
	clear: Se,
	getBranchesAsObjArray: _e,
	getBranches: qe,
	getCommits: We,
	getCommitsArray: xe,
	getCurrentBranch: m$2(function() {
		return m.records.currBranch;
	}, "getCurrentBranch"),
	getDirection: m$2(function() {
		return m.records.direction;
	}, "getDirection"),
	getHead: m$2(function() {
		return m.records.head;
	}, "getHead"),
	setAccTitle: ol,
	getAccTitle: el,
	getAccDescription: al,
	setAccDescription: sl,
	setDiagramTitle: ll,
	getDiagramTitle: hl
};
var ze = m$2((e, t) => {
	c(e, t), e.dir && t.setDirection(e.dir);
	for (let r of e.statements) Ye(r, t);
}, "populate");
var Ye = m$2((e, t) => {
	let a = {
		Commit: m$2((s) => t.commit(Ve(s)), "Commit"),
		Branch: m$2((s) => t.branch(Ke(s)), "Branch"),
		Merge: m$2((s) => t.merge(Ue(s)), "Merge"),
		Checkout: m$2((s) => t.checkout(Ze(s)), "Checkout"),
		CherryPicking: m$2((s) => t.cherryPick(Xe(s)), "CherryPicking")
	}[e.$type];
	a ? a(e) : pt$1.error(`Unknown statement type: ${e.$type}`);
}, "parseStatement");
var Ve = m$2((e) => ({
	id: e.id,
	msg: e.message ?? "",
	type: e.type !== void 0 ? $[e.type] : $.NORMAL,
	tags: e.tags ?? void 0
}), "parseCommit");
var Ke = m$2((e) => ({
	name: e.name,
	order: e.order ?? 0
}), "parseBranch");
var Ue = m$2((e) => ({
	branch: e.branch,
	id: e.id ?? "",
	type: e.type !== void 0 ? $[e.type] : void 0,
	tags: e.tags ?? void 0
}), "parseMerge");
var Ze = m$2((e) => e.branch, "parseCheckout");
var Xe = m$2((e) => ({
	id: e.id,
	targetId: "",
	tags: e.tags?.length === 0 ? void 0 : e.tags,
	parent: e.parent
}), "parseCherryPicking");
var be = { parse: m$2(async (e) => {
	let t = await m$1("gitGraph", e);
	pt$1.debug(t), ze(t, F);
}, "parse") };
var O = 10;
var R = 40;
var D = 4;
var G = 2;
var A = 8;
var V = /* @__PURE__ */ new Set([
	"redux",
	"redux-dark",
	"redux-color",
	"redux-dark-color"
]);
var X = 12;
var J = /* @__PURE__ */ new Set(["redux-color", "redux-dark-color"]);
var Je = /* @__PURE__ */ new Set([
	"dark",
	"redux-dark",
	"redux-dark-color",
	"neo-dark"
]);
var I = m$2((e, t, r = !1) => r && e > 0 ? (e - 1) % (t - 1) + 1 : e % t, "calcColorIndex");
var w = /* @__PURE__ */ new Map();
var T = /* @__PURE__ */ new Map();
var z = 30;
var W = /* @__PURE__ */ new Map();
var Y = [];
var P = 0;
var y = "LR";
var Qe = m$2(() => {
	w.clear(), T.clear(), W.clear(), P = 0, Y = [], y = "LR";
}, "clear");
var Ce = m$2((e) => {
	let t = document.createElementNS("http://www.w3.org/2000/svg", "text");
	return (typeof e == "string" ? e.split(/\\n|\n|<br\s*\/?>/gi) : e).forEach((a) => {
		let s = document.createElementNS("http://www.w3.org/2000/svg", "tspan");
		s.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve"), s.setAttribute("dy", "1em"), s.setAttribute("x", "0"), s.setAttribute("class", "row"), s.textContent = a.trim(), t.appendChild(s);
	}), t;
}, "drawText");
var ke = m$2((e) => {
	let t, r, a;
	return y === "BT" ? (r = m$2((s, c) => s <= c, "comparisonFunc"), a = 1 / 0) : (r = m$2((s, c) => s >= c, "comparisonFunc"), a = 0), e.forEach((s) => {
		let c = y === "TB" || y == "BT" ? T.get(s)?.y : T.get(s)?.x;
		c !== void 0 && r(c, a) && (t = s, a = c);
	}), t;
}, "findClosestParent");
var et = m$2((e) => {
	let t = "", r = 1 / 0;
	return e.forEach((a) => {
		let s = T.get(a).y;
		s <= r && (t = a, r = s);
	}), t || void 0;
}, "findClosestParentBT");
var tt = m$2((e, t, r) => {
	let a = r, s = r, c = [];
	e.forEach((o) => {
		let n = t.get(o);
		if (!n) throw new Error(`Commit not found for key ${o}`);
		n.parents.length ? (a = nt(n), s = Math.max(a, s)) : c.push(n), ot(n, a);
	}), a = s, c.forEach((o) => {
		at(o, a, r);
	}), e.forEach((o) => {
		let n = t.get(o);
		if (n?.parents.length) {
			let d = et(n.parents);
			a = T.get(d).y - R, a <= s && (s = a);
			let l = w.get(n.branch).pos, p = a - O;
			T.set(n.id, {
				x: l,
				y: p
			});
		}
	});
}, "setParallelBTPos");
var rt = m$2((e) => {
	let t = ke(e.parents.filter((a) => a !== null));
	if (!t) throw new Error(`Closest parent not found for commit ${e.id}`);
	let r = T.get(t)?.y;
	if (r === void 0) throw new Error(`Closest parent position not found for commit ${e.id}`);
	return r;
}, "findClosestParentPos");
var nt = m$2((e) => rt(e) + R, "calculateCommitPosition");
var ot = m$2((e, t) => {
	let r = w.get(e.branch);
	if (!r) throw new Error(`Branch not found for commit ${e.id}`);
	let a = r.pos, s = t + O;
	return T.set(e.id, {
		x: a,
		y: s
	}), {
		x: a,
		y: s
	};
}, "setCommitPosition");
var at = m$2((e, t, r) => {
	let a = w.get(e.branch);
	if (!a) throw new Error(`Branch not found for commit ${e.id}`);
	let s = t + r, c = a.pos;
	T.set(e.id, {
		x: c,
		y: s
	});
}, "setRootPosition");
var st = m$2((e, t, r, a, s, c) => {
	let { theme: o } = We$1(), n = V.has(o ?? ""), d = J.has(o ?? ""), l = Je.has(o ?? "");
	if (c === $.HIGHLIGHT) e.append("rect").attr("x", r.x - 10 + (n ? 3 : 0)).attr("y", r.y - 10 + (n ? 3 : 0)).attr("width", n ? 14 : 20).attr("height", n ? 14 : 20).attr("class", `commit ${t.id} commit-highlight${I(s, A, d)} ${a}-outer`), e.append("rect").attr("x", r.x - 6 + (n ? 2 : 0)).attr("y", r.y - 6 + (n ? 2 : 0)).attr("width", n ? 8 : 12).attr("height", n ? 8 : 12).attr("class", `commit ${t.id} commit${I(s, A, d)} ${a}-inner`);
	else if (c === $.CHERRY_PICK) e.append("circle").attr("cx", r.x).attr("cy", r.y).attr("r", n ? 7 : 10).attr("class", `commit ${t.id} ${a}`), e.append("circle").attr("cx", r.x - 3).attr("cy", r.y + 2).attr("r", n ? 2.5 : 2.75).attr("fill", l ? "#000000" : "#fff").attr("class", `commit ${t.id} ${a}`), e.append("circle").attr("cx", r.x + 3).attr("cy", r.y + 2).attr("r", n ? 2.5 : 2.75).attr("fill", l ? "#000000" : "#fff").attr("class", `commit ${t.id} ${a}`), e.append("line").attr("x1", r.x + 3).attr("y1", r.y + 1).attr("x2", r.x).attr("y2", r.y - 5).attr("stroke", l ? "#000000" : "#fff").attr("class", `commit ${t.id} ${a}`), e.append("line").attr("x1", r.x - 3).attr("y1", r.y + 1).attr("x2", r.x).attr("y2", r.y - 5).attr("stroke", l ? "#000000" : "#fff").attr("class", `commit ${t.id} ${a}`);
	else {
		let p = e.append("circle");
		if (p.attr("cx", r.x), p.attr("cy", r.y), p.attr("r", n ? 7 : 10), p.attr("class", `commit ${t.id} commit${I(s, A, d)}`), c === $.MERGE) {
			let g = e.append("circle");
			g.attr("cx", r.x), g.attr("cy", r.y), g.attr("r", n ? 5 : 6), g.attr("class", `commit ${a} ${t.id} commit${I(s, A, d)}`);
		}
		if (c === $.REVERSE) {
			let g = e.append("path"), i = n ? 4 : 5;
			g.attr("d", `M ${r.x - i},${r.y - i}L${r.x + i},${r.y + i}M${r.x - i},${r.y + i}L${r.x + i},${r.y - i}`).attr("class", `commit ${a} ${t.id} commit${I(s, A, d)}`);
		}
	}
}, "drawCommitBullet");
var it = m$2((e, t, r, a, s) => {
	if (t.type !== $.CHERRY_PICK && (t.customId && t.type === $.MERGE || t.type !== $.MERGE) && s.showCommitLabel) {
		let c = e.append("g"), o = c.insert("rect").attr("class", "commit-label-bkg"), n = c.append("text").attr("x", a).attr("y", r.y + 25).attr("class", "commit-label").text(t.id), d = n.node()?.getBBox();
		if (d && (o.attr("x", r.posWithOffset - d.width / 2 - G).attr("y", r.y + 13.5).attr("width", d.width + 2 * G).attr("height", d.height + 2 * G), y === "TB" || y === "BT" ? (o.attr("x", r.x - (d.width + 4 * D + 5)).attr("y", r.y - 12), n.attr("x", r.x - (d.width + 4 * D)).attr("y", r.y + d.height - 12)) : n.attr("x", r.posWithOffset - d.width / 2), s.rotateCommitLabel)) if (y === "TB" || y === "BT") n.attr("transform", "rotate(-45, " + r.x + ", " + r.y + ")"), o.attr("transform", "rotate(-45, " + r.x + ", " + r.y + ")");
		else {
			let l = -7.5 - (d.width + 10) / 25 * 9.5, p = 10 + d.width / 25 * 8.5;
			c.attr("transform", "translate(" + l + ", " + p + ") rotate(-45, " + a + ", " + r.y + ")");
		}
	}
}, "drawCommitLabel");
var ct = m$2((e, t, r, a) => {
	if (t.tags.length > 0) {
		let s = 0, c = 0, o = 0, n = [];
		for (let d of t.tags.reverse()) {
			let l = e.insert("polygon"), p = e.append("circle"), g = e.append("text").attr("y", r.y - 16 - s).attr("class", "tag-label").text(d), i = g.node()?.getBBox();
			if (!i) throw new Error("Tag bbox not found");
			c = Math.max(c, i.width), o = Math.max(o, i.height), g.attr("x", r.posWithOffset - i.width / 2), n.push({
				tag: g,
				hole: p,
				rect: l,
				yOffset: s
			}), s += 20;
		}
		for (let { tag: d, hole: l, rect: p, yOffset: g } of n) {
			let i = o / 2, u = r.y - 19.2 - g;
			if (p.attr("class", "tag-label-bkg").attr("points", `
      ${a - c / 2 - D / 2},${u + G}  
      ${a - c / 2 - D / 2},${u - G}
      ${r.posWithOffset - c / 2 - D},${u - i - G}
      ${r.posWithOffset + c / 2 + D},${u - i - G}
      ${r.posWithOffset + c / 2 + D},${u + i + G}
      ${r.posWithOffset - c / 2 - D},${u + i + G}`), l.attr("cy", u).attr("cx", a - c / 2 + D / 2).attr("r", 1.5).attr("class", "tag-hole"), y === "TB" || y === "BT") {
				let f = a + g;
				p.attr("class", "tag-label-bkg").attr("points", `
        ${r.x},${f + 2}
        ${r.x},${f - 2}
        ${r.x + O},${f - i - 2}
        ${r.x + O + c + 4},${f - i - 2}
        ${r.x + O + c + 4},${f + i + 2}
        ${r.x + O},${f + i + 2}`).attr("transform", "translate(12,12) rotate(45, " + r.x + "," + a + ")"), l.attr("cx", r.x + D / 2).attr("cy", f).attr("transform", "translate(12,12) rotate(45, " + r.x + "," + a + ")"), d.attr("x", r.x + 5).attr("y", f + 3).attr("transform", "translate(14,14) rotate(45, " + r.x + "," + a + ")");
			}
		}
	}
}, "drawCommitTags");
var mt = m$2((e) => {
	switch (e.customType ?? e.type) {
		case $.NORMAL: return "commit-normal";
		case $.REVERSE: return "commit-reverse";
		case $.HIGHLIGHT: return "commit-highlight";
		case $.MERGE: return "commit-merge";
		case $.CHERRY_PICK: return "commit-cherry-pick";
		default: return "commit-normal";
	}
}, "getCommitClassType");
var dt = m$2((e, t, r, a) => {
	let s = {
		x: 0,
		y: 0
	};
	if (e.parents.length > 0) {
		let c = ke(e.parents);
		if (c) {
			let o = a.get(c) ?? s;
			return t === "TB" ? o.y + R : t === "BT" ? (a.get(e.id) ?? s).y - R : o.x + R;
		}
	} else return t === "TB" ? z : t === "BT" ? (a.get(e.id) ?? s).y - R : 0;
	return 0;
}, "calculatePosition");
var ht = m$2((e, t, r) => {
	let a = y === "BT" && r ? t : t + O, s = w.get(e.branch)?.pos, c = y === "TB" || y === "BT" ? w.get(e.branch)?.pos : a;
	if (c === void 0 || s === void 0) throw new Error(`Position were undefined for commit ${e.id}`);
	let o = V.has(We$1().theme ?? "");
	return {
		x: c,
		y: y === "TB" || y === "BT" ? a : s + (o ? X / 2 + 1 : -2),
		posWithOffset: a
	};
}, "getCommitPosition");
var Be = m$2((e, t, r, a) => {
	let s = e.append("g").attr("class", "commit-bullets"), c = e.append("g").attr("class", "commit-labels"), o = y === "TB" || y === "BT" ? z : 0, n = [...t.keys()], d = a.parallelCommits ?? !1, l = m$2((g, i) => {
		let u = t.get(g)?.seq, f = t.get(i)?.seq;
		return u !== void 0 && f !== void 0 ? u - f : 0;
	}, "sortKeys"), p = n.sort(l);
	y === "BT" && (d && tt(p, t, o), p = p.reverse()), p.forEach((g) => {
		let i = t.get(g);
		if (!i) throw new Error(`Commit not found for key ${g}`);
		d && (o = dt(i, y, o, T));
		let u = ht(i, o, d);
		if (r) {
			let f = mt(i), x = i.customType ?? i.type, b = w.get(i.branch)?.index ?? 0;
			st(s, i, u, f, b, x), it(c, i, u, o, a), ct(c, i, u, o);
		}
		y === "TB" || y === "BT" ? T.set(i.id, {
			x: u.x,
			y: u.posWithOffset
		}) : T.set(i.id, {
			x: u.posWithOffset,
			y: u.y
		}), o = y === "BT" && d ? o + R : o + R + O, o > P && (P = o);
	});
}, "drawCommits");
var gt = m$2((e, t, r, a, s) => {
	let o = (y === "TB" || y === "BT" ? r.x < a.x : r.y < a.y) ? t.branch : e.branch, n = m$2((l) => l.branch === o, "isOnBranchToGetCurve"), d = m$2((l) => l.seq > e.seq && l.seq < t.seq, "isBetweenCommits");
	return [...s.values()].some((l) => d(l) && n(l));
}, "shouldRerouteArrow");
var N = m$2((e, t, r = 0) => {
	let a = e + Math.abs(e - t) / 2;
	if (r > 5) return a;
	if (Y.every((o) => Math.abs(o - a) >= 10)) return Y.push(a), a;
	return N(e, t - Math.abs(e - t) / 5, r + 1);
}, "findLane");
var lt = m$2((e, t, r, a) => {
	let { theme: s } = We$1(), c = J.has(s ?? ""), o = T.get(t.id), n = T.get(r.id);
	if (o === void 0 || n === void 0) throw new Error(`Commit positions not found for commits ${t.id} and ${r.id}`);
	let d = gt(t, r, o, n, a), l = "", p = "", g = 0, i = 0, u = w.get(r.branch)?.index;
	r.type === $.MERGE && t.id !== r.parents[0] && (u = w.get(t.branch)?.index);
	let f;
	if (d) {
		l = "A 10 10, 0, 0, 0,", p = "A 10 10, 0, 0, 1,", g = 10, i = 10;
		let x = o.y < n.y ? N(o.y, n.y) : N(n.y, o.y), b = o.x < n.x ? N(o.x, n.x) : N(n.x, o.x);
		y === "TB" ? o.x < n.x ? f = `M ${o.x} ${o.y} L ${b - g} ${o.y} ${p} ${b} ${o.y + i} L ${b} ${n.y - g} ${l} ${b + i} ${n.y} L ${n.x} ${n.y}` : (u = w.get(t.branch)?.index, f = `M ${o.x} ${o.y} L ${b + g} ${o.y} ${l} ${b} ${o.y + i} L ${b} ${n.y - g} ${p} ${b - i} ${n.y} L ${n.x} ${n.y}`) : y === "BT" ? o.x < n.x ? f = `M ${o.x} ${o.y} L ${b - g} ${o.y} ${l} ${b} ${o.y - i} L ${b} ${n.y + g} ${p} ${b + i} ${n.y} L ${n.x} ${n.y}` : (u = w.get(t.branch)?.index, f = `M ${o.x} ${o.y} L ${b + g} ${o.y} ${p} ${b} ${o.y - i} L ${b} ${n.y + g} ${l} ${b - i} ${n.y} L ${n.x} ${n.y}`) : o.y < n.y ? f = `M ${o.x} ${o.y} L ${o.x} ${x - g} ${l} ${o.x + i} ${x} L ${n.x - g} ${x} ${p} ${n.x} ${x + i} L ${n.x} ${n.y}` : (u = w.get(t.branch)?.index, f = `M ${o.x} ${o.y} L ${o.x} ${x + g} ${p} ${o.x + i} ${x} L ${n.x - g} ${x} ${l} ${n.x} ${x - i} L ${n.x} ${n.y}`);
	} else l = "A 20 20, 0, 0, 0,", p = "A 20 20, 0, 0, 1,", g = 20, i = 20, y === "TB" ? (o.x < n.x && (r.type === $.MERGE && t.id !== r.parents[0] ? f = `M ${o.x} ${o.y} L ${o.x} ${n.y - g} ${l} ${o.x + i} ${n.y} L ${n.x} ${n.y}` : f = `M ${o.x} ${o.y} L ${n.x - g} ${o.y} ${p} ${n.x} ${o.y + i} L ${n.x} ${n.y}`), o.x > n.x && (l = "A 20 20, 0, 0, 0,", p = "A 20 20, 0, 0, 1,", g = 20, i = 20, r.type === $.MERGE && t.id !== r.parents[0] ? f = `M ${o.x} ${o.y} L ${o.x} ${n.y - g} ${p} ${o.x - i} ${n.y} L ${n.x} ${n.y}` : f = `M ${o.x} ${o.y} L ${n.x + g} ${o.y} ${l} ${n.x} ${o.y + i} L ${n.x} ${n.y}`), o.x === n.x && (f = `M ${o.x} ${o.y} L ${n.x} ${n.y}`)) : y === "BT" ? (o.x < n.x && (r.type === $.MERGE && t.id !== r.parents[0] ? f = `M ${o.x} ${o.y} L ${o.x} ${n.y + g} ${p} ${o.x + i} ${n.y} L ${n.x} ${n.y}` : f = `M ${o.x} ${o.y} L ${n.x - g} ${o.y} ${l} ${n.x} ${o.y - i} L ${n.x} ${n.y}`), o.x > n.x && (l = "A 20 20, 0, 0, 0,", p = "A 20 20, 0, 0, 1,", g = 20, i = 20, r.type === $.MERGE && t.id !== r.parents[0] ? f = `M ${o.x} ${o.y} L ${o.x} ${n.y + g} ${l} ${o.x - i} ${n.y} L ${n.x} ${n.y}` : f = `M ${o.x} ${o.y} L ${n.x + g} ${o.y} ${p} ${n.x} ${o.y - i} L ${n.x} ${n.y}`), o.x === n.x && (f = `M ${o.x} ${o.y} L ${n.x} ${n.y}`)) : (o.y < n.y && (r.type === $.MERGE && t.id !== r.parents[0] ? f = `M ${o.x} ${o.y} L ${n.x - g} ${o.y} ${p} ${n.x} ${o.y + i} L ${n.x} ${n.y}` : f = `M ${o.x} ${o.y} L ${o.x} ${n.y - g} ${l} ${o.x + i} ${n.y} L ${n.x} ${n.y}`), o.y > n.y && (r.type === $.MERGE && t.id !== r.parents[0] ? f = `M ${o.x} ${o.y} L ${n.x - g} ${o.y} ${l} ${n.x} ${o.y - i} L ${n.x} ${n.y}` : f = `M ${o.x} ${o.y} L ${o.x} ${n.y + g} ${p} ${o.x + i} ${n.y} L ${n.x} ${n.y}`), o.y === n.y && (f = `M ${o.x} ${o.y} L ${n.x} ${n.y}`));
	if (f === void 0) throw new Error("Line definition not found");
	e.append("path").attr("d", f).attr("class", "arrow arrow" + I(u, A, c));
}, "drawArrow");
var pt = m$2((e, t) => {
	let r = e.append("g").attr("class", "commit-arrows");
	[...t.keys()].forEach((a) => {
		let s = t.get(a);
		s.parents && s.parents.length > 0 && s.parents.forEach((c) => {
			lt(r, t.get(c), s, t);
		});
	});
}, "drawArrows");
var ft = m$2((e, t, r, a) => {
	let { look: s, theme: c, themeVariables: o } = We$1(), { dropShadow: n, THEME_COLOR_LIMIT: d } = o, l = V.has(c ?? ""), p = J.has(c ?? ""), g = e.append("g");
	t.forEach((i, u) => {
		let f = I(u, l ? d : A, p), x = w.get(i.name)?.pos;
		if (x === void 0) throw new Error(`Position not found for branch ${i.name}`);
		let b = y === "TB" || y === "BT" ? x : l ? x + X / 2 + 1 : x - 2, C = g.append("line");
		C.attr("x1", 0), C.attr("y1", b), C.attr("x2", P), C.attr("y2", b), C.attr("class", "branch branch" + f), y === "TB" ? (C.attr("y1", z), C.attr("x1", x), C.attr("y2", P), C.attr("x2", x)) : y === "BT" && (C.attr("y1", P), C.attr("x1", x), C.attr("y2", z), C.attr("x2", x)), Y.push(b);
		let K = i.name, _ = Ce(K), M = g.insert("rect"), L = g.insert("g").attr("class", "branchLabel").insert("g").attr("class", "label branch-label" + f);
		L.node().appendChild(_);
		let k = _.getBBox(), Q = l ? 0 : 4, j = l ? 16 : 0, H = l ? X : 0;
		s === "neo" && M.attr("data-look", "neo"), M.attr("class", "branchLabelBkg label" + f).attr("style", s === "neo" ? `filter:${l ? `url(#${a}-drop-shadow)` : n}` : "").attr("rx", Q).attr("ry", Q).attr("x", -k.width - 4 - (r.rotateCommitLabel === !0 ? 30 : 0)).attr("y", -k.height / 2 + 10).attr("width", k.width + 18 + j).attr("height", k.height + 4 + H), L.attr("transform", "translate(" + (-k.width - 14 - (r.rotateCommitLabel === !0 ? 30 : 0) + j / 2) + ", " + (b - k.height / 2 - 2) + ")"), y === "TB" ? (M.attr("x", x - k.width / 2 - 10).attr("y", 0), L.attr("transform", "translate(" + (x - k.width / 2 - 5) + ", 0)"), l && (M.attr("transform", `translate(${-j / 2 - 3}, ${-H - 10})`), L.attr("transform", "translate(" + (x - k.width / 2 - 5) + ", " + (-H * 2 + 7) + ")"))) : y === "BT" ? (M.attr("x", x - k.width / 2 - 10).attr("y", P), L.attr("transform", "translate(" + (x - k.width / 2 - 5) + ", " + P + ")"), l && (M.attr("transform", `translate(${-j / 2 - 3}, ${H + 10})`), L.attr("transform", "translate(" + (x - k.width / 2 - 5) + ", " + (P + H * 2 + 4) + ")"))) : M.attr("transform", "translate(-19, " + (b - 12 - H / 2) + ")");
	});
}, "drawBranches");
var yt = m$2(function(e, t, r, a, s) {
	return w.set(e, {
		pos: t,
		index: r
	}), t += 50 + (s ? 40 : 0) + (y === "TB" || y === "BT" ? a.width / 2 : 0), t;
}, "setBranchPosition");
var we = { draw: m$2(function(e, t, r, a) {
	Qe(), pt$1.debug("in gitgraph renderer", e + `
`, "id:", t, r);
	let s = a.db;
	if (!s.getConfig) {
		pt$1.error("getConfig method is not available on db");
		return;
	}
	let c = s.getConfig(), o = c.rotateCommitLabel ?? !1;
	W = s.getCommits();
	let n = s.getBranchesAsObjArray();
	y = s.getDirection();
	let d = ia(`[id="${t}"]`), { look: l, theme: p, themeVariables: g } = We$1(), { useGradient: i, gradientStart: u, gradientStop: f, filterColor: x } = g;
	if (i) {
		let C = d.append("defs").append("linearGradient").attr("id", t + "-gradient").attr("gradientUnits", "objectBoundingBox").attr("x1", "0%").attr("y1", "0%").attr("x2", "100%").attr("y2", "0%");
		C.append("stop").attr("offset", "0%").attr("stop-color", u).attr("stop-opacity", 1), C.append("stop").attr("offset", "100%").attr("stop-color", f).attr("stop-opacity", 1);
	}
	l === "neo" && V.has(p ?? "") && d.append("defs").append("filter").attr("id", t + "-drop-shadow").attr("height", "130%").attr("width", "130%").append("feDropShadow").attr("dx", "4").attr("dy", "4").attr("stdDeviation", 0).attr("flood-opacity", "0.06").attr("flood-color", x);
	let b = 0;
	n.forEach((C, K) => {
		let _ = Ce(C.name), M = d.append("g"), U = M.insert("g").attr("class", "branchLabel"), L = U.insert("g").attr("class", "label branch-label");
		L.node()?.appendChild(_);
		let k = _.getBBox();
		b = yt(C.name, b, K, k, o), L.remove(), U.remove(), M.remove();
	}), Be(d, W, !1, c), c.showBranches && ft(d, n, c, t), pt(d, W), Be(d, W, !0, c), Wo.insertTitle(d, "gitTitleText", c.titleTopMargin ?? 0, s.getDiagramTitle()), dl(void 0, d, c.diagramPadding, c.useMaxWidth);
}, "draw") };
var Te = 8;
var Ee = /* @__PURE__ */ new Set([
	"redux",
	"redux-dark",
	"redux-color",
	"redux-dark-color"
]);
var ut = /* @__PURE__ */ new Set(["redux-color", "redux-dark-color"]);
var xt = /* @__PURE__ */ new Set(["neo", "neo-dark"]);
var bt = /* @__PURE__ */ new Set([
	"dark",
	"redux-dark",
	"redux-dark-color",
	"neo-dark"
]);
var Bt = /* @__PURE__ */ new Set([
	"redux",
	"redux-dark",
	"redux-color",
	"redux-dark-color",
	"neo",
	"neo-dark"
]);
var Ct = m$2((e) => {
	let { svgId: t } = e, r = "";
	if (e.useGradient && t) for (let a = 0; a < e.THEME_COLOR_LIMIT; a++) r += `
      .label${a}  { fill: ${e.mainBkg}; stroke: url(${t}-gradient); stroke-width: ${e.strokeWidth};}
             `;
	return r;
}, "genGitGraphGradient");
var kt = m$2((e) => {
	let { theme: r, themeVariables: a } = ai(), { borderColorArray: s } = a, c = Ee.has(r);
	if (xt.has(r)) {
		let o = "";
		for (let n = 0; n < e.THEME_COLOR_LIMIT; n++) if (n === 0) o += `
        .branch-label${n} { fill: ${e.nodeBorder};}
        .commit${n} { stroke: ${e.nodeBorder};   }
        .commit-highlight${n} { stroke: ${e.nodeBorder}; fill: ${e.nodeBorder}; }
        .arrow${n} { stroke: ${e.nodeBorder}; }
        .commit-bullets { fill: ${e.nodeBorder}; }
        .commit-cherry-pick${n} { stroke: ${e.nodeBorder}; }
        ${Ct(e)}`;
		else {
			let d = n % Te;
			o += `
        .branch-label${n} { fill: ${e["gitBranchLabel" + d]}; }
        .commit${n} { stroke: ${e["git" + d]}; fill: ${e["git" + d]}; }
        .commit-highlight${n} { stroke: ${e["gitInv" + d]}; fill: ${e["gitInv" + d]}; }
        .arrow${n} { stroke: ${e["git" + d]}; }
        `;
		}
		return o;
	} else if (ut.has(r)) {
		let o = "";
		for (let n = 0; n < e.THEME_COLOR_LIMIT; n++) if (n === 0) o += `
        .branch-label${n} { fill: ${e.nodeBorder}; ${c ? `font-weight:${e.noteFontWeight}` : ""} }
        .commit${n} { stroke: ${e.nodeBorder}; }
        .commit-highlight${n} { stroke: ${e.nodeBorder}; fill: ${e.mainBkg}; }
        .label${n}  { fill: ${e.mainBkg}; stroke: ${e.nodeBorder}; stroke-width: ${e.strokeWidth}; ${c ? `font-weight:${e.noteFontWeight}` : ""} }
        .arrow${n} { stroke: ${e.nodeBorder}; }
        .commit-bullets { fill: ${e.nodeBorder}; }
        `;
		else {
			let d = n % s.length;
			o += `
        .branch-label${n} { fill: ${e.nodeBorder}; ${c ? `font-weight:${e.noteFontWeight}` : ""} }
        .commit${n} { stroke: ${s[d]}; fill: ${s[d]}; }
        .commit-highlight${n} { stroke: ${s[d]}; fill: ${s[d]}; }
        .label${n}  { fill: ${bt.has(r) ? e.mainBkg : s[d]}; stroke: ${s[d]};  stroke-width: ${e.strokeWidth}; }
        .arrow${n} { stroke: ${s[d]}; }
        `;
		}
		return o;
	} else {
		let o = "";
		for (let n = 0; n < e.THEME_COLOR_LIMIT; n++) o += `
        .branch-label${n} { fill: ${e.nodeBorder}; ${c ? `font-weight:${e.noteFontWeight}` : ""} }
        .commit${n} { stroke: ${e.nodeBorder};   }
        .commit-highlight${n} { stroke: ${e.nodeBorder}; fill: ${e.nodeBorder}; }
        .label${n}  { fill: ${e.mainBkg}; stroke: ${e.nodeBorder}; stroke-width: ${e.strokeWidth}; ${c ? `font-weight:${e.noteFontWeight}` : ""}}
        .arrow${n} { stroke: ${e.nodeBorder}; }
        .commit-bullets { fill: ${e.nodeBorder}; }
        .commit-cherry-pick${n} { stroke: ${e.nodeBorder}; }
        `;
		return o;
	}
}, "genColor");
var wt = m$2((e) => `${Array.from({ length: e.THEME_COLOR_LIMIT }, (t, r) => r).map((t) => {
	let r = t % Te;
	return `
        .branch-label${t} { fill: ${e["gitBranchLabel" + r]}; }
        .commit${t} { stroke: ${e["git" + r]}; fill: ${e["git" + r]}; }
        .commit-highlight${t} { stroke: ${e["gitInv" + r]}; fill: ${e["gitInv" + r]}; }
        .label${t}  { fill: ${e["git" + r]}; }
        .arrow${t} { stroke: ${e["git" + r]}; }
        `;
}).join(`
`)}`, "normalTheme");
var or = {
	parser: be,
	db: F,
	renderer: we,
	styles: m$2((e) => {
		let { theme: r } = ai(), a = Bt.has(r);
		return `
  .commit-id,
  .commit-msg,
  .branch-label {
    fill: lightgrey;
    color: lightgrey;
    font-family: 'trebuchet ms', verdana, arial, sans-serif;
    font-family: var(--mermaid-font-family);
  }
  
  ${a ? kt(e) : wt(e)}

  .branch {
    stroke-width: ${e.strokeWidth};
    stroke: ${e.commitLineColor ?? e.lineColor};
    stroke-dasharray:  ${a ? "4 2" : "2"};
  }
  .commit-label { font-size: ${e.commitLabelFontSize}; fill: ${a ? e.nodeBorder : e.commitLabelColor}; ${a ? `font-weight:${e.noteFontWeight};` : ""}}
  .commit-label-bkg { font-size: ${e.commitLabelFontSize}; fill: ${a ? "transparent" : e.commitLabelBackground}; opacity: ${a ? "" : .5};  }
  .tag-label { font-size: ${e.tagLabelFontSize}; fill: ${e.tagLabelColor};}
  .tag-label-bkg { fill: ${a ? e.mainBkg : e.tagLabelBackground}; stroke: ${a ? e.nodeBorder : e.tagLabelBorder}; ${a ? `filter:${e.dropShadow}` : ""}  }
  .tag-hole { fill: ${e.textColor}; }

  .commit-merge {
    stroke: ${a ? e.mainBkg : e.primaryColor};
    fill: ${a ? e.mainBkg : e.primaryColor};
  }
  .commit-reverse {
    stroke: ${a ? e.mainBkg : e.primaryColor};
    fill: ${a ? e.mainBkg : e.primaryColor};
    stroke-width: ${a ? e.strokeWidth : 3};
  }
  .commit-highlight-outer {
  }
  .commit-highlight-inner {
    stroke: ${a ? e.mainBkg : e.primaryColor};
    fill: ${a ? e.mainBkg : e.primaryColor};
  }

  .arrow {
    /* Intentional: neo themes keep the bold 8px arrow (like classic themes); only redux-geometry themes use the thinner options.strokeWidth. */
    stroke-width: ${Ee.has(r) ? e.strokeWidth : 8};
    stroke-linecap: round;
    fill: none
  }
  .gitTitleText {
    text-anchor: middle;
    font-size: 18px;
    fill: ${e.textColor};
  }
`;
	}, "getStyles")
};
export { or as diagram };
