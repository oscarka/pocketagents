// Isolated HTML sandbox helpers shared by Vite frontend and Node unit tests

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
  const normBase = String(baseFilePath || '').replace(/\\/g, '/').trim();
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

  // Ensure mobile responsive viewport and strict exfiltration-blocking CSP
  const originPrefixForCsp = opts.hostId && opts.mediaTicket
    ? String(opts.origin || '').replace(/\/+$/, '').replace(/[^a-zA-Z0-9:/.%-]/g, '')
    : '';
  const cspOriginSrc = originPrefixForCsp ? ` ${originPrefixForCsp}` : '';
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="default-src 'self'${cspOriginSrc} 'unsafe-inline' 'unsafe-eval' data: blob:; img-src 'self'${cspOriginSrc} data: blob:; font-src 'self'${cspOriginSrc} data: blob:; connect-src 'none'; form-action 'none';">`;
  const viewportMeta = '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">';
  const historyGuardScript = opts.disableMobileAdapter === true
    ? ''
    : '<script data-dsh-sandbox-shim="1">(function(){try{var h=window.history;if(!h)return;["replaceState","pushState"].forEach(function(k){var fn=h[k];if(typeof fn!=="function")return;h[k]=function(){try{return fn.apply(h,arguments);}catch(e){return undefined;}};});}catch(e){}})();</script>';
  const injectedHead = `${cspMeta}${/<meta[^>]+name=["']viewport["']/i.test(html) ? '' : viewportMeta}${historyGuardScript}`;
  if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<head([^>]*)>/i, `<head$1>${injectedHead}`);
  } else if (/<html[^>]*>/i.test(html)) {
    html = html.replace(/<html([^>]*)>/i, `<html$1><head>${injectedHead}</head>`);
  } else {
    html = `<!doctype html><html><head><meta charset="utf-8">${injectedHead}</head><body>${html}</body></html>`;
  }

  // Rewrite relative local assets (./style.css, ./app.js, images) ONLY via read-only mediaTicket (never HUB_TOKEN!)
  if (opts.hostId && opts.mediaTicket) {
    const originPrefix = String(opts.origin || '').replace(/\/+$/, '');
    html = html.replace(
      /\b(src|href)\s*=\s*(["'])([^"']+)\2/gi,
      (fullMatch, attrName, quote, rawVal) => {
        const trimmed = String(rawVal || '').trim();
        if (
          !trimmed ||
          /^(?:https?:|\/\/|data:|blob:|mailto:|tel:|javascript:|#|\/)/i.test(trimmed)
        ) {
          return fullMatch;
        }
        const resolvedPath = resolveRelativeAssetPath(opts.relPath || '', trimmed);
        if (!resolvedPath) return fullMatch;
        const qp = new URLSearchParams({ path: resolvedPath });
        if (opts.cwd) qp.set('cwd', opts.cwd);
        if (opts.agentId) qp.set('agentId', opts.agentId);
        qp.set('mt', opts.mediaTicket);
        const streamHref = `${originPrefix}/api/hosts/${encodeURIComponent(opts.hostId)}/fs/stream?${qp.toString()}`;
        return `${attrName}=${quote}${streamHref}${quote}`;
      }
    );
  }

  // Inject zero-dependency mobile auto-fit scaling + touch slide navigation adapter
  // (runs after asset rewriting so adapter code is untouched and keeps full sandbox/CSP isolation).
  if (opts.disableMobileAdapter !== true) {
    const adapterScript = buildMobileFitAndSlideAdapterScript(opts.fitMode || 'fit', opts.lang || 'zh');
    if (/<\/body>/i.test(html)) {
      html = html.replace(/<\/body>/i, `${adapterScript}</body>`);
    } else if (/<\/html>/i.test(html)) {
      html = html.replace(/<\/html>/i, `${adapterScript}</html>`);
    } else {
      html = `${html}${adapterScript}`;
    }
  }

  return html;
}
