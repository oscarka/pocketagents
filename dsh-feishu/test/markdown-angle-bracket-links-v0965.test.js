import test from 'node:test';
import assert from 'node:assert/strict';
import {
  renderInlineMarkdown,
  renderMarkdownBlocks,
  formatAssistantText,
} from '../../hub/web/src/utils/markdown.ts';
import { cleanPreviewText } from '../../hub/web/src/utils/format.ts';
import {
  toWorkspaceRelPath,
  resolveDocRelativePath,
} from '../../hub/web/src/media/file-preview-controller.js';

test('v0965 1: CommonMark angle-bracket local file links render into clickable pills (exact screenshot reproduction)', () => {
  const exactScreenshotMd = [
    '**报告**',
    '',
    '- [AUDIT-REPORT.md](</Users/no2/agent-mini/minihealth-suite/report/AUDIT-REPORT.md>) —— 总报告，包含一页纸结论、5 条真实攻击链、全部 70 条清单、分阶段修复路线图，以及修完之后的 15 条验证命令',
    '- [audit-report.html](</Users/no2/agent-mini/minihealth-suite/report/audit-report.html>) —— 同一份报告的网页版，双击就能看，排版更适合阅读',
    '- 5 份分报告在 `report/findings-*.md`，每条都有 `文件:行号` 和完整利用步骤，方便逐个修改',
  ].join('\n');

  const html = formatAssistantText(exactScreenshotMd);

  // Neither raw markdown syntax nor literal escaped angle brackets may leak
  assert.doesNotMatch(html, /\[AUDIT-REPORT\.md\]/);
  assert.doesNotMatch(html, /\[audit-report\.html\]/);
  assert.doesNotMatch(html, /&lt;\/Users\/no2/);

  // Both links become tappable .md-file-chip buttons with exact openChatFileLink payloads
  const mdEnc = encodeURIComponent('/Users/no2/agent-mini/minihealth-suite/report/AUDIT-REPORT.md');
  const htmlEnc = encodeURIComponent('/Users/no2/agent-mini/minihealth-suite/report/audit-report.html');
  assert.ok(html.includes(`openChatFileLink('${mdEnc}')`), 'AUDIT-REPORT.md chip must wire openChatFileLink');
  assert.ok(html.includes(`openChatFileLink('${htmlEnc}')`), 'audit-report.html chip must wire openChatFileLink');
  assert.match(html, /class="md-file-chip"[^>]*title="\/Users\/no2\/agent-mini\/minihealth-suite\/report\/AUDIT-REPORT\.md"[^>]*><span class="md-file-chip-icon">📄<\/span><span class="md-file-chip-label">AUDIT-REPORT\.md<\/span>/);
  assert.match(html, /class="md-file-chip md-artifact-chip"[^>]*title="\/Users\/no2\/agent-mini\/minihealth-suite\/report\/audit-report\.html"[^>]*><span class="md-file-chip-icon">🌐<\/span><span class="md-file-chip-label">audit-report\.html<\/span>/);

  // Inline wildcard glob stays literal <code>
  assert.match(html, /<code>report\/findings-\*\.md<\/code>/);
});

