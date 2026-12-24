import { normalizeVoiceLang } from '../voice-harness.js'
import { formatPinForSpeech, splitIntoProgressiveTtsChunks } from './audio-and-pin.js'
import { buildAmbiguousApprovalsReply, computeDenyOptionIndex } from './approval-briefing.js'
import { answerBlackboardQuestion, executeSecretaryDecision } from '../relay/relay-secretary.js'

export const actionExecutorMethods = {
  resolveDraftAction({ voiceSessionId = 'default', action = 'confirm', dryRun = false, lang = '', member = null } = {}) {
    const isEn = normalizeVoiceLang(lang) === 'en'
    const scopedSid = this._scopeVoiceSessionId(voiceSessionId, member)
    const res = this.draftManager.resolveCardAction(scopedSid, action, {
      lang,
      isMember: Boolean(member),
      allowedHarnesses: Array.isArray(member?.allowedHarnesses) ? member.allowedHarnesses : null,
    })
    if (!res.ok) return res
    if (res.cancelled) {
      return {
        ok: true,
        cancelled: true,
        spokenReply: res.spokenReply,
        spokenChunks: splitIntoProgressiveTtsChunks(res.spokenReply),
        draftCard: null,
        execution: { executed: false, dryRun, type: 'cancel_draft' },
      }
    }
    const outcome = dryRun ? null : this._queueScopedCommand(res.hostId, res.payload, { member })
    if (!dryRun && !outcome?.ok) {
      const failMsg = isEn
        ? `Failed to dispatch the new task (${outcome?.error || 'computer offline'}). Nothing was created — please check that your computer is online.`
        : `新建任务下发失败（${outcome?.error || '目标电脑暂未连接'}），实际并没有创建，请检查电脑是否在线后重试。`
      return {
        ok: false,
        error: failMsg,
        spokenReply: failMsg,
        spokenChunks: splitIntoProgressiveTtsChunks(failMsg),
        draftCard: null,
        action: { type: 'create_task', hostId: res.hostId, ...res.payload },
        execution: {
          executed: false,
          failed: true,
          error: outcome?.error || 'queue_failed',
          dryRun: false,
          type: 'create_task',
          hostId: res.hostId,
          commandPayload: res.payload,
          outcome,
        },
      }
    }
    return {
      ok: true,
      spokenReply: res.spokenReply,
      spokenChunks: splitIntoProgressiveTtsChunks(res.spokenReply),
      draftCard: null,
      action: { type: 'create_task', hostId: res.hostId, ...res.payload },
      execution: {
        executed: !dryRun && Boolean(outcome?.ok),
        dryRun,
        type: 'create_task',
        hostId: res.hostId,
        commandPayload: res.payload,
        outcome,
      },
    }
  },

  _executeValidatedAction(action, ctx, { voiceSessionId = 'default', dryRun = false, l2Policy = 'pin', focusedApproval = null, lang = 'zh', member = null } = {}) {
    const scopedSid = this._scopeVoiceSessionId(voiceSessionId, member)
    const isEn = normalizeVoiceLang(lang) === 'en'
    const type = String(action?.type || 'none').trim()
    const defaultHostId = ctx.activeHostId || ctx.hosts?.[0]?.hostId || ''
    const hostId = String(action?.hostId || defaultHostId).trim()

    if (!type || type === 'none' || type === 'query_status' || type === 'inspect_session') {
      return { executed: false, type: type || 'none', dryRun }
    }

    if (type.startsWith('relay_')) {
      if (member) {
        return {
          executed: false,
          blockedByPolicy: 'member_forbidden',
          type,
          dryRun,
          overrideReply: isEn ? 'Blackboard controls are admin-only.' : '双机黑板控制仅限管理员操作。',
        }
      }
      return { executed: false, type, dryRun }
    }

    if (type === 'approve' || type === 'reject' || type === 'answer_question') {
      const reqCode = String(action?.code || '').trim().toUpperCase()
      const reqSlot = Number(action?.slot) || 0
      const reqHostId = String(action?.hostId || '').trim()
      const scopedApprovals = reqHostId
        ? ctx.pendingApprovals.filter(a => a.hostId === reqHostId)
        : ctx.pendingApprovals
      let approval = null
      if (reqCode) {
        approval = scopedApprovals.find(a => a.code === reqCode) || null
      } else if (reqSlot > 0) {
        approval = scopedApprovals.find(a => Number(a.slot) === reqSlot) || scopedApprovals[reqSlot - 1] || null
      } else if (action?.agentId) {
        const byAgent = scopedApprovals.filter(a => a.agentId === action.agentId)
        if (byAgent.length === 1) approval = byAgent[0]
      } else if (scopedApprovals.length === 1) {
        approval = scopedApprovals[0]
      } else if (focusedApproval?.code) {
        approval = scopedApprovals.find(
          a => a.code === String(focusedApproval.code).toUpperCase()
            && (!focusedApproval.hostId || a.hostId === focusedApproval.hostId),
        ) || null
      }

      if (!approval && scopedApprovals.length > 1) {
        return {
          executed: false,
          ambiguousApprovals: true,
          type: 'none',
          dryRun,
          overrideReply: buildAmbiguousApprovalsReply(scopedApprovals, lang),
        }
      }

      if (!approval) {
        return {
          executed: false,
          type,
          dryRun,
          overrideReply: isEn
            ? 'No matching pending approval found — it may have already been handled.'
            : '当前没有匹配到待处理的审批单，可能已经处理完了。',
        }
      }

      // Prevent L2 bypass via `answer_question` on non-question command approvals
      if (type === 'answer_question' && approval.kind !== 'question') {
        return {
          executed: false,
          blockedByPolicy: 'invalid_question_target',
          riskLevel: approval.riskLevel,
          type,
          dryRun,
          approval,
          overrideReply: isEn
            ? 'This item is a command approval, not a multiple-choice question. Please say approve or reject.'
            : '该待审批项是命令执行确认而非多选题，请明确说明批准或拒绝。',
        }
      }

      if (type !== 'reject' && approval.riskLevel === 'L2') {
        if (l2Policy === 'screen_only' || this.pinStore.isApprovalLocked(approval.hostId, approval.code)) {
          const isLocked = this.pinStore.isApprovalLocked(approval.hostId, approval.code)
          return {
            executed: false,
            blockedByPolicy: isLocked ? 'pin_locked' : 'screen_only',
            riskLevel: 'L2',
            type,
            dryRun,
            approval,
            overrideReply: isLocked
              ? (isEn
                  ? 'Voice approval for this high-risk item is locked after 3 wrong PINs. Please confirm manually on your phone screen.'
                  : '该高危审批确认码已连续输错被锁定，请改为在手机屏幕上手动点按确认。')
              : (isEn
                  ? `This is a high-risk action (${approval.riskReason}). Your current safety policy requires tapping on your phone screen.`
                  : `这是高危操作（${approval.riskReason}），当前安全策略禁止语音放行，请在手机屏幕上手动点按确认。`),
          }
        }
        const challenge = this.pinStore.issue(scopedSid, {
          hostId: approval.hostId,
          code: approval.code,
          agentId: approval.agentId,
          summary: approval.title || approval.command,
          reason: approval.riskReason,
        })
        return {
          executed: false,
          requiresPin: true,
          riskLevel: 'L2',
          type,
          dryRun,
          approval,
          pinChallenge: challenge,
          overrideReply: isEn
            ? `High-risk warning for #${approval.slot} (${approval.title}). Say PIN ${formatPinForSpeech(challenge.pin, 'en')} to approve, or say reject.`
            : `高危操作预警：${approval.slot}号 ${approval.title}。请念出确认码 ${formatPinForSpeech(challenge.pin, 'zh')} 放行，或说拒绝。`,
        }
      }

      const denyIdx = computeDenyOptionIndex(approval)
      const cmdPayload =
        type === 'reject'
          ? { type: 'deny', code: approval.code, agentId: approval.agentId, optionIndex: Number(action?.optionIndex) || denyIdx }
          : type === 'answer_question'
            ? {
              type: 'approve',
              code: approval.code,
              agentId: approval.agentId,
              optionIndex: Number(action?.optionIndex) || 1,
              ...(Array.isArray(action?.answers) ? { answers: action.answers } : {}),
            }
            : { type: 'approve', code: approval.code, agentId: approval.agentId, optionIndex: Number(action?.optionIndex) || 1 }

      if (dryRun) {
        return { executed: false, dryRun: true, type, hostId: approval.hostId, commandPayload: cmdPayload, approval }
      }
      const outcome = this._queueScopedCommand(approval.hostId, cmdPayload, { member })
      return {
        executed: Boolean(outcome?.ok),
        dryRun: false,
        type,
        hostId: approval.hostId,
        commandPayload: cmdPayload,
        outcome,
        approval,
      }
    }

    if (type === 'send_prompt') {
      const prompt = String(action?.prompt || action?.text || '').trim()
      const task =
        ctx.tasks.find(t => action?.agentId && t.agentId === action.agentId) ||
        ctx.tasks.find(t => ctx.activeSessionId && t.agentId === ctx.activeSessionId) ||
        ctx.tasks[0]
      if (!prompt || !task) {
        return {
          executed: false,
          dryRun,
          type,
          overrideReply: isEn ? 'Could not find a target session or the message was empty.' : '未找到要追问的目标对话或内容为空。',
        }
      }
      const cmdPayload = { type: 'prompt', agentId: task.agentId, text: prompt }
      if (dryRun) {
        return { executed: false, dryRun: true, type, hostId: task.hostId, commandPayload: cmdPayload }
      }
      const outcome = this._queueScopedCommand(task.hostId, cmdPayload, { member })
      return { executed: Boolean(outcome?.ok), dryRun: false, type, hostId: task.hostId, commandPayload: cmdPayload, outcome }
    }

    if (type === 'create_task') {
      const prompt = String(action?.prompt || action?.text || '').trim()
      const knownHost = (ctx.hosts || []).find(h => h.hostId === hostId)
      if (!prompt || !hostId || !knownHost) {
        return {
          executed: false,
          dryRun,
          type,
          overrideReply: isEn ? 'No available computer or missing task prompt, so no task was created.' : '没有可用电脑或任务描述为空，未能创建新任务。',
        }
      }
      const cmdPayload = {
        type: 'new_session',
        prompt,
        ...(action?.cwd ? { cwd: String(action.cwd) } : {}),
        ...(action?.createDir ? { createDir: true } : {}),
        ...(action?.harness ? { harness: String(action.harness) } : {}),
      }
      if (dryRun) {
        return { executed: false, dryRun: true, type, hostId, commandPayload: cmdPayload }
      }
      const outcome = this._queueScopedCommand(hostId, cmdPayload, { member })
      return { executed: Boolean(outcome?.ok), dryRun: false, type, hostId, commandPayload: cmdPayload, outcome }
    }

    if (type === 'focus_session') {
      const task =
        ctx.tasks.find(t => action?.agentId && t.agentId === action.agentId)
        || ctx.tasks.find(t => ctx.activeSessionId && t.agentId === ctx.activeSessionId)
        || ctx.tasks[0]
      if (!task) {
        return { executed: false, dryRun, type, overrideReply: isEn ? 'Could not find that session.' : '没有找到对应的会话。' }
      }
      return {
        executed: true,
        dryRun,
        type,
        hostId: task.hostId,
        focusedSession: { hostId: task.hostId, agentId: task.agentId, title: task.title, status: task.status },
      }
    }

    if (type === 'pin_session') {
      const task =
        ctx.tasks.find(t => action?.agentId && t.agentId === action.agentId)
        || ctx.tasks.find(t => ctx.activeSessionId && t.agentId === ctx.activeSessionId)
        || ctx.tasks[0]
      if (!task) return { executed: false, dryRun, type, overrideReply: isEn ? 'Could not find a session to pin.' : '没有找到要置顶的会话。' }
      const pinned = action?.pinned !== false
      const cmdPayload = { type: 'pin_session', agentId: task.agentId, pinned }
      if (dryRun) return { executed: false, dryRun: true, type, hostId: task.hostId, commandPayload: cmdPayload }
      const outcome = this._queueScopedCommand(task.hostId, cmdPayload, { member })
      return { executed: Boolean(outcome?.ok), dryRun: false, type, hostId: task.hostId, commandPayload: cmdPayload, outcome }
    }

    if (type === 'rename_session') {
      const title = String(action?.title || '').trim().slice(0, 60)
      const task =
        ctx.tasks.find(t => action?.agentId && t.agentId === action.agentId)
        || ctx.tasks.find(t => ctx.activeSessionId && t.agentId === ctx.activeSessionId)
        || ctx.tasks[0]
      if (!task || !title) {
        return { executed: false, dryRun, type, overrideReply: isEn ? 'Missing target session or new title.' : '缺少目标会话或新标题，未能重命名。' }
      }
      const cmdPayload = { type: 'rename_session', agentId: task.agentId, title }
      if (dryRun) return { executed: false, dryRun: true, type, hostId: task.hostId, commandPayload: cmdPayload }
      const outcome = this._queueScopedCommand(task.hostId, cmdPayload, { member })
      return { executed: Boolean(outcome?.ok), dryRun: false, type, hostId: task.hostId, commandPayload: cmdPayload, outcome }
    }

    if (type === 'switch_model') {
      const targetModel = String(action?.model || '').trim()
      const task =
        ctx.tasks.find(t => action?.agentId && t.agentId === action.agentId)
        || ctx.tasks.find(t => ctx.activeSessionId && t.agentId === ctx.activeSessionId)
        || ctx.tasks[0]
      if (!task || !targetModel) {
        return { executed: false, dryRun, type, overrideReply: isEn ? 'Please specify the target model and session.' : '请说明要切换的目标模型和会话。' }
      }
      const cmdPayload = { type: 'prompt', agentId: task.agentId, text: '', model: targetModel, switchModelOnly: true }
      if (dryRun) return { executed: false, dryRun: true, type, hostId: task.hostId, commandPayload: cmdPayload }
      const outcome = this._queueScopedCommand(task.hostId, cmdPayload, { member })
      return { executed: Boolean(outcome?.ok), dryRun: false, type, hostId: task.hostId, commandPayload: cmdPayload, outcome }
    }

    if (type === 'delete_session') {
      const task =
        ctx.tasks.find(t => action?.agentId && t.agentId === action.agentId)
        || ctx.tasks.find(t => ctx.activeSessionId && t.agentId === ctx.activeSessionId)
      if (!task) return { executed: false, dryRun, type, overrideReply: isEn ? 'Could not find the session to delete.' : '没有找到要删除的会话。' }
      if (l2Policy === 'screen_only') {
        return {
          executed: false,
          blockedByPolicy: 'screen_only',
          riskLevel: 'L2',
          type,
          dryRun,
          overrideReply: isEn
            ? 'Deleting a session is high-risk and requires tapping directly on your phone screen.'
            : '删除会话属于高危操作，当前策略仅允许在手机屏幕上手动删除。',
        }
      }
      const challenge = this.pinStore.issue(scopedSid, {
        hostId: task.hostId,
        code: `DEL:${task.agentId}`,
        agentId: task.agentId,
        summary: isEn ? `delete session "${task.title}"` : `删除会话「${task.title}」`,
        reason: isEn ? 'Deleting a session is irreversible' : '删除会话操作不可逆',
      })
      return {
        executed: false,
        requiresPin: true,
        riskLevel: 'L2',
        type,
        dryRun,
        pinChallenge: challenge,
        overrideReply: isEn
          ? `High-risk warning: about to delete session "${task.title}". Say PIN ${formatPinForSpeech(challenge.pin, 'en')} to confirm, or say cancel.`
          : `高危操作预警：准备删除会话「${task.title}」。请念出确认码 ${formatPinForSpeech(challenge.pin, 'zh')} 确认删除，或说取消。`,
      }
    }

    if (type === 'stop_session') {
      const task =
        ctx.tasks.find(t => action?.agentId && t.agentId === action.agentId) ||
        ctx.tasks.find(t => t.status === 'running')
      if (!task) {
        return { executed: false, dryRun, type, overrideReply: isEn ? 'No running task to stop right now.' : '当前没有正在运行的任务需要停止。' }
      }
      const cmdPayload = { type: 'stop', agentId: task.agentId }
      if (dryRun) {
        return { executed: false, dryRun: true, type, hostId: task.hostId, commandPayload: cmdPayload }
      }
      const outcome = this._queueScopedCommand(task.hostId, cmdPayload, { member })
      return { executed: Boolean(outcome?.ok), dryRun: false, type, hostId: task.hostId, commandPayload: cmdPayload, outcome }
    }

    return { executed: false, dryRun, type: 'none' }
  },

  async _executeRelaySecretaryAction(
    action,
    ctx,
    { voiceSessionId = 'default', dryRun = false, l2Policy = 'pin', lang = 'zh', member = null, userText = '' } = {},
  ) {
    const scopedSid = this._scopeVoiceSessionId(voiceSessionId, member)
    const isEn = normalizeVoiceLang(lang) === 'en'
    const type = String(action?.type || '').trim().toLowerCase()

    // Hard Member Isolation Firewall: shared family members NEVER see or touch admin relays!
    if (member || ctx?.isMember) {
      return {
        executed: false,
        blockedByPolicy: 'member_forbidden',
        type,
        dryRun,
        overrideReply: isEn ? 'Blackboard controls are admin-only.' : '双机黑板管家仅限管理员使用。',
      }
    }

    const relayEngine = this.hub?.nativeRelay || null
    if (!relayEngine) {
      return {
        executed: false,
        type,
        dryRun,
        overrideReply: isEn ? 'Blackboard engine is not active.' : '当前未启用双机黑板引擎。',
      }
    }

    const relays = Array.isArray(ctx?.relays) ? ctx.relays : []
    const topDecisionId = Array.isArray(ctx?.relayDecisions) ? (ctx.relayDecisions[0]?.relayId || '') : ''
    const requestedId = String(action?.relayId || '').trim()
    const targetCard =
      (requestedId && relays.find(r => r.relayId === requestedId)) ||
      (requestedId && relayEngine.store.get(requestedId) ? { relayId: requestedId, title: relayEngine.store.get(requestedId).title } : null) ||
      (topDecisionId && relays.find(r => r.relayId === topDecisionId)) ||
      relays.find(r => r.trafficLight === 'yellow') ||
      relays[0] ||
      null

    if (type === 'relay_brief') {
      const qa = await answerBlackboardQuestion({
        relayEngine,
        relayId: requestedId,
        question: String(action?.prompt || userText || '').trim(),
        voiceCopilot: null,
        lang,
        now: this.now(),
      })
      return {
        executed: true,
        dryRun,
        type,
        relayId: qa.relayId || '',
        overrideReply: qa.answer,
        relayDecision: qa.decision || null,
      }
    }

    if (!targetCard?.relayId) {
      return {
        executed: false,
        dryRun,
        type,
        overrideReply: isEn ? 'No active Blackboard relay task found.' : '当前没有找到正在运行的双机黑板任务。',
      }
    }

    const relayId = targetCard.relayId
    const relayObj = relayEngine.store.get(relayId)
    const title = relayObj?.title || targetCard.title || relayId

    // Hard L2 PIN Gate for voice-triggered Merge to main!
    if (type === 'relay_settle') {
      const settleAction = String(action?.settleAction || action?.action || '').trim().toLowerCase()
      if (settleAction === 'merge') {
        const mergeHostId = relayObj?.builder?.hostId || 'hub'
        const mergeCode = `RELAY_MERGE:${relayId}`
        const isLocked = this.pinStore.isApprovalLocked(mergeHostId, mergeCode)
        if (l2Policy === 'screen_only' || isLocked) {
          return {
            executed: false,
            blockedByPolicy: isLocked ? 'pin_locked' : 'screen_only',
            riskLevel: 'L2',
            type,
            dryRun,
            overrideReply: isLocked
              ? (isEn
                  ? `Voice merge for "${title}" is locked after 3 wrong PINs. Please confirm manually on your phone screen.`
                  : `「${title}」的语音合并确认码已连续输错被锁定，请改在手机屏幕上手动点按确认合并。`)
              : (isEn
                  ? `Merging "${title}" to main is high-risk. Your safety policy requires tapping on your phone screen.`
                  : `把「${title}」合并到主干属于关键高危操作，当前策略仅允许在手机屏幕手动点按确认。`),
          }
        }
        const challenge = this.pinStore.issue(scopedSid, {
          hostId: mergeHostId,
          code: mergeCode,
          agentId: relayId,
          summary: isEn ? `merge Blackboard "${title}" to ${relayObj?.baseBranch || 'main'}` : `把黑板任务「${title}」合并到 ${relayObj?.baseBranch || 'main'}`,
          reason: isEn ? 'Merging into main changes the primary branch' : '合并代码到主干分支属于关键高危操作',
        })
        return {
          executed: false,
          requiresPin: true,
          riskLevel: 'L2',
          type,
          dryRun,
          relayId,
          pinChallenge: challenge,
          overrideReply: isEn
            ? `High-risk warning: about to merge "${title}" into ${relayObj?.baseBranch || 'main'}. Say PIN ${formatPinForSpeech(challenge.pin, 'en')} to confirm, or say cancel.`
            : `高危操作预警：准备把「${title}」合并到 ${relayObj?.baseBranch || 'main'} 主干。请念出确认码 ${formatPinForSpeech(challenge.pin, 'zh')} 确认合并，或说取消。`,
        }
      }
      if (!['archive', 'cleanup'].includes(settleAction)) {
        return {
          executed: false,
          dryRun,
          type,
          overrideReply: isEn ? 'Please specify merge, archive, or cleanup.' : '请说明要合并到主干、归档，还是清理副本。',
        }
      }
      if (dryRun) return { executed: false, dryRun: true, type, relayId, settleAction }
      const res = await executeSecretaryDecision({
        relayEngine,
        hub: this.hub,
        relayId,
        action: settleAction,
        source: 'voice_secretary',
      })
      return {
        executed: Boolean(res?.ok),
        dryRun: false,
        type,
        relayId,
        outcome: res,
        overrideReply: res?.ok
          ? (isEn ? `Completed ${settleAction} for "${title}".` : (res.toast || `已完成「${title}」归档收尾。`))
          : (res?.error || '归档收尾失败。'),
      }
    }

    const actionMap = {
      relay_confirm_scope: { action: 'confirm_scope', note: String(action?.prompt || action?.note || '').trim() },
      relay_intervene: { action: 'intervene', note: String(action?.prompt || action?.note || '').trim() },
      relay_extend: { action: 'extend', extraRounds: Number(action?.extraRounds) || 5, note: String(action?.prompt || action?.note || '').trim() },
      relay_pause: { action: 'pause', note: String(action?.prompt || action?.note || '').trim() },
      relay_resume: { action: 'resume', note: String(action?.prompt || action?.note || '').trim() },
      relay_resolve_dispute: {
        action: 'resolve_dispute',
        side: String(action?.side || 'verifier').trim().toLowerCase(),
        note: String(action?.prompt || action?.note || '').trim(),
      },
    }
    const spec = actionMap[type]
    if (!spec) return { executed: false, dryRun, type: 'none' }
    if (dryRun) return { executed: false, dryRun: true, type, relayId, ...spec }

    const res = await executeSecretaryDecision({
      relayEngine,
      hub: this.hub,
      relayId,
      ...spec,
      source: 'voice_secretary',
    })
    return {
      executed: Boolean(res?.ok),
      dryRun: false,
      type,
      relayId,
      outcome: res,
      overrideReply: res?.ok
        ? (res.toast || `已帮你处理黑板任务「${title}」。`)
        : `黑板操作未执行：${res?.error || '请稍后重试'}`,
    }
  },
}
