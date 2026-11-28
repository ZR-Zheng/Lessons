const fs = require('node:fs');
const path = require('node:path');
const page = path.resolve(__dirname, '..', '篮球.html');
const source = fs.readFileSync(page, 'utf8');
fs.writeFileSync(path.join(__dirname, 'before-centered-layout.html'), source, 'utf8');
let html = source;

const start = html.indexOf('    /* 课堂操作布局：图表铺满可用屏幕');
const end = html.indexOf('    @media (prefers-reduced-motion: reduce)', start);
if (start < 0 || end < start) throw new Error('Cannot find full-screen layout block');
const compactLayout = `    /* 保留居中的课堂版式；上下共用列宽和底色，下方只保留紧凑操作栏。 */
    :root { --unit: clamp(42px, 6vh, 76px); }
    .lane { margin: 0 6px; border-radius: 15px 15px 0 0; }
    .lane::after { content: ""; position: absolute; top: 100%; left: 0; right: 0; height: 24px; background: inherit; }
    .avg-column::before { inset: 0 6px -24px; border-radius: 15px 15px 0 0; }
    .x-caption, .avg-x-caption { position: relative; z-index: 6; height: 24px; margin-top: 0; padding-top: 4px; }
    .player-controls, .avg-labels { gap: 0; margin-top: 0; }
    .player-card, .avg-player-card { margin: 0 6px; padding: 7px 10px; border: 0; border-radius: 0 0 15px 15px; box-shadow: none; }
    .player-card { display: flex; align-items: center; justify-content: center; gap: 14px; min-height: 58px; background: #f4f8fc; }
    .player-card:nth-child(3n + 2), .avg-player-card:nth-child(3n + 2) { background: #f1f8f5; }
    .player-card:nth-child(3n) { background: #fff7ee; }
    .quantity { margin: 0; }
    .quantity output { font-size: 28px; }
    .avg-player-card { flex-direction: row; align-items: center; gap: 8px; min-height: 62px; background: #f3f8fc; }
    .avg-player-card:nth-child(3n) { background: #fff7ed; }
    .avg-column-label { flex: 1; gap: 3px; min-height: 44px; font-size: 16px; }
    .avg-column-label output { font-size: 23px; }
    .avg-player-card .counter-buttons { gap: 7px; margin-top: 0; flex-shrink: 0; }
    .avg-player-card .counter-button { width: 44px; height: 44px; border-radius: 11px; font-size: 28px; }
    .avg-replace-button { min-height: 44px; padding: 6px 7px; margin-left: 3px; font-size: 12px; background: #fff5e8; border-color: #efd3b1; }
    .avg-replace-button .replace-text { display: none; }
    .replace-compact { display: inline; }
    .below-board { margin-top: 12px; gap: 12px; }
    .below-board .button { min-height: 44px; padding: 9px 14px; font-size: 14px; }
    .help, .avg-summary { font-size: 13px; line-height: 1.6; }
    .actions { gap: 8px; }
    @media (min-width: 1500px) and (min-height: 900px) {
      .player-card, .avg-player-card { min-height: 70px; padding: 8px 14px; }
      .player-name, .avg-column-label { font-size: 20px; }
      .quantity output, .avg-column-label output { font-size: 30px; }
      .avg-player-card .counter-button { width: 52px; height: 50px; font-size: 31px; }
      .avg-player-card .counter-buttons { gap: 8px; }
      .avg-replace-button { font-size: 13px; }
      .avg-replace-button .replace-text { display: inline; }
      .replace-compact { display: none; }
      .below-board .button { font-size: 16px; }
      .help, .avg-summary { font-size: 15px; }
    }
    @media (max-width: 1100px) {
      .avg-player-card { flex-direction: column; gap: 5px; padding: 6px 5px; }
      .avg-player-card .counter-buttons { margin-top: auto; }
      .avg-column-label { font-size: 14px; }
      .avg-column-label output { font-size: 22px; }
    }
    @media (max-width: 760px) {
      .player-card { gap: 7px; padding: 7px 4px; }
      .player-name { font-size: 17px; }
      .quantity output { font-size: 26px; }
      .player-name::before { margin-right: 5px; }
      .below-board { margin-top: 12px; gap: 10px; }
    }
    @media (max-width: 480px) {
      :root { --unit: clamp(39px, 6vh, 49px); }
      .lane { margin: 0 3px; }
      .avg-column::before { left: 3px; right: 3px; }
      .player-card, .avg-player-card { margin: 0 3px; padding: 6px 2px; border-radius: 0 0 11px 11px; }
      .player-card { flex-direction: column; gap: 0; min-height: 66px; }
      .player-name { font-size: 15px; }
      .quantity output { font-size: 25px; }
      .avg-column-label { font-size: 12px; gap: 0; }
      .avg-column-label output { font-size: 20px; }
      .avg-replace-button { margin: 4px 0 0; padding: 5px 3px; font-size: 11px; }
      .avg-player-card .counter-buttons { gap: 4px; }
      .below-board .button { padding: 9px 11px; font-size: 13px; }
    }
`;
html = html.slice(0, start) + compactLayout + html.slice(end);

// 恢复原来的教师按钮位置，不改变任何按钮的事件或功能。
const actions = html.match(/        <div class="actions">[\s\S]*?        <\/div>/);
if (!actions) throw new Error('Missing statistics actions');
html = html.replace(actions[0] + '\n', '');
const instructionEnd = html.indexOf('      </p>', html.indexOf('id="instructions"')) + '      </p>'.length;
html = html.slice(0, instructionEnd) + '\n' + actions[0].replace(/^  /gm, '') + html.slice(instructionEnd);
const reset = html.match(/          <button class="button reset" id="avg-reset"[\s\S]*?          <\/button>/);
if (!reset) throw new Error('Missing average reset');
html = html.replace(reset[0] + '\n', '');
const summaryEnd = html.indexOf('        </div>', html.indexOf('<div class="avg-summary">')) + '        </div>'.length;
html = html.slice(0, summaryEnd) + '\n' + reset[0].replace(/^  /gm, '') + html.slice(summaryEnd);

// 恢复按 --unit 计算图表高度，撤回铺满屏幕时的尺寸观察器。
const sizingStart = html.indexOf('      // 绘图区优先填满屏幕');
const sizingEnd = html.indexOf('      restoreData();', sizingStart);
if (sizingStart < 0 || sizingEnd < sizingStart) throw new Error('Missing viewport sizing code');
html = html.slice(0, sizingStart) + html.slice(sizingEnd);
html = html.replace('      fitStatisticsPlot();\n', '');
html = html.replace('Math.min(104, height / axisMax * .92, ballArea * .94)', 'Math.min(48, height / axisMax * .92, ballArea * .94)');
new Function(html.match(/<script>([\s\S]*?)<\/script>/)[1]);
fs.writeFileSync(page, html, 'utf8');
console.log('Restored centered layout and applied compact, aligned player rows.');