test('v0965 2: angle-bracket links handle spaces, parentheses, ampersands, apostrophes, line anchors, titles, and multiple links per line', () => {
  const line =
    '对比 [最终审计](</Users/no2/My Docs (2026)/R&D/Bob\'s Audit.md#L12-L48> "总报告") 与 [网页版](<file:///Users/no2/My Docs (2026)/audit-report.html>)';
  const html = renderInlineMarkdown(line);

  const mdExpected = encodeURIComponent("/Users/no2/My Docs (2026)/R&D/Bob's Audit.md").replace(/'/g, '%27');
  const htmlExpected = encodeURIComponent('/Users/no2/My Docs (2026)/audit-report.html');

  assert.ok(html.includes(`openChatFileLink('${mdExpected}')`), `Expected encoded path ${mdExpected} in: ${html}`);
  assert.ok(html.includes(`openChatFileLink('${htmlExpected}')`), `Expected encoded path ${htmlExpected} in: ${html}`);
  assert.match(html, /<span class="md-file-chip-label">最终审计 \(L12-L48\)<\/span>/);
  assert.match(html, /title="\/Users\/no2\/My Docs \(2026\)\/R&amp;D\/Bob&#39;s Audit\.md"/);
  assert.match(html, /<span class="md-file-chip-label">网页版<\/span>/);
});

test('v0965 3: angle-bracket web links, images, videos, and custom Antigravity schemes work while XSS & prose stay safe', () => {
  // Angle-bracket external HTTPS link with parentheses & query params
  const webHtml = renderInlineMarkdown('参考 [Wiki](<https://example.com/Path_(v2)?a=1&b=2>)');
  assert.match(
    webHtml,
    /<a href="https:\/\/example\.com\/Path_\(v2\)\?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">Wiki<\/a>/,
  );
  assert.ok(!webHtml.includes('openChatFileLink'));

  // Angle-bracket image (local + remote)
  const localImgHtml = renderInlineMarkdown('![截图](</Users/no2/My Shots (1)/shot.png>)');
  assert.match(localImgHtml, /data-local-img-path="\/Users\/no2\/My Shots \(1\)\/shot\.png"/);
  assert.ok(localImgHtml.includes(`openChatFileLink('${encodeURIComponent('/Users/no2/My Shots (1)/shot.png')}')`));

  const remoteImgHtml = renderInlineMarkdown('![logo](<https://example.com/logo_(2x).png>)');
  assert.match(remoteImgHtml, /<img class="md-inline-img" src="https:\/\/example\.com\/logo_\(2x\)\.png"/);

  // Angle-bracket Antigravity custom URI schemes
  const customHtml = renderInlineMarkdown(
    '[Launch](<sidecar://creator-launch-studio/studio-ui/>) & [Plugin](<customization://my.plugin>) & [Chat](<conversation://conv-123>)',
  );
  assert.match(customHtml, /data-sidecar-id="creator-launch-studio\/studio-ui\/"/);
  assert.match(customHtml, /data-plugin-dir="my\.plugin"/);
  assert.match(customHtml, /openConversationDeepLink\(decodeURIComponent\('conv-123'\)\)/);
  assert.ok(!customHtml.includes('openChatFileLink'));

  // XSS guard: javascript: and data: inside angle brackets MUST NEVER become clickable links or chips
  const xssHtml = renderInlineMarkdown('[click](<javascript:alert(1)>) [data](<data:text/html,<script>alert(1)</script>>)');
  assert.ok(!xssHtml.includes('<a '), 'javascript:/data: must never render <a>');
  assert.ok(!xssHtml.includes('openChatFileLink'), 'javascript:/data: must never render file chip');
  assert.ok(!xssHtml.includes('<script>'), 'script tag must stay escaped');

  // Prose & glob guard: ordinary Chinese prose brackets, anchors, and wildcard globs must NOT become file chips
  const proseHtml = renderInlineMarkdown('[注意](请先看 a.md) [目录](#section-1) [全部](report/findings-*.md) [官网](example.com)');
  assert.ok(!proseHtml.includes('openChatFileLink'), `Prose/anchor/glob must not become file chip: ${proseHtml}`);

  // Broken unclosed angle bracket on first item must NOT swallow the second valid link
  const recoveryHtml = renderInlineMarkdown('[bad](<unclosed) 和 [good](</Users/no2/AUDIT-REPORT.md>)');
  assert.ok(recoveryHtml.includes(`openChatFileLink('${encodeURIComponent('/Users/no2/AUDIT-REPORT.md')}')`));
});

test('v0965 4: cleanPreviewText strips angle-bracketed markdown link destinations including parentheses', () => {
  const cleaned = cleanPreviewText(
    '- [AUDIT-REPORT.md](</Users/no2/My Docs (2026)/AUDIT-REPORT.md>) —— 总报告',
  );
  assert.equal(cleaned, '- AUDIT-REPORT.md —— 总报告');
});

test('v0965 5: resolveDocRelativePath & toWorkspaceRelPath resolve sub-report links inside open Markdown previews', () => {
  const cwd = '/Users/no2/agent-mini';
  assert.equal(
    toWorkspaceRelPath(cwd, '/Users/no2/agent-mini/minihealth-suite/report/AUDIT-REPORT.md'),
    'minihealth-suite/report/AUDIT-REPORT.md',
  );

  // Relative sibling links clicked inside minihealth-suite/report/AUDIT-REPORT.md
  assert.equal(
    resolveDocRelativePath('minihealth-suite/report/AUDIT-REPORT.md', './findings-mini-health.md'),
    'minihealth-suite/report/findings-mini-health.md',
  );
  assert.equal(
    resolveDocRelativePath('minihealth-suite/report/AUDIT-REPORT.md', 'findings-mini-health.md#L12'),
    'minihealth-suite/report/findings-mini-health.md',
  );
  assert.equal(
    resolveDocRelativePath('minihealth-suite/report/AUDIT-REPORT.md', '../health-docker-stack/Caddyfile'),
    'minihealth-suite/health-docker-stack/Caddyfile',
  );

  // Absolute & multi-segment workspace paths stay untouched
  assert.equal(
    resolveDocRelativePath('minihealth-suite/report/AUDIT-REPORT.md', '/Users/no2/agent-mini/README.md'),
    '/Users/no2/agent-mini/README.md',
  );
  assert.equal(
    resolveDocRelativePath('minihealth-suite/report/AUDIT-REPORT.md', 'mini-health/src/app.ts'),
    'mini-health/src/app.ts',
  );

  // Absolute current preview path preserves leading slash
  assert.equal(
    resolveDocRelativePath('/Users/no2/other/report/AUDIT-REPORT.md', './sub.md'),
    '/Users/no2/other/report/sub.md',
  );
});
