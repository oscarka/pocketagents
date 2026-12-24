import { detectNewTaskIntent, parsePlaybackControlFastPath } from '../voice-harness.js'
import {
  extractSpokenPin,
  formatPinForSpeech,
  resolveVoiceLang,
  splitIntoProgressiveTtsChunks,
} from './audio-and-pin.js'
import {
  formatApprovalBriefingSpeech,
  validateHumanApprovalExplanation,
} from './approval-briefing.js'
import {
  buildDynamicVoiceContext,
  buildVoiceSystemPrompt,
  extractJsonObject,
  guardVoiceActionPrompt,
  runNativeRuleRouter,
  tryDeterministicByokFastPath,
} from './context-and-router.js'
import { executeSecretaryDecision } from '../relay/relay-secretary.js'

export const brainTurnMethods = {
  async runBrainTurn({
    text = '',
    voiceSessionId = 'default',
    activeHostId = '',
    activeSessionId = '',
    focusedApproval = null,
    profileId = '',
    stageOverride = null,
    dryRun = false,
    skipTaskConfirm = false,
    lang = '',
    speechRate = 0,
    member = null,
  } = {}) {
    const t0 = this.now()
    const scopedSid = this._scopeVoiceSessionId(voiceSessionId, member)
    const userText = String(text || '').trim()
    const effectiveLang = resolveVoiceLang(lang, userText)
    const isEn = effectiveLang === 'en'
    const ctx = buildDynamicVoiceContext(this.hub, { activeHostId, activeSessionId, member, lang: effectiveLang })
    const activeFocus = this.getFreshFocusedApproval(scopedSid, focusedApproval)
    const prefs = this.vault.state.prefs
    const profile = this._resolveEffectiveProfile(profileId, stageOverride ? { brain: stageOverride } : null)

    // 0. 0ms Deterministic Playback & Queue Control Fast-Path (speed up/down, next/prev/repeat/pause)
    const currentSpeechRate = Number(speechRate) > 0 ? Number(speechRate) : (prefs.speechRate || 1.0)
    const playbackCtrl = parsePlaybackControlFastPath(userText, currentSpeechRate, effectiveLang)
    if (playbackCtrl) {
      if (playbackCtrl.kind === 'set_speed' && !dryRun && !member) {
        await this.vault.updatePrefs({ speechRate: playbackCtrl.speechRate }).catch(() => { })
      }
      return {
        ok: true,
        fastPath: 'playback_control',
        provider: 'voice_harness',
        model: 'deterministic-0ms',
        latencyMs: this.now() - t0,
        userText,
        spokenReply: playbackCtrl.spokenReply,
        spokenChunks: splitIntoProgressiveTtsChunks(playbackCtrl.spokenReply),
        action: { type: 'playback_control', ...playbackCtrl },
        playbackControl: playbackCtrl,
        execution: { executed: !dryRun, dryRun, type: 'playback_control', playbackControl: playbackCtrl },
        expectReply: false,
        draftCard: this.getActiveDraft(scopedSid),
        pinChallenge: this.pinStore.getActive(scopedSid),
      }
    }

    // 1. 1ms Deterministic Hub-Side L2 PIN Fast-Path (Zero LLM hallucination, zero latency!)
    const pinVerdict = this.pinStore.verify(scopedSid, userText)
    if (pinVerdict.status === 'matched') {
      const ch = pinVerdict.challenge
      if (prefs.l2Policy === 'screen_only') {
        const spokenReply = isEn
          ? 'Your safety policy is set to screen confirmation only. Please tap on your phone screen.'
          : '当前安全策略已切换为仅限手机屏幕确认，请在屏幕手动点按。'
        return {
          ok: true,
          fastPath: 'l2_pin_policy_blocked',
          provider: 'hub_pin_guard',
          model: 'deterministic-1ms',
          latencyMs: this.now() - t0,
          userText,
          spokenReply,
          spokenChunks: splitIntoProgressiveTtsChunks(spokenReply),
          action: { type: 'none' },
          execution: { executed: false, dryRun, blockedByPolicy: 'screen_only', riskLevel: 'L2' },
          pinChallenge: null,
        }
      }
      const isRelayMergePin = String(ch.code || '').startsWith('RELAY_MERGE:')
      if (isRelayMergePin) {
        if (member) {
          const denyMsg = isEn ? 'Blackboard merge is admin-only.' : '合并黑板分支仅限管理员执行。'
          return {
            ok: true,
            fastPath: 'l2_pin_policy_blocked',
            provider: 'hub_pin_guard',
            model: 'deterministic-1ms',
            latencyMs: this.now() - t0,
            userText,
            spokenReply: denyMsg,
            spokenChunks: splitIntoProgressiveTtsChunks(denyMsg),
            action: { type: 'none' },
            execution: { executed: false, dryRun, blockedByPolicy: 'member_forbidden', riskLevel: 'L2' },
            pinChallenge: null,
          }
        }
        const mergeRelayId = String(ch.agentId || String(ch.code).slice('RELAY_MERGE:'.length)).trim()
        const outcome = dryRun
          ? null
          : await executeSecretaryDecision({
              relayEngine: this.hub?.nativeRelay,
              hub: this.hub,
              relayId: mergeRelayId,
              action: 'merge',
              confirmMerge: true,
              source: 'voice_pin',
            })
        const spokenReply = dryRun
          ? (isEn
              ? `PIN ${formatPinForSpeech(ch.pin, 'en')} verified (dry run — not merged).`
              : `确认码 ${formatPinForSpeech(ch.pin, 'zh')} 验证通过（试跑模式，未真实合并）。`)
          : outcome?.ok
            ? (isEn
                ? `PIN verified. Started merging ${ch.summary || mergeRelayId}.`
                : `确认码核验通过，已开始${ch.summary || '合并到主干'}。`)
            : (isEn
                ? `PIN verified, but merge failed: ${outcome?.error || 'unknown error'}.`
                : `确认码通过，但发起合并失败：${outcome?.error || '请检查黑板状态'}。`)
        return {
          ok: true,
          fastPath: 'l2_pin_matched',
          provider: 'hub_pin_guard',
          model: 'deterministic-1ms',
          latencyMs: this.now() - t0,
          userText,
          spokenReply,
          spokenChunks: splitIntoProgressiveTtsChunks(spokenReply),
          action: { type: 'relay_settle', relayId: mergeRelayId, settleAction: 'merge', pinVerified: true },
          execution: { executed: !dryRun && Boolean(outcome?.ok), dryRun, type: 'relay_settle', relayId: mergeRelayId, outcome },
          pinChallenge: null,
        }
      }
      const isDeletePin = String(ch.code || '').startsWith('DEL:')
      if (isDeletePin) {
        const cmdPayload = { type: 'delete_session', agentId: ch.agentId }
        const outcome = dryRun ? null : this._queueScopedCommand(ch.hostId, cmdPayload, { member })
        const spokenReply = dryRun
          ? (isEn
              ? `PIN ${formatPinForSpeech(ch.pin, 'en')} verified (dry run — not deleted).`
              : `确认码 ${formatPinForSpeech(ch.pin, 'zh')} 验证通过（试跑模式，未真实删除）。`)
          : (isEn
              ? `PIN verified. Completed: ${ch.summary || 'deleted session'}.`
              : `确认码核验通过，已${ch.summary || '删除会话'}。`)
        return {
          ok: true,
          fastPath: 'l2_pin_matched',
          provider: 'hub_pin_guard',
          model: 'deterministic-1ms',
          latencyMs: this.now() - t0,
          userText,
          spokenReply,
          spokenChunks: splitIntoProgressiveTtsChunks(spokenReply),
          action: { type: 'delete_session', hostId: ch.hostId, agentId: ch.agentId, pinVerified: true },
          execution: { executed: !dryRun && Boolean(outcome?.ok), dryRun, type: 'delete_session', hostId: ch.hostId, commandPayload: cmdPayload, outcome },
          pinChallenge: null,
        }
      }
      const stillPending = ctx.pendingApprovals.some(a => a.hostId === ch.hostId && a.code === ch.code)
      if (!stillPending && !dryRun) {
        const spokenReply = isEn
          ? 'That approval was already handled or expired, so no action was taken.'
          : '该审批已处理或已过期，无需重复放行。'
        return {
          ok: true,
          fastPath: 'l2_pin_stale',
          provider: 'hub_pin_guard',
          model: 'deterministic-1ms',
          latencyMs: this.now() - t0,
          userText,
          spokenReply,
          spokenChunks: splitIntoProgressiveTtsChunks(spokenReply),
          action: { type: 'none' },
          execution: { executed: false, dryRun, type: 'none' },
          pinChallenge: null,
        }
      }
      const cmdPayload = { type: 'approve', code: ch.code, agentId: ch.agentId, optionIndex: 1 }
      const outcome = dryRun ? null : this._queueScopedCommand(ch.hostId, cmdPayload, { member })
      const spokenReply = dryRun
        ? (isEn
            ? `PIN ${formatPinForSpeech(ch.pin, 'en')} verified (dry run — approval not sent).`
            : `确认码 ${formatPinForSpeech(ch.pin, 'zh')} 验证通过（试跑模式，未真实下发放行指令）。`)
        : (isEn
            ? `PIN verified. Approved ${ch.summary || ch.code}.`
            : `确认码核验通过，已放行 ${ch.summary || ch.code}。`)
      return {
        ok: true,
        fastPath: 'l2_pin_matched',
        provider: 'hub_pin_guard',
        model: 'deterministic-1ms',
        latencyMs: this.now() - t0,
        userText,
        spokenReply,
        spokenChunks: splitIntoProgressiveTtsChunks(spokenReply),
        action: { type: 'approve', hostId: ch.hostId, agentId: ch.agentId, code: ch.code, pinVerified: true },
        execution: {
          executed: !dryRun && Boolean(outcome?.ok),
          dryRun,
          type: 'approve',
          hostId: ch.hostId,
          commandPayload: cmdPayload,
          outcome,
        },
        pinChallenge: null,
      }
    }
    if (pinVerdict.status === 'rejected') {
      const ch = pinVerdict.challenge
      if (String(ch.code || '').startsWith('RELAY_MERGE:')) {
        const spokenReply = isEn
          ? `Cancelled merging ${ch.summary || 'the Blackboard branch'}. The isolated branch was left untouched.`
          : `已取消${ch.summary || '合并到主干'}，独立分支保持原样不动。`
        return {
          ok: true,
          fastPath: 'l2_pin_rejected',
          provider: 'hub_pin_guard',
          model: 'deterministic-1ms',
          latencyMs: this.now() - t0,
          userText,
          spokenReply,
          spokenChunks: splitIntoProgressiveTtsChunks(spokenReply),
          action: { type: 'none', cancelledRelayMerge: true },
          execution: { executed: false, cancelled: true, dryRun, type: 'relay_settle_cancel' },
          pinChallenge: null,
        }
      }
      const cmdPayload = { type: 'deny', code: ch.code, agentId: ch.agentId, optionIndex: 4 }
      const outcome = dryRun ? null : this._queueScopedCommand(ch.hostId, cmdPayload, { member })
      const spokenReply = dryRun
        ? (isEn ? 'Cancelled high-risk approval (dry run).' : `已取消高危放行（试跑模式，未真实拒绝）。`)
        : (isEn ? `Rejected high-risk action ${ch.summary || ch.code}.` : `已拒绝高危操作 ${ch.summary || ch.code}。`)
      return {
        ok: true,
        fastPath: 'l2_pin_rejected',
        provider: 'hub_pin_guard',
        model: 'deterministic-1ms',
        latencyMs: this.now() - t0,
        userText,
        spokenReply,
        spokenChunks: splitIntoProgressiveTtsChunks(spokenReply),
        action: { type: 'reject', hostId: ch.hostId, agentId: ch.agentId, code: ch.code },
        execution: {
          executed: !dryRun && Boolean(outcome?.ok),
          dryRun,
          type: 'reject',
          hostId: ch.hostId,
          commandPayload: cmdPayload,
          outcome,
        },
        pinChallenge: null,
      }
    }
    if (pinVerdict.status === 'mismatch') {
      const ch = pinVerdict.challenge
      const spokenReply = isEn
        ? `Wrong PIN — I heard ${pinVerdict.extractedPin}. Please say ${formatPinForSpeech(ch.pin, 'en')}; ${pinVerdict.remainingAttempts} attempt${pinVerdict.remainingAttempts > 1 ? 's' : ''} left.`
        : `确认码不对，我听到的是 ${pinVerdict.extractedPin}。请念出 ${formatPinForSpeech(ch.pin, 'zh')}，还有 ${pinVerdict.remainingAttempts} 次机会。`
      return {
        ok: true,
        fastPath: 'l2_pin_mismatch',
        provider: 'hub_pin_guard',
        model: 'deterministic-1ms',
        latencyMs: this.now() - t0,
        userText,
        spokenReply,
        spokenChunks: splitIntoProgressiveTtsChunks(spokenReply),
        action: { type: 'none' },
        execution: { executed: false, dryRun, requiresPin: true, riskLevel: 'L2' },
        pinChallenge: ch,
      }
    }
    if (pinVerdict.status === 'missing_pin') {
      const ch = pinVerdict.challenge
      const spokenReply = isEn
        ? `This is a high-risk action and cannot be approved directly. Please say PIN ${formatPinForSpeech(ch.pin, 'en')}, or say reject.`
        : `这是高危操作，不能直接说放行，请念出确认码 ${formatPinForSpeech(ch.pin, 'zh')}，或说拒绝。`
      return {
        ok: true,
        fastPath: 'l2_pin_missing',
        provider: 'hub_pin_guard',
        model: 'deterministic-1ms',
        latencyMs: this.now() - t0,
        userText,
        spokenReply,
        spokenChunks: splitIntoProgressiveTtsChunks(spokenReply),
        action: { type: 'none' },
        execution: { executed: false, dryRun, requiresPin: true, riskLevel: 'L2' },
        pinChallenge: ch,
      }
    }
    if (pinVerdict.status === 'locked') {
      const spokenReply = isEn
        ? 'PIN failed 3 times in a row. Voice approval is locked for this item — please confirm on your phone screen.'
        : '确认码连续 3 次错误，本次高危语音放行已锁定取消，请改为在手机屏幕确认。'
      return {
        ok: true,
        fastPath: 'l2_pin_locked',
        provider: 'hub_pin_guard',
        model: 'deterministic-1ms',
        latencyMs: this.now() - t0,
        userText,
        spokenReply,
        spokenChunks: splitIntoProgressiveTtsChunks(spokenReply),
        action: { type: 'none' },
        execution: { executed: false, dryRun, blockedByPolicy: 'pin_locked', riskLevel: 'L2' },
        pinChallenge: null,
      }
    }
    if (pinVerdict.status === 'expired' && extractSpokenPin(userText)) {
      const spokenReply = isEn
        ? 'That 3-digit PIN expired. Say approve again if you still want to proceed.'
        : '刚才的 3 位确认码已超时失效，如需继续放行请再说一次批准该操作。'
      return {
        ok: true,
        fastPath: 'l2_pin_expired',
        provider: 'hub_pin_guard',
        model: 'deterministic-1ms',
        latencyMs: this.now() - t0,
        userText,
        spokenReply,
        spokenChunks: splitIntoProgressiveTtsChunks(spokenReply),
        action: { type: 'none' },
        execution: { executed: false, dryRun, blockedByPolicy: 'pin_expired', riskLevel: 'L2' },
        pinChallenge: null,
      }
    }

    // 1.5. Voice Harness Multi-Turn New-Task Draft Machine (validates host + existing/new workspace + prompt before creating!)
    let draftPreface = ''
    if (!skipTaskConfirm && !dryRun) {
      const activeDraft = this.draftManager.getActive(scopedSid)
      if (activeDraft) {
        const dRes = this.draftManager.handleTurn(scopedSid, userText, ctx, { lang: effectiveLang })
        if (dRes.handled) {
          if (dRes.commit) {
            const outcome = this._queueScopedCommand(dRes.hostId, dRes.payload, { member })
            const okQueued = Boolean(outcome?.ok)
            const finalReply = okQueued
              ? dRes.spokenReply
              : (isEn
                  ? `Failed to dispatch the new task (${outcome?.error || 'computer offline'}). Nothing was created — please check that your computer is online.`
                  : `新建任务下发失败（${outcome?.error || '目标电脑暂未连接'}），实际并没有创建，请检查电脑是否在线后重试。`)
            return {
              ok: true,
              fastPath: okQueued ? 'draft_commit' : 'draft_commit_failed',
              provider: 'voice_harness',
              model: 'deterministic-0ms',
              latencyMs: this.now() - t0,
              userText,
              spokenReply: finalReply,
              spokenChunks: splitIntoProgressiveTtsChunks(finalReply),
              action: { type: 'create_task', hostId: dRes.hostId, ...dRes.payload },
              execution: {
                executed: okQueued,
                ...(okQueued ? {} : { failed: true, error: outcome?.error || 'queue_failed' }),
                dryRun: false,
                type: 'create_task',
                hostId: dRes.hostId,
                commandPayload: dRes.payload,
                outcome,
              },
              expectReply: false,
              draftCard: null,
              pinChallenge: null,
            }
          }
          return {
            ok: true,
            fastPath: dRes.tag || 'draft_turn',
            provider: 'voice_harness',
            model: 'deterministic-0ms',
            latencyMs: this.now() - t0,
            userText,
            spokenReply: dRes.spokenReply,
            spokenChunks: splitIntoProgressiveTtsChunks(dRes.spokenReply),
            action: { type: 'stage_new_task' },
            execution: { executed: false, dryRun: false, type: 'stage_new_task' },
            expectReply: Boolean(dRes.expectReply),
            draftCard: dRes.draftCard || null,
            pinChallenge: null,
          }
        }
        if (dRes.preface) {
          draftPreface = dRes.preface
        }
      } else if (detectNewTaskIntent(userText)) {
        const started = this.draftManager.startDraft(scopedSid, { userText, ctx, lang: effectiveLang })
        return {
          ok: true,
          fastPath: 'draft_start',
          provider: 'voice_harness',
          model: 'deterministic-0ms',
          latencyMs: this.now() - t0,
          userText,
          spokenReply: started.spokenReply,
          spokenChunks: splitIntoProgressiveTtsChunks(started.spokenReply),
          action: { type: 'stage_new_task' },
          execution: { executed: false, dryRun: false, type: 'stage_new_task' },
          expectReply: true,
          draftCard: started.draftCard,
          pinChallenge: null,
        }
      }
    }

    // 2. Native rule-router or BYOK LLM Brain (with 0ms deterministic fast-paths for unambiguous turns)
    let parsed = null
    let provider = profile.brain?.provider || 'native'
    let model = profile.brain?.model || 'rule-router'
    let brainLatencyMs = 0
    let matchedFastPath = ''
    let fastPathExpectReply = false

    const fastHit = tryDeterministicByokFastPath(userText, {
      ...ctx,
      focusedApproval: activeFocus,
      now: this.now(),
      lang: effectiveLang,
    })

    let degradedFromCloudBrain = false
    let degradedBrainError = ''
    if (fastHit) {
      parsed = fastHit.parsed
      matchedFastPath = fastHit.fastPath
      fastPathExpectReply = Boolean(fastHit.expectReply)
      provider = 'voice_harness'
      model = 'deterministic-0ms'
      brainLatencyMs = this.now() - t0
    } else if (provider === 'native') {
      parsed = runNativeRuleRouter(userText, {
        ...ctx,
        focusedApproval: activeFocus,
        now: this.now(),
        lang: effectiveLang,
      })
      brainLatencyMs = this.now() - t0
    } else {
      const history = this.turnHistory.get(scopedSid) || []
      const systemPrompt = buildVoiceSystemPrompt(ctx, prefs.l2Policy, activeFocus, effectiveLang, { userText })
      const llmRes = await this._callBrainModel(profile.brain, { systemPrompt, history, userText, jsonMode: true })
      brainLatencyMs = llmRes.latencyMs
      if (!llmRes.ok) {
        const ruleFallback = runNativeRuleRouter(userText, {
          ...ctx,
          focusedApproval: activeFocus,
          now: this.now(),
          lang: effectiveLang,
        })
        if (ruleFallback?.action?.type && ruleFallback.action.type !== 'none') {
          degradedFromCloudBrain = true
          degradedBrainError = llmRes.error || ''
          provider = 'native_fallback'
          model = 'rule-router'
          parsed = ruleFallback
        } else {
          return {
            ok: false,
            degraded: true,
            provider: llmRes.provider,
            model: llmRes.model || model,
            latencyMs: brainLatencyMs,
            error: llmRes.error,
            spokenReply: isEn
              ? 'Cloud voice brain is temporarily unavailable. Please check your API key or try a basic command like approve or check status.'
              : '云端语音大脑暂不可用，请检查 API 密钥或余额；基础口令（如同意、查进度）仍可直接使用。',
          }
        }
      } else {
        provider = llmRes.provider
        model = llmRes.model
        parsed = extractJsonObject(llmRes.rawText) || {
          spokenReply: llmRes.rawText.slice(0, 220) || (isEn ? 'Got it.' : '收到。'),
          action: { type: 'none' },
        }
      }
    }

    const ACTION_TYPE_ALIASES = {
      new_session: 'create_task',
      new_task: 'create_task',
      create_session: 'create_task',
      start_task: 'create_task',
      start_session: 'create_task',
      open_task: 'create_task',
      prompt: 'send_prompt',
      reply: 'send_prompt',
      follow_up: 'send_prompt',
      followup: 'send_prompt',
      deny: 'reject',
      stop: 'stop_session',
      cancel_session: 'stop_session',
    }
    const rawAction = parsed?.action && typeof parsed.action === 'object' ? parsed.action : { type: 'none' }
    const rawActionType = String(rawAction.type || 'none').trim().toLowerCase()
    const action = {
      ...rawAction,
      type: ACTION_TYPE_ALIASES[rawActionType] || rawActionType || 'none',
    }

    // Anti-expansion guard: NEVER let the Voice Brain LLM silently inflate a user's short spoken instruction
    // into a long invented technical checklist when forwarding `send_prompt`, `create_task`, or `relay_intervene`!
    let promptGuardMeta = null
    if (action.type === 'send_prompt' || action.type === 'create_task' || action.type === 'relay_intervene') {
      const candidatePrompt = String(action.prompt || action.text || '').trim()
      if (candidatePrompt) {
        const guarded = guardVoiceActionPrompt(candidatePrompt, userText, {
          recentUserHistory: this.turnHistory.get(scopedSid) || [],
        })
        if (guarded.guarded) {
          action.prompt = guarded.prompt
          if (action.text !== undefined) action.text = guarded.prompt
          action._promptGuarded = true
          promptGuardMeta = guarded
        }
      }
    }

    // Harness Guardrail: NEVER let the LLM blind-create a task without host + workspace (existing or new) confirmation!
    if (!skipTaskConfirm && !dryRun && action.type === 'create_task') {
      const staged = this.draftManager.startDraft(scopedSid, { userText, seedAction: action, ctx, lang: effectiveLang })
      const replyWithPreface = draftPreface ? `${draftPreface} ${staged.spokenReply}` : staged.spokenReply
      return {
        ok: true,
        fastPath: 'draft_staged_from_brain',
        provider,
        model,
        latencyMs: brainLatencyMs,
        userText,
        spokenReply: replyWithPreface,
        spokenChunks: splitIntoProgressiveTtsChunks(replyWithPreface),
        action: { type: 'stage_new_task', ...(promptGuardMeta ? { _promptGuarded: true } : {}) },
        execution: {
          executed: false,
          dryRun: false,
          type: 'stage_new_task',
          ...(promptGuardMeta ? { promptGuarded: true, promptGuardReason: promptGuardMeta.reason } : {}),
        },
        expectReply: true,
        draftCard: staged.draftCard,
        pinChallenge: this.pinStore.getActive(scopedSid),
      }
    }

    const execution = String(action?.type || '').startsWith('relay_')
      ? await this._executeRelaySecretaryAction(action, ctx, {
          voiceSessionId: scopedSid,
          dryRun,
          l2Policy: prefs.l2Policy,
          lang: effectiveLang,
          member,
          userText,
        })
      : this._executeValidatedAction(action, ctx, {
          voiceSessionId: scopedSid,
          dryRun,
          l2Policy: prefs.l2Policy,
          focusedApproval: activeFocus,
          lang: effectiveLang,
          member,
        })
    if (promptGuardMeta) {
      execution.promptGuarded = true
      execution.promptGuardReason = promptGuardMeta.reason
    }

    let spokenReply = String(execution.overrideReply || parsed?.spokenReply || (isEn ? 'Done.' : '已处理。')).trim()
    if (draftPreface) {
      spokenReply = `${draftPreface} ${spokenReply}`
    }
    let nextFocusedApproval = null
    let shouldReopenFocusMic = false

    // Guarantee unmistakable spoken confirmation whenever an approval action genuinely executed
    if (execution.executed && execution.approval && !execution.overrideReply) {
      const slotTag = isEn ? `#${execution.approval.slot || 1}` : `${execution.approval.slot || 1}号`
      if (execution.type === 'approve' && !/(?:已|已经)(?:为你|帮你)?(?:放行|批准|同意|允许)|\b(?:approved|allowed)\b/i.test(spokenReply)) {
        spokenReply = isEn ? `Approved ${slotTag}. ${spokenReply}` : `已放行 ${slotTag}，${spokenReply}`
      } else if (execution.type === 'reject' && !/(?:已|已经)(?:为你|帮你)?(?:拒绝|驳回|取消)|\b(?:rejected|denied)\b/i.test(spokenReply)) {
        spokenReply = isEn ? `Rejected ${slotTag}. ${spokenReply}` : `已拒绝 ${slotTag}，${spokenReply}`
      } else if (execution.type === 'answer_question' && !/(?:已|已经)(?:为你|帮你)?(?:选择|提交|选好)|\b(?:selected|submitted|picked)\b/i.test(spokenReply)) {
        spokenReply = isEn ? `Submitted choice for ${slotTag}. ${spokenReply}` : `已提交 ${slotTag}选择，${spokenReply}`
      }
    }

    // Hard universal anti-false-claim guard: NEVER let the LLM claim a task was created / sent / stopped / approved
    // when execution.executed is false (whether due to hallucinated `action.type='none'` or failed `queueCommand`)!
    if (
      !execution.executed
      && !execution.dryRun
      && !execution.requiresPin
      && !execution.blockedByPolicy
      && !execution.overrideReply
    ) {
      if (execution.outcome && execution.outcome.ok === false) {
        spokenReply = isEn
          ? `Failed to dispatch command (${execution.outcome.error || 'computer offline'}). The action was NOT executed.`
          : `指令下发失败（${execution.outcome.error || '目标电脑暂未连接'}），刚才的操作实际没有执行。`
        execution.failed = true
      } else if (
        (!action?.type || action.type === 'none')
        && ctx.pendingApprovals.length > 0
        && (
          /(?:已|已经)(?:为你|帮你|给你|为您)?(?:放行|批准|同意|允许|执行|拒绝|驳回|提交)/.test(spokenReply)
          || /\b(?:i(?:'ve| have)\s+)?(?:approved|allowed|rejected|denied|submitted)\b/i.test(spokenReply)
        )
      ) {
        spokenReply = isEn
          ? 'I was not fully sure of your decision, so that pending approval has NOT been executed yet. Say approve to proceed, or reject to deny.'
          : '我刚才没完全确认你的意思，这条待审批目前还没执行。确认放行请说可以，不需要请说拒绝。'
        shouldReopenFocusMic = true
        execution.falseClaimBlocked = true
      } else {
        const FALSE_MUTATION_CLAIM_RE = /(?<![没未不])(?:已|已经|这就)(?:为你|帮你|给你|为您)?(?:在[^，。！？!?]{0,24})?(?:新建|创建|建立|建好|开好|启动|发起|下发|发送|发给|停止|中断|重命名|改名|置顶|取消置顶|切换模型|删除)|(?<![没未不])(?:为你|帮你|给你|为您)(?:在[^，。！？!?]{0,24})?(?:新建了|创建了|建立了|建好了|开好了|启动了|发起了|发送了|发给了|停止了|重命名了|置顶了|删除了)/
        const FALSE_MUTATION_CLAIM_EN_RE = /(?<!not\s)(?<!never\s)\b(?:i(?:'ve| have)\s+|just\s+|successfully\s+)(?:created|started|launched|sent|dispatched|stopped|renamed|pinned|switched|deleted)\b/i
        if (FALSE_MUTATION_CLAIM_RE.test(spokenReply) || FALSE_MUTATION_CLAIM_EN_RE.test(spokenReply)) {
          const isCreateClaim = /(?:新建|创建|建立|建好|开好|\b(?:created|launched)\b)/i.test(spokenReply)
          spokenReply = isEn
            ? (isCreateClaim
                ? 'Sorry, that was only a verbal reply — no new task was actually sent to your computer. Please say "create a new task on [computer] in [workspace] to ..." and I will confirm and dispatch it.'
                : 'Sorry, that was only a verbal reply — no command was actually sent to your computer. Please restate the computer and action clearly.')
            : (isCreateClaim
                ? '抱歉，刚才只是口头回复，系统实际还没有向电脑下发新建任务。请直接说「在某某电脑的某某项目新建任务，内容是……」，我核对完就会真正发给电脑创建。'
                : '抱歉，刚才只是口头回复，系统实际还没有向电脑下发执行指令。你可以再明确说一遍要操作哪台电脑和具体指令。')
          shouldReopenFocusMic = true
          execution.falseClaimBlocked = true
        }
      }
    }

    if (execution.executed && execution.approval && ['approve', 'reject', 'answer_question'].includes(execution.type)) {
      const handledCode = execution.approval.code
      const handledHost = execution.approval.hostId
      const remaining = ctx.pendingApprovals.filter(a => !(a.code === handledCode && a.hostId === handledHost))
      if (remaining.length > 0) {
        const nextApp = remaining[0]
        nextFocusedApproval = this.setFocusedApproval(scopedSid, nextApp)
        const nextExplained = await this.explainApprovalForVoice(nextApp, { profileId, lang: effectiveLang })
        const nextBrief = formatApprovalBriefingSpeech(nextApp, {
          totalCount: remaining.length,
          humanSummary: nextExplained.summary,
          lang: effectiveLang,
        })
        spokenReply = isEn ? `${spokenReply} Next up: ${nextBrief}` : `${spokenReply} 还有下一条：${nextBrief}`
      } else {
        this.setFocusedApproval(scopedSid, null)
      }
    } else if (execution.requiresPin && execution.approval) {
      nextFocusedApproval = this.setFocusedApproval(scopedSid, execution.approval)
    } else if (activeFocus && (!action?.type || action.type === 'none' || action.type === 'inspect_session')) {
      const stillPending = ctx.pendingApprovals.find(
        a => a.code === activeFocus.code && (!activeFocus.hostId || a.hostId === activeFocus.hostId),
      )
      if (stillPending) {
        // Keep focus fresh and reopen mic when user asked about or hesitated on the focused approval
        nextFocusedApproval = this.setFocusedApproval(scopedSid, stillPending)
        shouldReopenFocusMic = true
      }
    }

    const expectReply = Boolean(
      fastPathExpectReply
      || execution.requiresPin
      || execution.ambiguousApprovals
      || action?.ambiguousApprovals
      || nextFocusedApproval
      || shouldReopenFocusMic,
    )

    const historyList = this.turnHistory.get(scopedSid) || []
    historyList.push({ role: 'user', text: userText }, { role: 'assistant', text: spokenReply })
    if (historyList.length > 12) historyList.splice(0, historyList.length - 12)
    this.turnHistory.set(scopedSid, historyList)
    while (this.turnHistory.size > 30) {
      const oldest = this.turnHistory.keys().next().value
      this.turnHistory.delete(oldest)
    }

    return {
      ok: true,
      ...(matchedFastPath ? { fastPath: matchedFastPath } : {}),
      ...(degradedFromCloudBrain ? { degraded: true, brainError: degradedBrainError } : {}),
      provider,
      model,
      latencyMs: brainLatencyMs,
      userText,
      spokenReply,
      spokenChunks: splitIntoProgressiveTtsChunks(spokenReply),
      action,
      execution,
      expectReply,
      nextFocusedApproval,
      focusedSession: execution.focusedSession || null,
      draftCard: this.getActiveDraft(scopedSid),
      pinChallenge: execution.pinChallenge || this.pinStore.getActive(scopedSid),
      contextSummary: {
        pendingApprovals: ctx.pendingApprovals.length,
        runningTasks: ctx.tasks.filter(t => t.status === 'running').length,
      },
    }
  }

  /**
   * Explain an approval command in plain, trustworthy Chinese for voice briefing:
   * - Layer 1: 0ms deterministic translation for unambiguous simple operations (confident: true).
   * - Layer 2: Fast BYOK brain (e.g. DeepSeek Flash, thinking=off, 2.8s timeout) for complex / inline /
   *   chained commands, strictly bounded by `validateHumanApprovalExplanation` so the LLM can NEVER
   *   downplay risk or omit deletion / force / sudo / remote-deploy side effects!
   */,
}
