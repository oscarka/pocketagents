import test from 'node:test'
import assert from 'node:assert/strict'
import {
  collectHostSystemTelemetry,
  formatBatteryDuration,
  parseIoregSmartBatteryMinutes,
  parsePmsetBatteryOutput,
  parsePmsetDurationMinutes,
} from '../lib/workspace-ops.js'
import { HubCore } from '../../hub/hub-core.js'

test('v0.9.63 battery duration formatter & pmset 20:00 saturation filter', () => {
  assert.equal(formatBatteryDuration(557), '9 小时 17 分')
  assert.equal(formatBatteryDuration(120), '2 小时')
  assert.equal(formatBatteryDuration(42), '42 分钟')
  assert.equal(formatBatteryDuration(0), '')
  assert.equal(formatBatteryDuration(1200), '')
  assert.equal(formatBatteryDuration(65535), '')

  assert.equal(parsePmsetDurationMinutes('20:00 remaining present: true'), null)
  assert.equal(parsePmsetDurationMinutes('0:00 remaining present: true'), null)
  assert.equal(parsePmsetDurationMinutes('(no estimate) present: true'), null)
  assert.equal(parsePmsetDurationMinutes('9:17 remaining present: true'), 557)
  assert.equal(parsePmsetDurationMinutes('0:42 remaining present: true'), 42)
})

test('v0.9.63 parsePmsetBatteryOutput drops fake 20:00, uses AppleSmartBattery gauge, and formats charging/discharging clearly', () => {
  const rawCapped = "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=7012451)\t94%; discharging; 20:00 remaining present: true\n"
  const withoutHw = parsePmsetBatteryOutput(rawCapped)
  assert.equal(withoutHw.percent, 94)
  assert.equal(withoutHw.timeRemaining, '')
  assert.equal(withoutHw.label, '94% · 电池放电')

  const withHw = parsePmsetBatteryOutput(rawCapped, { smartBatteryMinutes: 557 })
  assert.equal(withHw.timeRemaining, '9 小时 17 分')
  assert.equal(withHw.timeRemainingMinutes, 557)
  assert.equal(withHw.label, '94% · 电池放电 (约剩 9 小时 17 分)')

  const charging = parsePmsetBatteryOutput(
    "Now drawing from 'AC Power'\n -InternalBattery-0 (id=7012451)\t78%; charging; 0:35 remaining present: true\n",
  )
  assert.equal(charging.acPower, true)
  assert.equal(charging.label, '78% · 充电中 (约 35 分钟充满)')
  assert.equal(charging.shortLabel, '78%⚡')
})

test('v0.9.63 parseIoregSmartBatteryMinutes ignores SMBus 65535 sentinels and selects AvgTimeToEmpty vs AvgTimeToFull', () => {
  const dischargingIoreg = '  "AvgTimeToEmpty" = 557\n  "AvgTimeToFull" = 65535\n  "TimeRemaining" = 557\n'
  assert.equal(parseIoregSmartBatteryMinutes(dischargingIoreg, { acPower: false }), 557)

  const chargingIoreg = '  "AvgTimeToEmpty" = 65535\n  "AvgTimeToFull" = 48\n  "TimeRemaining" = 48\n'
  assert.equal(parseIoregSmartBatteryMinutes(chargingIoreg, { acPower: true }), 48)

  const unknownIoreg = '  "AvgTimeToEmpty" = 65535\n  "TimeRemaining" = 65535\n'
  assert.equal(parseIoregSmartBatteryMinutes(unknownIoreg, { acPower: false }), null)
})

test('v0.9.63 collectHostSystemTelemetry queries ioreg when discharging (overriding 20:00) and skips ioreg when fully charged', async () => {
  let ioregCalls = 0
  const discharging = await collectHostSystemTelemetry({
    force: true,
    lastRttMs: 120,
    execImpl: async cmd => {
      if (cmd.includes('pmset')) {
        return { stdout: "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t94%; discharging; 20:00 remaining present: true\n" }
      }
      if (cmd.includes('ioreg')) {
        ioregCalls += 1
        return { stdout: '  "AvgTimeToEmpty" = 557\n  "TimeRemaining" = 557\n' }
      }
      if (cmd.includes('scutil')) {
        return { stdout: '  en0 : flags : 0x5\n    address : 192.168.3.177\n' }
      }
      return { stdout: 'Hardware Port: Wi-Fi\nDevice: en0\n' }
    },
  })
  assert.equal(ioregCalls, 1)
  assert.equal(discharging.power.label, '94% · 电池放电 (约剩 9 小时 17 分)')

  ioregCalls = 0
  const fullAc = await collectHostSystemTelemetry({
    force: true,
    lastRttMs: 120,
    execImpl: async cmd => {
      if (cmd.includes('pmset')) {
        return { stdout: "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t100%; charged; 0:00 remaining present: true\n" }
      }
      if (cmd.includes('ioreg')) {
        ioregCalls += 1
        return { stdout: '' }
      }
      return { stdout: '' }
    },
  })
  assert.equal(ioregCalls, 0, 'charged 100% AC Mac should skip ioreg completely')
  assert.equal(fullAc.power.label, '100% · 电源供电')
})

test('v0.9.63 HubCore.computeHostFingerprint reacts to percent/AC changes but stays silent on minute-estimate or RTT jitter', () => {
  const hub = new HubCore({ tokenSecret: 'batt-fp-test' })
  const makeRec = (power, rttMs = 150) => ({
    hostId: 'mac-1',
    hostName: 'MacBook Air',
    trust: { status: 'trusted' },
    bridgeState: {
      tasks: [],
      approvals: [],
      systemTelemetry: {
        power,
        network: { kindLabel: 'Wi-Fi', rttMs },
      },
    },
  })

  const fpA = hub.computeHostFingerprint(makeRec({ hasBattery: true, acPower: false, percent: 94, label: '94% · 电池放电 (约剩 9 小时 17 分)' }, 150))
  const fpJitter = hub.computeHostFingerprint(makeRec({ hasBattery: true, acPower: false, percent: 94, label: '94% · 电池放电 (约剩 9 小时 16 分)' }, 280))
  const fpDrop = hub.computeHostFingerprint(makeRec({ hasBattery: true, acPower: false, percent: 93, label: '93% · 电池放电 (约剩 9 小时 10 分)' }, 150))
  const fpPlugged = hub.computeHostFingerprint(makeRec({ hasBattery: true, acPower: true, percent: 94, label: '94% · 充电中 (约 15 分钟充满)' }, 150))

  assert.equal(fpA, fpJitter, 'Minute estimate and RTT jitter must NEVER trigger extra SSE broadcasts')
  assert.notEqual(fpA, fpDrop, '1% battery drop should propagate promptly')
  assert.notEqual(fpA, fpPlugged, 'AC plug/unplug should propagate promptly')
})
