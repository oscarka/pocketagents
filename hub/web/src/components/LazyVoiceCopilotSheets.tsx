import { h } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

type LoadedComponent = (props: any) => any;
let cachedVoiceComp: LoadedComponent | null = null;
let loadingVoicePromise: Promise<LoadedComponent> | null = null;

function loadVoiceCopilotSheetsModule(): Promise<LoadedComponent> {
  if (cachedVoiceComp) return Promise.resolve(cachedVoiceComp);
  if (!loadingVoicePromise) {
    loadingVoicePromise = import('./VoiceCopilotSheets')
      .then(mod => {
        cachedVoiceComp = mod.VoiceCopilotSheets;
        return cachedVoiceComp;
      })
      .catch(err => {
        loadingVoicePromise = null;
        throw err;
      });
  }
  return loadingVoicePromise;
}

/**
 * Splits the ~607 KB Voice/Walk/ProviderSheet subsystem out of the initial entry chunk so mobile
 * cold boot parses & paints fast. Installs lightweight window stubs immediately and silently
 * hydrates right after first paint (or instantaneously on first user tap).
 */
export function LazyVoiceCopilotSheets() {
  const [Comp, setComp] = useState<LoadedComponent | null>(() => cachedVoiceComp);
  const pendingCallsRef = useRef<Array<{ fnName: string; args: any[] }>>([]);
  const mountedRealRef = useRef(false);

  const ensureLoaded = (replayFnName?: string, replayArgs?: any[]) => {
    if (replayFnName) {
      pendingCallsRef.current.push({ fnName: replayFnName, args: replayArgs || [] });
    }
    void loadVoiceCopilotSheetsModule().then(loaded => {
      setComp(() => loaded);
    }).catch(() => {});
  };

  useEffect(() => {
    if (Comp) {
      if (!mountedRealRef.current) {
        mountedRealRef.current = true;
        // Replay any calls captured before the lazy chunk mounted (after VoiceCopilotSheets registers window fns)
        const queued = pendingCallsRef.current.splice(0);
        if (queued.length > 0) {
          setTimeout(() => {
            for (const item of queued) {
              const fn = (window as any)[item.fnName];
              if (typeof fn === 'function' && !fn.__isLazyStub) {
                try { fn(...item.args); } catch {}
              }
            }
          }, 0);
        }
      }
      return;
    }

    const makeStub = (fnName: string) => {
      const stub: any = (...args: any[]) => ensureLoaded(fnName, args);
      stub.__isLazyStub = true;
      return stub;
    };

    const stubNames = [
      'openWalkMode',
      'openVoiceLab',
      '__dshOnBackgroundPushWake',
      '__dshWalkStartReplyForPush',
      '__dshRefreshVoiceConfig',
    ];
    for (const name of stubNames) {
      if (typeof (window as any)[name] !== 'function') {
        (window as any)[name] = makeStub(name);
      }
    }

    const onTabChange = (ev: any) => {
      if (ev?.detail?.tab === 'ai') ensureLoaded();
    };
    window.addEventListener('dsh:tab-change', onTabChange);

    // Gently warm in background after first paint so Voice / Chat TTS / Adaptive Center Tab stay ready
    let idleId: any = null;
    let timerId: any = null;
    const triggerWarm = () => ensureLoaded();
    if (typeof (window as any).requestIdleCallback === 'function') {
      idleId = (window as any).requestIdleCallback(triggerWarm, { timeout: 1200 });
    } else {
      timerId = setTimeout(triggerWarm, 550);
    }

    return () => {
      window.removeEventListener('dsh:tab-change', onTabChange);
      if (idleId !== null && typeof (window as any).cancelIdleCallback === 'function') {
        (window as any).cancelIdleCallback(idleId);
      }
      if (timerId !== null) clearTimeout(timerId);
    };
  }, [Comp]);

  return Comp ? h(Comp, null) : null;
}
