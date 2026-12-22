// Isolated HTML sandbox helpers shared by Vite frontend and Node unit tests

export const ANTIGRAVITY_TAILWIND_CDN_RE =
  /^https?:\/\/www\.gstatic\.com\/antigravity\/web\/dev\/tailwindcss\.min\.js(?:[?#][^"']*)?$/i;

const ANTIGRAVITY_SEMANTIC_TOKEN_RE =
  /var\(\s*--(?:foreground|muted-foreground|card-border|code-foreground|primary-foreground|secondary-foreground|chart-[1-6])\b/i;

export function hasAntigravityTailwindUrl(rawHtml = '') {
  return /https?:\/\/www\.gstatic\.com\/antigravity\/web\/dev\/tailwindcss\.min\.js\b/i.test(String(rawHtml || ''));
}

export function isAntigravityGenerativeUiHtml(rawHtml = '') {
  const src = String(rawHtml || '');
  if (!src) return false;
  return hasAntigravityTailwindUrl(src) || ANTIGRAVITY_SEMANTIC_TOKEN_RE.test(src);
}

function buildAntigravityThemeStyleBlock(opts = {}) {
  const inlineEmbed = Boolean(opts.inlineEmbed);
  return `<style data-dsh-agy-theme="1">
:root, :root.light {
  color-scheme: light;
  --background: #ffffff;
  --content: #f8fafc;
  --card: #f8fafc;
  --sidebar: #f1f5f9;
  --card-border: #e2e8f0;
  --border: #cbd5e1;
  --foreground: #0f172a;
  --muted-foreground: #475569;
  --placeholder: #94a3b8;
  --code-foreground: #1e293b;
  --primary: #2563eb;
  --primary-foreground: #ffffff;
  --secondary: #f1f5f9;
  --secondary-foreground: #0f172a;
  --accent: #eef2ff;
  --link: #2563eb;
  --success: #16a34a;
  --warning: #d97706;
  --error: #dc2626;
  --chart-1: #2563eb;
  --chart-2: #7c3aed;
  --chart-3: #0891b2;
  --chart-4: #16a34a;
  --chart-5: #ea580c;
  --chart-6: #db2777;
}
:root.dark {
  color-scheme: dark;
  --background: #0f172a;
  --content: #0b1120;
  --card: #1e293b;
  --sidebar: #111827;
  --card-border: #334155;
  --border: #475569;
  --foreground: #f1f5f9;
  --muted-foreground: #94a3b8;
  --placeholder: #64748b;
  --code-foreground: #e2e8f0;
  --primary: #60a5fa;
  --primary-foreground: #0f172a;
  --secondary: #1e293b;
  --secondary-foreground: #f1f5f9;
  --accent: #1e3a5f;
  --link: #60a5fa;
  --success: #34d399;
  --warning: #fbbf24;
  --error: #f87171;
  --chart-1: #60a5fa;
  --chart-2: #a78bfa;
  --chart-3: #22d3ee;
  --chart-4: #34d399;
  --chart-5: #fb923c;
  --chart-6: #f472b6;
}
html {
  margin: 0;
  padding: 0;
  background: var(--background);
  color: var(--foreground);
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif;
  font-size: 14px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
body {
  margin: 0;
  padding: 0;
  color: var(--foreground);
}
html.dsh-agy-standalone-flush {
  padding: 12px 14px;
  box-sizing: border-box;
}
html.dsh-agy-inline, html.dsh-agy-inline body {
  height: auto !important;
  min-height: 0 !important;
}
</style>`;
}

function buildAntigravityThemeSyncScript(initialTheme = 'light') {
  const safeTheme = initialTheme === 'dark' ? 'dark' : 'light';
  return `<script data-dsh-agy-theme-sync="1">(function(){
function applyThemeClass(t){
  var dark=t==='dark';
  var root=document.documentElement;
  if(!root)return;
  root.classList.toggle('dark',dark);
  root.classList.toggle('light',!dark);
}
applyThemeClass('${safeTheme}');
window.addEventListener('message',function(e){
  if(e.source!==window.parent||!e.data||e.data.type!=='dsh:theme-change')return;
  applyThemeClass(e.data.theme==='dark'?'dark':'light');
  try{window.dispatchEvent(new Event('themechange'));}catch(_){}
});
})();</script>`;
}

function buildInlineEmbedHeightReporterScript(embedId) {
  const safeId = String(embedId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) return '';
  return `<script data-dsh-embed-sizer="1">(function(){
var embedId='${safeId}';
var lastSent=0;
var timer=0;
function measure(){
  var body=document.body;
  if(!body)return 0;
  var rect=body.getBoundingClientRect?body.getBoundingClientRect():null;
  var h=rect&&rect.height>0?Math.ceil(rect.height):0;
  var kids=body.children||[];
  var maxBottom=0;
  for(var i=0;i<kids.length;i++){
    var kr=kids[i].getBoundingClientRect?kids[i].getBoundingClientRect():null;
    if(kr&&kr.bottom>maxBottom)maxBottom=kr.bottom;
  }
  if(maxBottom>h)h=Math.ceil(maxBottom);
  if(body.scrollHeight&&body.scrollHeight>h&&body.scrollHeight<h+48)h=body.scrollHeight;
  return h;
}
function postHeight(force){
  var h=measure();
  if(!h||h<24)return;
  if(!force&&Math.abs(h-lastSent)<2)return;
  lastSent=h;
  try{window.parent.postMessage({type:'dsh:embed-height',embedId:embedId,height:h},'*');}catch(_){}
}
function schedule(delay){
  if(timer)window.clearTimeout(timer);
  timer=window.setTimeout(function(){timer=0;postHeight(false);},delay||24);
}
if(typeof ResizeObserver==='function'){
  try{
    var ro=new ResizeObserver(function(){schedule(20);});
    if(document.body)ro.observe(document.body);
    if(document.documentElement)ro.observe(document.documentElement);
  }catch(_){}
}
if(typeof MutationObserver==='function'&&document.head){
  try{
    var mo=new MutationObserver(function(){
      if(typeof requestAnimationFrame==='function'){requestAnimationFrame(function(){postHeight(false);});}
      schedule(30);
    });
    mo.observe(document.head,{childList:true,subtree:true,characterData:true});
  }catch(_){}
}
if(document.readyState==='loading'){
  document.addEventListener('DOMContentLoaded',function(){
    postHeight(true);
    if(typeof requestAnimationFrame==='function'){requestAnimationFrame(function(){postHeight(true);});}
    schedule(120);
  });
}else{
  postHeight(true);
  if(typeof requestAnimationFrame==='function'){requestAnimationFrame(function(){postHeight(true);});}
}
window.addEventListener('load',function(){
  postHeight(true);
  if(typeof requestAnimationFrame==='function'){requestAnimationFrame(function(){postHeight(true);});}
  window.setTimeout(function(){postHeight(true);},200);
  window.setTimeout(function(){postHeight(true);},600);
});
window.addEventListener('resize',function(){schedule(30);});
window.setTimeout(function(){postHeight(true);},120);
window.setTimeout(function(){postHeight(true);},450);
})();</script>`;
}

function addHtmlRootClasses(html, classesToAdd = []) {
  const valid = classesToAdd.filter(Boolean);
  if (!valid.length) return html;
  return html.replace(/<html([^>]*)>/i, (full, attrs = '') => {
    if (/\bclass\s*=\s*(["'])([^"']*)\1/i.test(attrs)) {
      const updated = attrs.replace(/\bclass\s*=\s*(["'])([^"']*)\1/i, (_m, q, existing) => {
        const merged = Array.from(new Set([...String(existing || '').split(/\s+/).filter(Boolean), ...valid])).join(' ');
        return `class=${q}${merged}${q}`;
      });
      return `<html${updated}>`;
    }
    return `<html${attrs} class="${valid.join(' ')}">`;
  });
}

export function isHtmlFileName(nameOrPath = '') {
  const clean = String(nameOrPath || '').split('?')[0].split('#')[0].trim();
  return /\.(html?|xhtml)$/i.test(clean);
}

export function escapeSrcdocAttr(rawHtml) {
  return String(rawHtml ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function resolveRelativeAssetPath(baseFilePath, assetRef) {
  const cleanRef = String(assetRef || '').split('#')[0].split('?')[0].trim();
  if (!cleanRef) return '';
  const normBase = String(baseFilePath || '').split('#')[0].split('?')[0].replace(/\\/g, '/').trim();
  const isAbs = normBase.startsWith('/');
  const baseParts = normBase.split('/').filter(Boolean);
  if (baseParts.length > 0) baseParts.pop(); // drop filename
  for (const seg of cleanRef.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (baseParts.length > 0) baseParts.pop();
    } else {
      baseParts.push(seg);
    }
  }
  return (isAbs ? '/' : '') + baseParts.join('/');
}

function buildMobileFitAndSlideAdapterScript(initialFitMode = 'fit', lang = 'zh') {
  const safeInitMode = initialFitMode === 'actual' ? 'actual' : 'fit';
  const prevLabel = lang === 'en' ? '‹ Prev' : '‹ 上一页';
  const nextLabel = lang === 'en' ? 'Next ›' : '下一页 ›';
  return `<script data-dsh-mobile-adapter="1">(function(){
var fitMode='${safeInitMode}';
var styleEl=null;
var navEl=null;
var stageEl=null;
var stageNaturalW=0;
var stageNaturalH=0;
var slideEls=[];
var isPagedDeck=false;
var touchStartX=0;
var touchStartY=0;
var touchTracking=false;

function ensureStyle(){
  if(!styleEl){
    styleEl=document.createElement('style');
    styleEl.id='__dshFitStyle';
    (document.head||document.documentElement).appendChild(styleEl);
  }
  return styleEl;
}

function detectSlides(){
  var found=Array.prototype.slice.call(document.querySelectorAll('.slide,section[data-slide],.reveal .slides>section'));
  if(found.length<=1){
    slideEls=[];
    isPagedDeck=false;
    return;
  }
  var paged=(typeof window.showSlide==='function')||Boolean(document.querySelector('.reveal'));
  if(!paged){
    for(var i=0;i<found.length;i++){
      var cs=window.getComputedStyle(found[i]);
      if(cs.display==='none'||found[i].classList.contains('is-active')||found[i].classList.contains('active')){
        paged=true;
        break;
      }
    }
  }
  slideEls=paged?found:[];
  isPagedDeck=paged;
}

function getActiveSlideIndex(){
  if(!slideEls.length)return 0;
  for(var i=0;i<slideEls.length;i++){
    if(slideEls[i].classList.contains('is-active')||slideEls[i].classList.contains('active'))return i;
  }
  for(var j=0;j<slideEls.length;j++){
    if(window.getComputedStyle(slideEls[j]).display!=='none')return j;
  }
  return 0;
}

function updateSlideNav(){
  if(!navEl||!isPagedDeck)return;
  var idx=getActiveSlideIndex();
  var total=slideEls.length;
  var lbl=navEl.querySelector('[data-dsh-slide-pos]');
  if(lbl)lbl.textContent=(idx+1)+' / '+total;
  var prevBtn=navEl.querySelector('[data-dsh-slide-prev]');
  var nextBtn=navEl.querySelector('[data-dsh-slide-next]');
  if(prevBtn){
    prevBtn.disabled=idx<=0;
    prevBtn.style.opacity=idx<=0?'0.38':'1';
  }
  if(nextBtn){
    nextBtn.disabled=idx>=total-1;
    nextBtn.style.opacity=idx>=total-1?'0.38':'1';
  }
}

function dispatchSlideKey(dir){
  var beforeIdx=getActiveSlideIndex();
  var key=dir>0?'ArrowRight':'ArrowLeft';
  var keyCode=dir>0?39:37;
  var ev=new KeyboardEvent('keydown',{key:key,code:key,keyCode:keyCode,which:keyCode,bubbles:true,cancelable:true});
  document.dispatchEvent(ev);
  if(getActiveSlideIndex()===beforeIdx){
    try{
      if(window.Reveal&&typeof window.Reveal.next==='function'){
        if(dir>0)window.Reveal.next();else window.Reveal.prev();
      }else if(typeof window.showSlide==='function'){
        var nextIdx=Math.max(0,Math.min(slideEls.length-1,beforeIdx+(dir>0?1:-1)));
        window.showSlide(nextIdx);
      }
    }catch(e){}
  }
  updateSlideNav();
  window.setTimeout(updateSlideNav,40);
}

function ensureSlideNav(){
  detectSlides();
  if(!isPagedDeck){
    if(navEl&&navEl.parentNode)navEl.parentNode.removeChild(navEl);
    navEl=null;
    return;
  }
  if(!navEl){
    navEl=document.createElement('div');
    navEl.id='__dshSlideNav';
    navEl.setAttribute('style','position:fixed;left:50%;bottom:max(10px,env(safe-area-inset-bottom));transform:translateX(-50%);z-index:2147483647;display:inline-flex;align-items:center;gap:8px;padding:6px 10px;border-radius:999px;background:rgba(15,23,42,0.88);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);border:1px solid rgba(255,255,255,0.18);box-shadow:0 8px 24px rgba(0,0,0,0.42);color:#f8fafc;font:600 12.5px/1 -apple-system,BlinkMacSystemFont,sans-serif;white-space:nowrap;user-select:none;-webkit-user-select:none;');
    navEl.innerHTML='<button type="button" data-dsh-slide-prev="1" style="border:none;background:rgba(255,255,255,0.14);color:#fff;border-radius:999px;padding:7px 12px;font:600 12px/1 -apple-system,sans-serif;white-space:nowrap;flex-shrink:0;cursor:pointer;">${prevLabel}</button><span data-dsh-slide-pos="1" style="min-width:44px;text-align:center;font-variant-numeric:tabular-nums;color:#e2e8f0;white-space:nowrap;flex-shrink:0;">1 / '+slideEls.length+'</span><button type="button" data-dsh-slide-next="1" style="border:none;background:rgba(255,255,255,0.14);color:#fff;border-radius:999px;padding:7px 12px;font:600 12px/1 -apple-system,sans-serif;white-space:nowrap;flex-shrink:0;cursor:pointer;">${nextLabel}</button>';
    var prevBtn=navEl.querySelector('[data-dsh-slide-prev]');
    var nextBtn=navEl.querySelector('[data-dsh-slide-next]');
    if(prevBtn)prevBtn.addEventListener('click',function(e){e.stopPropagation();dispatchSlideKey(-1);});
    if(nextBtn)nextBtn.addEventListener('click',function(e){e.stopPropagation();dispatchSlideKey(1);});
    (document.body||document.documentElement).appendChild(navEl);
    if(typeof MutationObserver==='function'&&slideEls.length){
      var mo=new MutationObserver(updateSlideNav);
      for(var i=0;i<slideEls.length;i++){
        mo.observe(slideEls[i],{attributes:true,attributeFilter:['class','style']});
      }
    }
    window.addEventListener('hashchange',updateSlideNav);
  }
  updateSlideNav();
}

function detectStage(){
  var cand=document.querySelector('.stage,.deck-stage,.slides-stage,.reveal .slides');
  if(!cand&&isPagedDeck&&slideEls.length&&slideEls[0].parentElement&&slideEls[0].parentElement!==document.body){
    cand=slideEls[0].parentElement;
  }
  if(cand){
    var prevT=cand.style.transform;
    cand.style.transform='none';
    var w=cand.offsetWidth||Math.round(cand.getBoundingClientRect().width)||0;
    var h=cand.offsetHeight||Math.round(cand.getBoundingClientRect().height)||0;
    cand.style.transform=prevT;
    if(w>=540&&h>=300){
      stageEl=cand;
      stageNaturalW=w;
      stageNaturalH=h;
      return;
    }
  }
  stageEl=null;
  stageNaturalW=0;
  stageNaturalH=0;
}

function applyLayout(){
  ensureSlideNav();
  detectStage();
  var vw=Math.max(200,window.innerWidth||document.documentElement.clientWidth||390);
  var vh=Math.max(200,window.innerHeight||document.documentElement.clientHeight||500);
  var st=ensureStyle();
  var navPad=isPagedDeck?54:0;

  if(stageEl&&stageNaturalW>0&&stageNaturalH>0){
    document.documentElement.style.zoom='';
    if(fitMode==='actual'){
      stageEl.style.transform='';
      stageEl.style.transformOrigin='';
      st.textContent='@media print{#__dshSlideNav{display:none!important;}}html{width:auto!important;min-width:100%!important;height:auto!important;min-height:100%!important;margin:0!important;padding:0!important;overflow:auto!important;-webkit-overflow-scrolling:touch!important;}body{width:max-content!important;min-width:100%!important;height:auto!important;min-height:100%!important;margin:0!important;display:block!important;overflow:visible!important;padding:0 0 '+navPad+'px 0!important;box-sizing:border-box!important;}';
      return;
    }
    var availW=vw;
    var availH=Math.max(160,vh-navPad);
    var scale=Math.min(availW/stageNaturalW,availH/stageNaturalH);
    if(scale<0.995){
      st.textContent='@media print{#__dshSlideNav{display:none!important;}}html{width:100%!important;height:100%!important;margin:0!important;padding:0!important;overflow:hidden!important;background:#0f172a!important;}body{width:100%!important;height:100%!important;margin:0!important;padding:0 0 '+navPad+'px 0!important;box-sizing:border-box!important;overflow:hidden!important;display:flex!important;flex-direction:column!important;align-items:center!important;justify-content:center!important;background:#0f172a!important;}';
      stageEl.style.transform='scale('+scale.toFixed(4)+')';
      stageEl.style.transformOrigin='center center';
      stageEl.style.flexShrink='0';
    }else{
      st.textContent='@media print{#__dshSlideNav{display:none!important;}}';
      stageEl.style.transform='';
      stageEl.style.transformOrigin='';
    }
    return;
  }

  document.documentElement.style.zoom='';
  st.textContent='@media print{#__dshSlideNav{display:none!important;}}';
  if(document.documentElement&&document.documentElement.classList&&document.documentElement.classList.contains('dsh-agy-ui')){
    return;
  }
  var naturalW=Math.max(
    document.documentElement?document.documentElement.scrollWidth:0,
    document.body?document.body.scrollWidth:0
  );
  if(fitMode==='fit'&&naturalW>vw+16){
    var z=Math.max(0.25,Math.min(1,vw/naturalW));
    document.documentElement.style.zoom=z.toFixed(4);
    st.textContent='@media print{#__dshSlideNav{display:none!important;}}html,body{overflow-x:hidden!important;overflow-y:auto!important;-webkit-overflow-scrolling:touch!important;}';
  }else if(fitMode==='actual'&&naturalW>vw+16){
    st.textContent='@media print{#__dshSlideNav{display:none!important;}}html,body{overflow:auto!important;-webkit-overflow-scrolling:touch!important;}';
  }
}

document.addEventListener('touchstart',function(e){
  if(!isPagedDeck||fitMode!=='fit'||!e.touches||e.touches.length!==1)return;
  if(e.target&&e.target.closest&&e.target.closest('#__dshSlideNav,button,a,input,textarea,select'))return;
  touchTracking=true;
  touchStartX=e.touches[0].clientX;
  touchStartY=e.touches[0].clientY;
},{passive:true});

document.addEventListener('touchend',function(e){
  if(!touchTracking||!e.changedTouches||!e.changedTouches.length)return;
  touchTracking=false;
  var dx=e.changedTouches[0].clientX-touchStartX;
  var dy=e.changedTouches[0].clientY-touchStartY;
  if(Math.abs(dx)>=42&&Math.abs(dx)>Math.abs(dy)*1.3){
    dispatchSlideKey(dx<0?1:-1);
  }
},{passive:true});

window.addEventListener('message',function(e){
  if(e.source!==window.parent||!e.data||e.data.type!=='dsh:html-fit-mode')return;
  fitMode=e.data.mode==='actual'?'actual':'fit';
  applyLayout();
});

var rafId=0;
function scheduleLayout(){
  if(rafId)cancelAnimationFrame(rafId);
  rafId=requestAnimationFrame(function(){rafId=0;applyLayout();});
}
window.addEventListener('resize',scheduleLayout);
window.addEventListener('orientationchange',function(){window.setTimeout(scheduleLayout,120);});
if(document.readyState==='loading'){
  document.addEventListener('DOMContentLoaded',function(){scheduleLayout();window.setTimeout(scheduleLayout,120);});
}else{
  scheduleLayout();
  window.setTimeout(scheduleLayout,120);
}
window.addEventListener('load',function(){scheduleLayout();window.setTimeout(scheduleLayout,120);});
})();</script>`;
}

export function buildSandboxedHtmlSrcdoc(rawHtml, opts = {}) {
  let html = String(rawHtml || '');
  if (!html.trim()) return '<!doctype html><html><body></body></html>';

  const isInlineEmbed = opts.inlineEmbed === true;
  const effectiveTheme = opts.theme === 'dark' ? 'dark' : 'light';
  const isAgyUi = opts.antigravityEmbed === true || isAntigravityGenerativeUiHtml(html);
  const cleanOrigin = String(opts.origin || '').replace(/\/+$/, '').replace(/[^a-zA-Z0-9:/.%-]/g, '');
  const hasAllowlistedTailwind = Boolean(cleanOrigin && hasAntigravityTailwindUrl(html));

  // Ensure mobile responsive viewport and strict exfiltration-blocking CSP
  const originPrefixForCsp = ((opts.hostId && opts.mediaTicket) || hasAllowlistedTailwind)
    ? cleanOrigin
    : '';
  const cspOriginSrc = originPrefixForCsp ? ` ${originPrefixForCsp}` : '';
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="default-src 'self'${cspOriginSrc} 'unsafe-inline' 'unsafe-eval' data: blob:; img-src 'self'${cspOriginSrc} data: blob:; font-src 'self'${cspOriginSrc} data: blob:; connect-src 'none'; form-action 'none';">`;
  const viewportMeta = '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">';
  const needsLocalRewrite = Boolean(opts.hostId && opts.mediaTicket);
  const originPrefix = cleanOrigin || String(opts.origin || '').replace(/\/+$/, '');
  const encodedHost = encodeURIComponent(opts.hostId || '');
  let runtimeAssetRewriteSnippet = '';
  if (needsLocalRewrite) {
    const rawBaseDir = resolveRelativeAssetPath(opts.relPath || '', '.');
    const baseDir = rawBaseDir === '/' ? '' : rawBaseDir.replace(/\/+$/, '');
    const fixedQp = new URLSearchParams();
    if (opts.cwd) fixedQp.set('cwd', opts.cwd);
    if (opts.agentId) fixedQp.set('agentId', opts.agentId);
    fixedQp.set('mt', opts.mediaTicket);
    const safeJson = s => JSON.stringify(String(s || '')).replace(/</g, '\\u003c');
    runtimeAssetRewriteSnippet =
      `try{var __bd=${safeJson(baseDir)},__sb=${safeJson(`${originPrefix}/api/hosts/${encodedHost}/fs/stream?`)},__fp=${safeJson(`&${fixedQp.toString()}`)};` +
      `var __rw=function(u){if(typeof u!=="string")return u;var t=u.trim();if(!t||t.slice(0,2)==="//"||t[0]==="#"||/^[a-z][a-z0-9+.-]*:/i.test(t)||/^\\/(?:api|sandbox-vendor)\\//i.test(t))return u;var c=t.split("#")[0].split("?")[0].replace(/^(\\.\\/|\\/)+/,"");if(!c||c.indexOf("..")!==-1)return u;return __sb+"path="+encodeURIComponent(__bd?(__bd+"/"+c):c)+__fp;};` +
      `var __sa=Element.prototype.setAttribute;Element.prototype.setAttribute=function(k,v){try{var tn=(this.tagName||"").toUpperCase();if(typeof k==="string"&&typeof v==="string"&&((/^(?:src|poster)$/i.test(k)&&/^(?:IMG|SOURCE|SCRIPT|VIDEO|AUDIO)$/.test(tn))||(/^(?:href|xlink:href)$/i.test(k)&&(tn==="LINK"||tn==="IMAGE")))){v=__rw(v);}}catch(_){}return __sa.call(this,k,v);};` +
      `[[HTMLImageElement,"src"],[HTMLSourceElement,"src"],[HTMLScriptElement,"src"],[HTMLLinkElement,"href"],[HTMLVideoElement,"src"],[HTMLVideoElement,"poster"],[HTMLAudioElement,"src"]].forEach(function(pair){try{var C=pair[0],p=pair[1];var d=Object.getOwnPropertyDescriptor(C.prototype,p);if(d&&d.set){Object.defineProperty(C.prototype,p,{configurable:true,get:d.get,set:function(v){return d.set.call(this,__rw(v));}});}}catch(_){}});}catch(e){}`;
  }
  const historyGuardScript = `<script data-dsh-sandbox-shim="1">(function(){try{var h=window.history;if(h){["replaceState","pushState"].forEach(function(k){var fn=h[k];if(typeof fn!=="function")return;h[k]=function(){try{return fn.apply(h,arguments);}catch(e){return undefined;}};});}}catch(e){}try{window.localStorage.getItem("__dsh_probe__");}catch(e){var mk=function(){var m=Object.create(null);return{get length(){return Object.keys(m).length;},key:function(i){return Object.keys(m)[i]||null;},getItem:function(k){return Object.prototype.hasOwnProperty.call(m,String(k))?m[String(k)]:null;},setItem:function(k,v){m[String(k)]=String(v);},removeItem:function(k){delete m[String(k)];},clear:function(){for(var k in m)delete m[k];}};};try{Object.defineProperty(window,"localStorage",{value:mk(),configurable:true});}catch(_){}try{Object.defineProperty(window,"sessionStorage",{value:mk(),configurable:true});}catch(_){}}${runtimeAssetRewriteSnippet}})();</script>`;
  const agyThemeHead = isAgyUi
    ? `${buildAntigravityThemeStyleBlock({ inlineEmbed: isInlineEmbed })}${buildAntigravityThemeSyncScript(effectiveTheme)}`
    : '';
  const importMapPlaceholder = '<!--__DSH_IMPORTMAP__-->';
  const injectedHead = `${cspMeta}${/<meta[^>]+name=["']viewport["']/i.test(html) ? '' : viewportMeta}${agyThemeHead}${historyGuardScript}${importMapPlaceholder}`;
  if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<head([^>]*)>/i, (_m, attrs) => `<head${attrs}>${injectedHead}`);
  } else if (/<html[^>]*>/i.test(html)) {
    html = html.replace(/<html([^>]*)>/i, (_m, attrs) => `<html${attrs}><head>${injectedHead}</head>`);
  } else {
    html = `<!doctype html><html><head><meta charset="utf-8">${injectedHead}</head><body>${html}</body></html>`;
  }

  if (isAgyUi) {
    const isFlushBody = /<body\b[^>]*\b(?:bg-transparent|p-0)\b/i.test(html);
    html = addHtmlRootClasses(html, [
      'dsh-agy-ui',
      effectiveTheme,
      isInlineEmbed ? 'dsh-agy-inline' : '',
      !isInlineEmbed && isFlushBody ? 'dsh-agy-standalone-flush' : '',
    ]);
  }

  // Rewrite relative local assets (./style.css, ./app.js, images) via read-only mediaTicket (never HUB_TOKEN!),
  // and rewrite Antigravity's single allowlisted Tailwind runtime URL to PocketAgents' same-origin Hub vendor proxy.
  // Preserve <script> and <style> inner bodies verbatim so JS template literals like `<img src="${A.hero}">`
  // or string concatenations are NEVER corrupted into bogus `/fs/stream?path=.../%24%7BA.hero%7D` requests,
  // while still rewriting external `<script src="./app.js">` attributes on the opening tag itself.
  const importMapEntries = Object.create(null);
  if (needsLocalRewrite || hasAllowlistedTailwind) {
    const rewriteAttrsInHtml = segment =>
      segment.replace(
        /\b(src|href)\s*=\s*(["'])([^"']+)\2/gi,
        (fullMatch, attrName, quote, rawVal) => {
          const trimmed = String(rawVal || '').trim();
          if (
            hasAllowlistedTailwind &&
            /^src$/i.test(attrName) &&
            ANTIGRAVITY_TAILWIND_CDN_RE.test(trimmed)
          ) {
            return `${attrName}=${quote}${originPrefix}/sandbox-vendor/tailwindcss.min.js${quote}`;
          }
          if (!needsLocalRewrite) return fullMatch;
          const isRootRelativeLocal =
            trimmed.startsWith('/') &&
            !trimmed.startsWith('//') &&
            !/^\/(?:api|sandbox-vendor)\//i.test(trimmed);
          if (
            !trimmed ||
            (!isRootRelativeLocal && /^(?:https?:|\/\/|data:|blob:|mailto:|tel:|javascript:|about:|#|\/)/i.test(trimmed)) ||
            /\$\{|\{\{|<%/.test(trimmed)
          ) {
            return fullMatch;
          }
          const relTarget = isRootRelativeLocal ? trimmed.slice(1) : trimmed;
          const resolvedPath = resolveRelativeAssetPath(opts.relPath || '', relTarget);
          if (!resolvedPath) return fullMatch;
          const qp = new URLSearchParams({ path: resolvedPath });
          if (opts.cwd) qp.set('cwd', opts.cwd);
          if (opts.agentId) qp.set('agentId', opts.agentId);
          qp.set('mt', opts.mediaTicket);
          const streamHref = `${originPrefix}/api/hosts/${encodedHost}/fs/stream?${qp.toString()}`;
          if (/\.(?:m?js)(?:[?#]|$)/i.test(relTarget) && originPrefix) {
            const cleanNoQuery = relTarget.split('#')[0].split('?')[0].replace(/^\.\//, '');
            const segs = cleanNoQuery.split('/').filter(Boolean);
            const baseName = segs[segs.length - 1] || '';
            const fsBase = `${originPrefix}/api/hosts/${encodedHost}/fs`;
            // Use valid absolute URL keys in importmap (relative keys throw TypeError on about:srcdoc)
            if (baseName) {
              importMapEntries[`${fsBase}/${baseName}`] = streamHref;
            }
            if (segs.length >= 2) {
              importMapEntries[`${fsBase}/${segs.slice(1).join('/')}`] = streamHref;
              importMapEntries[`${fsBase}/${segs.join('/')}`] = streamHref;
            }
          }
          return `${attrName}=${quote}${streamHref}${quote}`;
        }
      );

    const rawBlockRe = /(<(?:script|style)\b[^>]*>)([\s\S]*?)(<\/(?:script|style)\s*>)/gi;
    let rebuilt = '';
    let lastIdx = 0;
    for (const match of html.matchAll(rawBlockRe)) {
      const idx = match.index ?? 0;
      if (idx > lastIdx) {
        rebuilt += rewriteAttrsInHtml(html.slice(lastIdx, idx));
      }
      rebuilt += rewriteAttrsInHtml(match[1]) + match[2] + match[3];
      lastIdx = idx + match[0].length;
    }
    if (lastIdx < html.length) {
      rebuilt += rewriteAttrsInHtml(html.slice(lastIdx));
    }
    html = rebuilt;
  }

  const importMapTag = Object.keys(importMapEntries).length > 0
    ? `<script type="importmap" data-dsh-importmap="1">${JSON.stringify({ imports: importMapEntries }).replace(/</g, '\\u003c')}</script>`
    : '';
  html = html.replace(importMapPlaceholder, () => importMapTag);

  // Inject zero-dependency mobile auto-fit scaling + touch slide navigation adapter
  // (runs after asset rewriting so adapter code is untouched and keeps full sandbox/CSP isolation).
  const tailScripts = [];
  if (isInlineEmbed && opts.embedId) {
    tailScripts.push(buildInlineEmbedHeightReporterScript(opts.embedId));
  }
  if (opts.disableMobileAdapter !== true && !isInlineEmbed) {
    tailScripts.push(buildMobileFitAndSlideAdapterScript(opts.fitMode || 'fit', opts.lang || 'zh'));
  }
  if (tailScripts.length > 0) {
    const adapterScript = tailScripts.join('');
    if (/<\/body>/i.test(html)) {
      html = html.replace(/<\/body>/i, () => `${adapterScript}</body>`);
    } else if (/<\/html>/i.test(html)) {
      html = html.replace(/<\/html>/i, () => `${adapterScript}</html>`);
    } else {
      html = `${html}${adapterScript}`;
    }
  }

  return html;
}
