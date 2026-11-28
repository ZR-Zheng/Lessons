const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const pageFile = fs.existsSync(path.join(root, '篮球.html')) ? '篮球.html' : 'index.html';
const source = fs.readFileSync(path.join(root, pageFile), 'utf8');
new Function(source.match(/<script>([\s\S]*?)<\/script>/)[1]);
assert(!/<(?:script|img)[^>]+src\s*=\s*["']https?:/i.test(source));
assert(!/url\(["']?https?:/i.test(source));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'feiyu-qa-'));
const browser = spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
  '--disable-background-networking', '--disable-extensions', '--remote-debugging-port=0',
  '--user-data-dir=' + profile, 'about:blank'
], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
let stderr = '';
browser.stderr.on('data', chunk => { stderr += chunk; });
let socket;
let next = 0;
const waiting = new Map();
const errors = [];
const requests = [];
function command(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++next;
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error('CDP timeout: ' + method)); }, 10000);
    waiting.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(fn, arg) {
  const result = await command('Runtime.evaluate', {
    expression: '(' + fn.toString() + ')(' + JSON.stringify(arg ?? null) + ')',
    returnByValue: true, awaitPromise: true
  });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
async function counts() {
  return evaluate(() => [...document.querySelectorAll('.quantity output')].map(n => Number(n.textContent)));
}
async function point(selector) {
  return evaluate(s => {
    const node = document.querySelector(s);
    if (!node) throw new Error('Missing: ' + s);
    const r = node.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, selector);
}
async function mouse(type, p, extra = {}) {
  return command('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, ...extra });
}
async function click(selector) {
  await evaluate(s => document.querySelector(s).scrollIntoView({ block: 'nearest', inline: 'nearest' }), selector);
  const p = await point(selector);
  await mouse('mouseMoved', p);
  await mouse('mousePressed', p, { button: 'left', clickCount: 1 });
  await mouse('mouseReleased', p, { button: 'left', clickCount: 1 });
}
async function target(column) {
  return evaluate(c => {
    if (c === -2) {
      const r = document.querySelector('#storage-panel').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    const r = document.querySelector('#plot').getBoundingClientRect();
    return { x: r.left + r.width * (c + .5) / 3, y: r.top + r.height * .45 };
  }, column);
}
async function drag(column, destination, wait = true) {
  const p = await point(typeof column === 'string' ? '.ball[data-id="' + column + '"]' : '.ball[data-column="' + column + '"]');
  const to = typeof destination === 'number' ? await target(destination) : destination;
  await mouse('mouseMoved', p);
  await mouse('mousePressed', p, { button: 'left', clickCount: 1 });
  await mouse('mouseMoved', { x: (p.x + to.x) / 2, y: (p.y + to.y) / 2 }, { button: 'left', buttons: 1 });
  await mouse('mouseMoved', to, { button: 'left', buttons: 1 });
  await mouse('mouseReleased', to, { button: 'left', clickCount: 1 });
  if (wait) await pause(260);
}
async function invariant(total, checkPositions = true) {
  const info = await evaluate(() => ({
    numbers: [...document.querySelectorAll('.quantity output')].map(n => Number(n.textContent)),
    balls: [...document.querySelectorAll('.ball')].map(b => {
      const r = b.getBoundingClientRect();
      return { id: b.dataset.id, column: Number(b.dataset.column), x: r.x, y: r.y, width: r.width, height: r.height };
    }),
    dragging: document.querySelectorAll('.dragging').length,
    storedCount: Number(document.querySelector('#storage-count').textContent),
    placeholders: document.querySelectorAll('.storage-placeholder').length,
    scroll: { x: scrollX, y: scrollY }
  }));
  assert.equal(info.balls.length, total, 'total basketball count');
  assert.equal(new Set(info.balls.map(b => b.id)).size, total, 'unique basketball IDs');
  assert.equal(info.dragging, 0, 'drag cleaned up');
  assert.equal(info.placeholders, 0, 'storage placeholder cleaned up');
  const stored = info.balls.filter(b => b.column === -2);
  assert.equal(stored.length, info.storedCount, 'storage count matches basketballs');
  assert.equal(info.numbers.reduce((sum, n) => sum + n, 0) + info.storedCount, total, 'diagram plus storage conserves total');
  if (checkPositions) for (let i = 0; i < stored.length; i++) for (let j = i + 1; j < stored.length; j++) {
    const a = stored[i], b = stored[j];
    assert(a.x + a.width <= b.x + .5 || b.x + b.width <= a.x + .5 || a.y + a.height <= b.y + .5 || b.y + b.height <= a.y + .5, 'storage basketballs do not overlap');
  }
  for (let c = 0; c < 3; c++) {
    const balls = info.balls.filter(b => b.column === c).sort((a, b) => a.y - b.y);
    assert.equal(balls.length, info.numbers[c], 'numbers match diagram');
    assert(info.numbers[c] >= 0 && info.numbers[c] <= 7, 'within axis limits');
    if (checkPositions) for (let i = 1; i < balls.length; i++) {
      assert(balls[i].y >= balls[i - 1].y + balls[i - 1].height - .5, 'no overlapping basketballs');
      assert(Math.abs(balls[i].x - balls[i - 1].x) < .5, 'basketballs aligned');
    }
  }
  return info;
}
async function screenshot(name) {
  await evaluate(() => window.scrollTo(0, 0));
  const { data } = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  fs.writeFileSync(path.join(__dirname, name + '.png'), Buffer.from(data, 'base64'));
}
async function viewport(width, height, mobile = false) {
  await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  await command('Emulation.setTouchEmulationEnabled', { enabled: mobile, maxTouchPoints: 5 });
  await pause(100);
}
async function touch(type, points) {
  return command('Input.dispatchTouchEvent', { type, touchPoints: points.map(p => ({ ...p, radiusX: 6, radiusY: 6, force: 1 })) });
}

(async () => {
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; !fs.existsSync(portFile) && i < 100; i++) await pause(100);
    if (!fs.existsSync(portFile)) throw new Error('Browser did not start: ' + stderr.slice(-2000));
    const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
    const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    socket = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
    socket.addEventListener('message', event => {
      const msg = JSON.parse(event.data);
      if (msg.id && waiting.has(msg.id)) {
        const pending = waiting.get(msg.id);
        clearTimeout(pending.timer);
        waiting.delete(msg.id);
        if (msg.error) pending.reject(new Error(JSON.stringify(msg.error)));
        else pending.resolve(msg.result);
      }
      if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails);
      if (msg.method === 'Network.requestWillBeSent') requests.push(msg.params.request.url);
    });
    await command('Page.enable');
    await command('Runtime.enable');
    await command('Network.enable');
    // 直接使用 file:// 验证双击打开场景，且在离线模式下完成全部操作。
    await command('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await viewport(1280, 900);
    await command('Page.navigate', { url: pathToFileURL(path.join(root, pageFile)).href });
    for (let i = 0; i < 100; i++) {
      if (await evaluate(() => document.querySelectorAll('.ball').length === 12)) break;
      await pause(50);
    }
    assert.deepEqual(await counts(), [2, 6, 4]);
    assert.equal(await evaluate(() => document.querySelectorAll('.ball.moved').length), 0);
    assert.equal(await evaluate(() => document.querySelectorAll('.tick').length), 8);
    await invariant(12);
    await screenshot('desktop');
    console.log('PASS: initial 2/6/4, axis 0–7, local file in offline browser');

    if (process.argv.includes('--centered-layout-only')) {
      const metrics = [];
      for (const [width, height] of [[1920, 1080], [1280, 900], [1366, 768], [1024, 768], [768, 1024], [390, 844], [320, 740]]) {
        await viewport(width, height, width <= 1024);
        for (const scene of ['statistics', 'average']) {
          await click('#tab-' + scene);
          const data = await evaluate(scene => {
            const pack = r => ({ left: r.left, right: r.right, width: r.width, height: r.height, top: r.top, bottom: r.bottom });
            const lower = [...document.querySelectorAll(scene === 'statistics' ? '.player-card' : '.avg-player-card')];
            const upper = [...document.querySelectorAll(scene === 'statistics' ? '.lane' : '.avg-column')];
            const plot = document.querySelector(scene === 'statistics' ? '#plot' : '#avg-plot').getBoundingClientRect();
            return {
              app: pack(document.querySelector('.app').getBoundingClientRect()),
              plot: pack(plot),
              overflow: document.documentElement.scrollWidth > innerWidth,
              pageHeight: document.documentElement.scrollHeight,
              rows: lower.map((n, i) => {
                const low = n.getBoundingClientRect();
                const high = upper[i].getBoundingClientRect();
                const style = getComputedStyle(upper[i], scene === 'average' ? '::before' : null);
                return {
                  lower: pack(low),
                  upper: {
                    left: high.left + (scene === 'average' ? parseFloat(style.left) : 0),
                    right: high.right - (scene === 'average' ? parseFloat(style.right) : 0)
                  },
                  upperColor: style.backgroundColor,
                  lowerColor: getComputedStyle(n).backgroundColor,
                  contentsFit: n.scrollWidth <= n.clientWidth + 1,
                  buttonsBelowQuantity: scene === 'statistics' || n.querySelector('.counter-buttons').getBoundingClientRect().top >= n.querySelector('.avg-column-label').getBoundingClientRect().bottom + 1,
                  stepperTop: scene === 'average' ? n.querySelector('.counter-buttons').getBoundingClientRect().top : null,
                  hitAreas: [...n.querySelectorAll('button')].map(b => pack(b.getBoundingClientRect()))
                };
              })
            };
          }, scene);
          assert.equal(data.overflow, false, 'no horizontal overflow at ' + width);
          assert(Math.abs((data.app.left + data.app.right) / 2 - width / 2) < 1, 'centered layout');
          if (width >= 1024) {
            assert(data.app.width <= (width >= 1500 ? 1450 : 1180) + 1, 'original maximum page width restored');
            assert(data.plot.width < width * .85, 'comfortable side margins');
            assert(data.pageHeight <= height + 1, 'classroom chart and actions visible together at ' + width + ': ' + data.pageHeight);
          }
          data.rows.forEach(row => {
            assert(Math.abs(row.lower.left - row.upper.left) < .1 && Math.abs(row.lower.right - row.upper.right) < .1, 'upper and lower column widths align');
            assert.equal(row.upperColor, row.lowerColor, 'continuous matching column backgrounds');
            assert(row.lower.top >= data.plot.bottom + 20, 'counts below horizontal axis');
            assert(row.contentsFit, 'controls fit inside each column');
            assert(row.buttonsBelowQuantity, 'plus/minus below quantities');
            row.hitAreas.forEach(r => assert(r.width >= 43 && r.height >= 43, 'large touch targets retained'));
            if (width >= 1024) assert(row.lower.height <= (scene === 'statistics' ? 76 : 110), 'compact classroom control area: ' + JSON.stringify({ width, scene, row }));
          });
          if (scene === 'average') assert(data.rows.every(row => Math.abs(row.stepperTop - data.rows[0].stepperTop) < .1), 'stepper rows aligned across players');
          metrics.push({ scene, viewport: width + 'x' + height, plot: Math.round(data.plot.height), lower: Math.round(data.rows[0].lower.height) });
          if ([1920, 1280, 1024, 390].includes(width)) await screenshot('centered-' + scene + '-' + width);
          if (scene === 'average' && width >= 1024) {
            await click('#avg-replace-player');
            await click('#avg-replace-player');
            const replacementLayout = await evaluate(() => [...document.querySelectorAll('.avg-player-card')].map(n => ({ height: n.getBoundingClientRect().height, width: n.getBoundingClientRect().width, scroll: n.scrollWidth, client: n.clientWidth })));
            if (!replacementLayout.every(n => n.height <= 110 && n.scroll <= n.client + 1)) await screenshot('centered-replacement-wrap-' + width);
            assert(replacementLayout.every(n => n.height <= 110 && n.scroll <= n.client + 1), 'player 5 with 10 baskets fits compact area at ' + width + ': ' + JSON.stringify(replacementLayout));
            await click('#avg-replace-player');
          }
        }
      }
      console.log(JSON.stringify(metrics));
      assert.equal(errors.length, 0, JSON.stringify(errors));
      assert(requests.every(url => url.startsWith('file:') || url.startsWith('data:')));
      console.log('PASS: centered layout, quantities above aligned +/- controls, compact lower area, matching backgrounds, viewport fit, replacement, touch targets and offline operation');
      return;
    }

    if (process.argv.includes('--classroom-space-only')) {
      const metrics = [];
      for (const [width, height] of [[1920, 1080], [1280, 900], [1366, 768], [1024, 768], [768, 1024], [390, 844], [320, 740]]) {
        await viewport(width, height, width <= 1024);
        for (const scene of ['statistics', 'average']) {
          await click('#tab-' + scene);
          await pause(100);
          const data = await evaluate(scene => {
            const rect = s => {
              const r = document.querySelector(s).getBoundingClientRect();
              return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
            };
            const controls = scene === 'statistics' ? ['#reset', '#clear', '#toggle-counts'] : ['#avg-reset', '#avg-max', '#avg-keypad-toggle', '#avg-replace-player', '.avg-player-card .plus'];
            return {
              plot: rect(scene === 'statistics' ? '#plot' : '#avg-plot'),
              board: rect(scene === 'statistics' ? '#statistics-scene .board' : '.average-board'),
              controls: controls.map(rect),
              scrollWidth: document.documentElement.scrollWidth,
              scrollHeight: document.documentElement.scrollHeight,
              ballSize: rect(scene === 'statistics' ? '.ball[data-column="0"]' : '.avg-unit-ball').width,
              counts: [...document.querySelectorAll(scene === 'statistics' ? '.quantity output' : '.avg-column-label output')].map(n => Number(n.textContent))
            };
          }, scene);
          assert(data.scrollWidth <= width + 1, scene + ' no horizontal scrolling at ' + width);
          assert.deepEqual(data.counts, [2, 6, 4]);
          data.controls.forEach(r => {
            assert(r.width >= 43 && r.height >= 43, 'large touch targets');
            assert(r.x >= -.5 && r.right <= width + .5, 'controls within page');
          });
          if (width >= 1024) {
            assert(data.plot.width >= width * .8, 'plot fills screen width');
            assert(data.plot.height >= height * .55, 'plot receives most available height');
            assert(data.scrollHeight <= height + 1, scene + ' all classroom controls fit without scrolling at ' + width + ': ' + JSON.stringify(data));
            assert(data.controls.every(r => r.y >= 0 && r.bottom <= height), 'teacher and student controls visible together');
          }
          if (width >= 1280 && height >= 900) assert(data.ballSize >= 50, 'larger basketballs on large displays');
          metrics.push({ scene, viewport: width + 'x' + height, plot: Math.round(data.plot.width) + 'x' + Math.round(data.plot.height), basketball: Math.round(data.ballSize) });
          if ([1920, 1280, 1024, 768, 390].includes(width)) await screenshot('space-' + scene + '-' + width);
        }
      }
      await viewport(768, 1024, true);
      await click('#tab-statistics');
      const originalBalls = await evaluate(() => [...document.querySelectorAll('#ball-layer .ball')].map(n => ({ id: n.dataset.id, column: Number(n.dataset.column) })));
      for (const ball of originalBalls) await drag(ball.id, -2, false);
      await pause(300);
      await invariant(12);
      assert.deepEqual(await counts(), [0, 0, 0]);
      assert.equal(await evaluate(() => Number(document.querySelector('#storage-count').textContent)), 12);
      assert(await evaluate(() => document.querySelector('#plot').getBoundingClientRect().height >= 300));
      await screenshot('space-storage-tablet');
      for (const ball of originalBalls) await drag(ball.id, ball.column, false);
      await pause(300);
      await invariant(12);
      assert.deepEqual(await counts(), [2, 6, 4]);
      const touchBall = '.ball[data-id="' + originalBalls.find(n => n.column === 0).id + '"]';
      const from = await point(touchBall);
      const to = await target(2);
      const scroll = await evaluate(() => scrollY);
      await touch('touchStart', [{ ...from, id: 207 }]);
      await touch('touchMove', [{ ...to, id: 207 }]);
      await touch('touchEnd', []);
      await pause(300);
      assert.deepEqual(await counts(), [1, 6, 5]);
      assert.equal(await evaluate(() => scrollY), scroll);
      await invariant(12);
      console.log(JSON.stringify(metrics));
      assert.equal(errors.length, 0, JSON.stringify(errors));
      assert(requests.every(url => url.startsWith('file:') || url.startsWith('data:')));
      console.log('PASS: expanded plots, visible classroom controls, large touch targets, rapid storage/retrieval, touch transfer, responsive viewports and offline operation');
      return;
    }

    if (process.argv.includes('--classroom-update-only')) {
      const avgValues = () => evaluate(() => [...document.querySelectorAll('.avg-handle')].map(n => Number(n.getAttribute('aria-valuenow'))));
      const avgNames = () => evaluate(() => [...document.querySelectorAll('.avg-column-label > span:first-child')].map(n => n.textContent.replace(/：$/, '')));
      async function key(key, code, number) {
        await command('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: number });
        await command('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: number });
      }
      async function setAvgValues(next) {
        for (let i = 0; i < next.length; i++) {
          await evaluate(index => document.querySelectorAll('.avg-handle')[index].focus({ preventScroll: true }), i);
          await key('Home', 'Home', 36);
          for (let n = 0; n < next[i]; n++) await key('ArrowUp', 'ArrowUp', 38);
        }
      }
      async function avgCheck() {
        const data = await evaluate(() => {
          const plot = document.querySelector('#avg-plot').getBoundingClientRect();
          const badge = document.querySelector('#avg-mean-badge').getBoundingClientRect();
          return {
            values: [...document.querySelectorAll('.avg-handle')].map(n => Number(n.getAttribute('aria-valuenow'))),
            max: Number(document.querySelector('.avg-handle').getAttribute('aria-valuemax')),
            mean: document.querySelector('#avg-mean-value').textContent,
            percentage: parseFloat(document.querySelector('#avg-mean-line').style.bottom),
            pictograph: document.querySelector('#average-scene').classList.contains('is-pictograph'),
            columns: [...document.querySelectorAll('.avg-column')].map(column => ({
              balls: [...column.querySelectorAll('.avg-unit-ball')].map(ball => { const r = ball.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height }; }),
              hiddenBar: column.querySelector('.avg-bar').hidden
            })),
            labelTop: document.querySelector('#avg-labels').getBoundingClientRect().top,
            plot: { top: plot.top, bottom: plot.bottom, height: plot.height },
            badgeAtRight: Math.abs(badge.right - document.querySelector('.avg-graph').getBoundingClientRect().right) < .5,
            badgeTextFits: document.querySelector('#avg-mean-badge').scrollWidth <= document.querySelector('#avg-mean-badge').clientWidth + 1
          };
        });
        const mean = data.values.reduce((sum, n) => sum + n, 0) / 3;
        assert.equal(data.mean, String(Number(mean.toFixed(2))));
        assert(Math.abs(data.percentage - mean / data.max * 100) < .0001);
        assert(data.labelTop >= data.plot.bottom + 20);
        assert.equal(data.badgeAtRight, true);
        assert.equal(data.badgeTextFits, true);
        data.columns.forEach((column, i) => {
          assert.equal(column.hiddenBar, data.max <= 10);
          assert.equal(column.balls.length, data.max <= 10 ? data.values[i] : 0);
          column.balls.forEach((ball, row) => {
            const expected = data.plot.bottom - (row + 1) / data.max * data.plot.height;
            assert(Math.abs(ball.top - expected) < .12, 'average basketball top aligns with its integer value');
            assert(ball.top >= data.plot.top - .1 && ball.bottom <= data.plot.bottom + .1);
            if (row > 0) assert(ball.bottom <= column.balls[row - 1].top + .1);
          });
        });
        return data;
      }
      async function statAlignment() {
        const result = await evaluate(() => {
          const lines = [...document.querySelectorAll('#grid-lines .grid-line')].map(n => n.getBoundingClientRect().bottom);
          return [0, 1, 2].every(column => [...document.querySelectorAll('.ball[data-column="' + column + '"]')].map(n => n.getBoundingClientRect()).sort((a, b) => b.top - a.top).every((ball, row) => Math.abs(ball.top - lines[row + 1]) < .12));
        });
        assert.equal(result, true, 'statistics uses top-of-ball alignment');
      }
      assert.equal(await evaluate(() => document.querySelectorAll('#statistics-scene .counter-button').length), 0);
      await statAlignment();
      await screenshot('update-statistics-1280');
      const id = await evaluate(() => document.querySelector('.ball[data-column="0"]').dataset.id);
      await drag(id, 2);
      assert.deepEqual(await counts(), [1, 6, 5]);
      await statAlignment();
      await drag(id, 0);
      assert.deepEqual(await counts(), [2, 6, 4]);
      assert.equal(await evaluate(id => document.querySelector('[data-id="' + id + '"]').classList.contains('moved'), id), false);
      await drag(id, -2);
      await invariant(12);
      await drag(id, 0);
      const pool = await evaluate(() => [...document.querySelectorAll('.ball[data-column="1"]')].slice(0, 4).concat([...document.querySelectorAll('.ball[data-column="2"]')].slice(0, 2)).map(n => n.dataset.id));
      for (const ball of pool) await drag(ball, -2);
      assert.deepEqual(await counts(), [2, 2, 2]);
      for (let i = 0; i < pool.length; i++) await drag(pool[i], [0, 0, 2, 2, 1, 1][i]);
      assert.deepEqual(await counts(), [4, 4, 4]);
      assert.equal(await evaluate(() => document.querySelectorAll('.ball.moved').length), 0);
      await invariant(12);
      await statAlignment();
      await click('#toggle-counts');
      assert.deepEqual(await evaluate(() => [...document.querySelectorAll('.quantity output')].map(n => n.textContent)), ['?', '?', '?']);
      await click('#toggle-counts');
      await click('#clear');
      await click('#cancel-clear');
      await invariant(12);
      await click('#clear');
      await click('#confirm-clear');
      await invariant(0);
      await click('#reset');
      await pause(260);
      await invariant(12);
      await statAlignment();
      console.log('PASS: statistics +/- removed; top alignment, transfers, storage, equal redistribution, hide, clear and reset');

      await click('#tab-average');
      assert.equal(await evaluate(() => document.querySelectorAll('#average-scene .counter-button').length), 6);
      assert.deepEqual(await avgValues(), [2, 6, 4]);
      await avgCheck();
      await click('.avg-player-card:first-child .plus');
      assert.deepEqual(await avgValues(), [3, 6, 4]);
      assert.equal((await avgCheck()).mean, '4.33');
      await click('.avg-player-card:first-child .counter-button:not(.plus)');
      await click('#avg-replace-player');
      assert.deepEqual(await avgValues(), [2, 6, 8]);
      assert.deepEqual(await avgNames(), ['队员1', '队员2', '队员4']);
      assert.equal((await avgCheck()).mean, '5.33');
      assert((await evaluate(() => document.querySelectorAll('.avg-handle')[2].getAttribute('aria-label'))).includes('队员4'));
      await click('#avg-replace-player');
      assert.deepEqual(await avgValues(), [2, 6, 10]);
      assert.deepEqual(await avgNames(), ['队员1', '队员2', '队员5']);
      assert.equal((await avgCheck()).mean, '6');
      await click('.avg-player-card:nth-child(3) .plus');
      assert.deepEqual(await avgValues(), [2, 6, 10]);
      await click('.avg-player-card:nth-child(3) .counter-button:not(.plus)');
      assert.deepEqual(await avgValues(), [2, 6, 9]);
      await click('.avg-player-card:nth-child(3) .plus');
      await avgCheck();
      await screenshot('update-player5-1280');
      await click('#avg-replace-player');
      assert.deepEqual(await avgValues(), [2, 6, 4]);
      assert.deepEqual(await avgNames(), ['队员1', '队员2', '队员3']);
      await setAvgValues([1, 2, 0]);
      await evaluate(() => { document.querySelector('#avg-max').value = '2'; document.querySelector('#avg-scale-form').requestSubmit(); });
      await click('#avg-replace-player');
      assert.deepEqual(await avgValues(), [1, 2, 8]);
      assert.equal((await avgCheck()).max, 10, 'replacement expands insufficient axis without truncating data');
      await click('#avg-replace-player');
      assert.deepEqual(await avgValues(), [1, 2, 10]);
      await click('#avg-reset');
      assert.deepEqual(await avgNames(), ['队员1', '队员2', '队员3']);
      assert.deepEqual(await avgValues(), [2, 6, 4]);
      await evaluate(() => document.querySelector('.avg-handle').focus({ preventScroll: true }));
      await key('Home', 'Home', 36);
      assert.equal(await evaluate(() => document.querySelector('.avg-player-card .counter-button:not(.plus)').disabled), true);
      await click('.avg-player-card .plus');
      assert.equal((await avgValues())[0], 1);
      await click('#avg-reset');
      for (let i = 0; i < 18; i++) await click('#avg-replace-player');
      assert.deepEqual(await avgNames(), ['队员1', '队员2', '队员3']);
      assert.deepEqual(await avgValues(), [2, 6, 4]);
      await avgCheck();
      console.log('PASS: average +/- sync, 3→4(8)→5(10) cycle, current names/ARIA, expanded axis, limits, reset and rapid switching');

      await setAvgValues([1, 2, 4]);
      assert.equal((await avgCheck()).mean, '2.33');
      await evaluate(() => { document.querySelector('#avg-max').value = '100'; document.querySelector('#avg-scale-form').requestSubmit(); });
      for (let i = 0; i < 3; i++) {
        await evaluate(index => document.querySelectorAll('.avg-handle')[index].focus({ preventScroll: true }), i);
        await key('Home', 'Home', 36);
        for (let n = 0; n < [2, 4, 6][i]; n++) await key('PageUp', 'PageUp', 33);
      }
      assert.deepEqual(await avgValues(), [20, 40, 60]);
      assert.equal((await avgCheck()).mean, '40');
      await evaluate(() => { document.querySelector('#avg-max').value = '10000'; document.querySelector('#avg-scale-form').requestSubmit(); });
      for (let i = 0; i < 3; i++) {
        await evaluate(index => document.querySelectorAll('.avg-handle')[index].focus({ preventScroll: true }), i);
        await key('Home', 'Home', 36);
        for (let n = 0; n < [1, 2, 5][i]; n++) await key('PageUp', 'PageUp', 33);
        if (i === 2) { await key('ArrowUp', 'ArrowUp', 38); await key('ArrowUp', 'ArrowUp', 38); }
      }
      assert.equal((await avgCheck()).mean, '2667.33');
      await click('#avg-reset');
      console.log('PASS: unrounded fractional mean, high-axis bar mode and large mean labels remain correct');

      for (const [width, height] of [[1920, 1080], [1024, 768], [390, 844], [320, 740]]) {
        await viewport(width, height, width < 1500);
        await avgCheck();
        assert(await evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert(await evaluate(() => {
          const cards = [...document.querySelectorAll('.avg-player-card')].map(n => n.getBoundingClientRect());
          return cards.every((c, i) => !i || c.left >= cards[i - 1].right - .5);
        }));
        await screenshot('update-average-' + width);
      }
      async function tap(selector) {
        await evaluate(s => document.querySelector(s).scrollIntoView({ block: 'nearest' }), selector);
        const p = await point(selector);
        await touch('touchStart', [{ ...p, id: 102 }]);
        await touch('touchEnd', []);
        await pause(50);
      }
      await viewport(1024, 768, true);
      await tap('#avg-replace-player');
      assert.deepEqual(await avgValues(), [2, 6, 8]);
      await tap('#avg-replace-player');
      assert.deepEqual(await avgValues(), [2, 6, 10]);
      await tap('.avg-player-card:nth-child(3) .counter-button:not(.plus)');
      assert.deepEqual(await avgValues(), [2, 6, 9]);
      await avgCheck();
      await tap('#avg-reset');
      const start = await point('.avg-column:first-child .is-top-ball');
      const chartHeight = await evaluate(() => document.querySelector('#avg-plot').getBoundingClientRect().height);
      const scroll = await evaluate(() => scrollY);
      await touch('touchStart', [{ ...start, id: 103 }]);
      await touch('touchMove', [{ x: start.x, y: start.y - chartHeight * .3, id: 103 }]);
      await evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal((await avgValues())[0], 5);
      await avgCheck();
      await touch('touchEnd', []);
      assert.equal(await evaluate(() => scrollY), scroll);
      await tap('#avg-reset');
      await tap('#tab-statistics');
      assert.deepEqual(await counts(), [2, 6, 4]);
      await invariant(12);
      assert.equal(errors.length, 0);
      assert(requests.every(url => url.startsWith('file:') || url.startsWith('data:')));
      console.log('PASS: responsive desktop/tablet/phone cards, touch +/- and replacement, live basketball/mean updates, independent scenes and offline use');
      return;
    }

    if (process.argv.includes('--average-layout-only')) {
      const avgValues = () => evaluate(() => [...document.querySelectorAll('.avg-handle')].map(node => Number(node.getAttribute('aria-valuenow'))));
      async function key(key, code, number) {
        await command('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: number });
        await command('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: number });
      }
      async function scale(max) {
        await evaluate(value => {
          document.querySelector('#avg-max').value = value;
          document.querySelector('#avg-scale-form').requestSubmit();
        }, String(max));
      }
      async function setValues(next) {
        for (let i = 0; i < next.length; i++) {
          await evaluate(index => document.querySelectorAll('.avg-handle')[index].focus({ preventScroll: true }), i);
          await key('Home', 'Home', 36);
          for (let n = 0; n < next[i]; n++) await key('ArrowUp', 'ArrowUp', 38);
        }
      }
      async function labelIsClear() {
        const result = await evaluate(() => {
          const badge = document.querySelector('#avg-mean-badge');
          const b = badge.getBoundingClientRect();
          const plot = document.querySelector('#avg-plot').getBoundingClientRect();
          const overlaps = rect => rect.width > 0 && rect.height > 0 && Math.min(b.right, rect.right) - Math.max(b.left, rect.left) > .5 && Math.min(b.bottom, rect.bottom) - Math.max(b.top, rect.top) > .5;
          const counts = [...document.querySelectorAll('.avg-column-label')].flatMap(label => {
            const range = document.createRange();
            range.selectNodeContents(label);
            return [...range.getClientRects()];
          });
          const data = [...document.querySelectorAll('.avg-bar:not([hidden]), .avg-unit-ball, .avg-handle svg')].filter(node => getComputedStyle(node).display !== 'none').map(node => node.getBoundingClientRect());
          const range = document.createRange();
          range.selectNodeContents(badge);
          return {
            overlapCounts: counts.some(overlaps), overlapData: data.some(overlaps),
            textInside: [...range.getClientRects()].every(rect => rect.left >= b.left - .5 && rect.right <= b.right + .5 && rect.top >= b.top - .5 && rect.bottom <= b.bottom + .5),
            onScreen: b.left >= 0 && b.right <= innerWidth + .5,
            insidePlotVertically: b.top >= plot.top - .1 && b.bottom <= plot.bottom + .1,
            labelsBelowAxis: document.querySelector('#avg-labels').getBoundingClientRect().top >= plot.bottom + 20,
            badgeAtRightEdge: Math.abs(b.right - document.querySelector('.avg-graph').getBoundingClientRect().right) < .5,
            mean: document.querySelector('#avg-mean-value').textContent,
            values: [...document.querySelectorAll('.avg-handle')].map(node => Number(node.getAttribute('aria-valuenow'))),
            max: Number(document.querySelector('.avg-handle').getAttribute('aria-valuemax')),
            percent: parseFloat(document.querySelector('#avg-mean-line').style.bottom)
          };
        });
        assert.equal(result.overlapCounts, false, 'floating average label does not cover quantities');
        assert.equal(result.overlapData, false, 'floating average label does not cover balls or bars');
        assert.equal(result.textInside, true);
        assert.equal(result.onScreen, true);
        assert.equal(result.labelsBelowAxis, true, 'player quantities remain below horizontal axis');
        assert.equal(result.badgeAtRightEdge, true, 'mean badge stays at far right');
        const mean = result.values.reduce((sum, value) => sum + value, 0) / result.values.length;
        assert.equal(result.mean, String(Number(mean.toFixed(2))));
        assert(Math.abs(result.percent - mean / result.max * 100) < .0001);
        return result;
      }

      for (const [width, height] of [[1920, 1080], [1280, 900], [1024, 768], [768, 1024], [390, 844]]) {
        await viewport(width, height, width < 1500);
        await click('#tab-statistics');
        const reference = await evaluate(() => {
          const r = document.querySelector('#plot').getBoundingClientRect();
          return { width: r.width, height: r.height };
        });
        assert.equal(await evaluate(() => document.querySelectorAll('#player-controls .counter-button').length), 6);
        await click('#tab-average');
        await pause(80);
        assert.equal(await evaluate(() => document.querySelectorAll('#average-scene .counter-button, #average-scene .avg-key').length), 0, 'requested buttons and legend removed');
        const size = await evaluate(() => {
          const r = document.querySelector('#avg-plot').getBoundingClientRect();
          return { width: r.width, height: r.height, overflow: document.documentElement.scrollWidth > innerWidth };
        });
        assert(Math.abs(size.height - reference.height) < .1, 'both scenes use the same chart height');
        if (width > 960) assert(size.width >= reference.width * .89 && size.width <= reference.width + 1, 'average chart width matches statistics closely');
        assert.equal(size.overflow, false);
        await labelIsClear();
        await screenshot('average-layout-' + width);
      }
      await viewport(1280, 900);
      await scale(10);
      await setValues([10, 10, 10]);
      const top = await labelIsClear();
      assert.equal(top.insidePlotVertically, true, 'mean at axis maximum stays clear of quantities');
      await screenshot('average-layout-pictograph');
      await setValues([0, 0, 0]);
      const bottom = await labelIsClear();
      assert.equal(bottom.insidePlotVertically, true);
      await scale(100);
      await setValues([20, 40, 60]);
      assert.equal((await labelIsClear()).mean, '40');
      await screenshot('average-layout-bars');
      await scale(10000);
      for (let i = 0; i < 3; i++) {
        await evaluate(index => document.querySelectorAll('.avg-handle')[index].focus({ preventScroll: true }), i);
        await key('Home', 'Home', 36);
        for (let n = 0; n < [1, 2, 5][i]; n++) await key('PageUp', 'PageUp', 33);
        if (i === 2) { await key('ArrowUp', 'ArrowUp', 38); await key('ArrowUp', 'ArrowUp', 38); }
      }
      assert.equal((await labelIsClear()).mean, '2667.33');
      await screenshot('average-layout-large-value');
      await click('#avg-reset');
      assert.deepEqual(await avgValues(), await evaluate(() => AVERAGE_CONFIG.initial.slice()));
      await labelIsClear();
      await click('#tab-statistics');
      await invariant(12);
      assert.equal(errors.length, 0);
      console.log('PASS: quantities below axis; mean badge at far right without covering data; wide chart, zero/maximum/large values, reset and original controls preserved');
      return;
    }

    if (process.argv.includes('--pictograph-only')) {
      await click('#tab-average');
      const defaults = await evaluate(() => ({ initial: AVERAGE_CONFIG.initial.slice(), max: AVERAGE_CONFIG.max }));
      const values = () => evaluate(() => [...document.querySelectorAll('.avg-handle')].map(n => Number(n.getAttribute('aria-valuenow'))));
      async function key(key, code, number) {
        await command('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: number });
        await command('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: number });
      }
      async function setValues(next) {
        for (let i = 0; i < next.length; i++) {
          await evaluate(index => document.querySelectorAll('.avg-handle')[index].focus({ preventScroll: true }), i);
          await key('Home', 'Home', 36);
          for (let j = 0; j < next[i]; j++) await key('ArrowUp', 'ArrowUp', 38);
        }
      }
      async function scale(max) {
        await evaluate(value => {
          document.querySelector('#avg-max').value = value;
          document.querySelector('#avg-scale-form').requestSubmit();
        }, String(max));
      }
      async function check(max) {
        const result = await evaluate(() => {
          const plot = document.querySelector('#avg-plot').getBoundingClientRect();
          return {
            pictograph: document.querySelector('#average-scene').classList.contains('is-pictograph'),
            values: [...document.querySelectorAll('.avg-handle')].map(n => Number(n.getAttribute('aria-valuenow'))),
            max: Number(document.querySelector('.avg-handle').getAttribute('aria-valuemax')),
            mean: document.querySelector('#avg-mean-value').textContent,
            percent: parseFloat(document.querySelector('#avg-mean-line').style.bottom),
            columns: [...document.querySelectorAll('.avg-column')].map(column => {
              const c = column.getBoundingClientRect();
              const balls = [...column.querySelectorAll('.avg-unit-ball')].map(ball => {
                const b = ball.getBoundingClientRect();
                return { x: b.x, y: b.y, width: b.width, height: b.height };
              });
              const handle = column.querySelector('.avg-handle').getBoundingClientRect();
              return {
                balls, hiddenLayer: column.querySelector('.avg-unit-balls').hidden, hiddenBar: column.querySelector('.avg-bar').hidden,
                column: { left: c.left, right: c.right },
                handle: { top: handle.top, bottom: handle.bottom, left: handle.left, right: handle.right }
              };
            }),
            plot: { top: plot.top, bottom: plot.bottom },
            dragging: document.body.classList.contains('is-average-dragging')
          };
        });
        assert.equal(result.max, max);
        assert.equal(result.pictograph, max <= 10);
        const mean = result.values.reduce((a, b) => a + b, 0) / result.values.length;
        assert.equal(result.mean, String(Number(mean.toFixed(2))));
        assert(Math.abs(result.percent - mean / max * 100) < .0001);
        result.columns.forEach((column, i) => {
          assert.equal(column.hiddenBar, max <= 10);
          assert.equal(column.hiddenLayer, max > 10);
          assert.equal(column.balls.length, max <= 10 ? result.values[i] : 0);
          assert(column.handle.top >= result.plot.top - .1 && column.handle.bottom <= result.plot.bottom + .1);
          assert(column.handle.left >= column.column.left - .1 && column.handle.right <= column.column.right + .1);
          column.balls.forEach((ball, row) => {
            assert(ball.y >= result.plot.top - .1 && ball.y + ball.height <= result.plot.bottom + .1, 'each basketball stays inside plot');
            assert(ball.x >= column.column.left - .1 && ball.x + ball.width <= column.column.right + .1);
            if (row > 0) assert(ball.y + ball.height <= column.balls[row - 1].y + .1, 'basketballs do not overlap');
          });
        });
        return result;
      }
      await pause(100);
      assert.deepEqual(await values(), defaults.initial);
      await check(defaults.max);
      await scale(10);
      await check(10);
      await screenshot('pictograph-initial');
      await setValues([0, 6, 10]);
      await check(10);
      await screenshot('pictograph-full-10');
      const before = await values();
      await scale(11);
      await check(11);
      assert.deepEqual(await values(), before);
      await scale(100);
      await check(100);
      assert.deepEqual(await values(), before);
      await scale(10);
      await check(10);
      assert.deepEqual(await values(), before);
      await scale(9);
      assert.equal(await evaluate(() => document.querySelector('#avg-scale-error').textContent), '纵坐标上限不能小于现有投篮数量');
      await check(10);
      console.log('PASS: threshold 10/11, exact icon counts, zero/full columns, no overlap, high-axis bars and scale changes preserve data');

      await setValues([1, 2, 4]);
      await check(10);
      assert.equal(await evaluate(() => document.querySelector('#avg-mean-value').textContent), '2.33');
      await scale(4);
      await check(4);
      await scale(10);
      let a = await point('.avg-column:first-child .avg-unit-ball.is-top-ball');
      let height = await evaluate(() => document.querySelector('#avg-plot').getBoundingClientRect().height);
      await mouse('mouseMoved', a);
      await mouse('mousePressed', a, { button: 'left', clickCount: 1 });
      for (const delta of [3, 8, 9, -3]) {
        await mouse('mouseMoved', { x: a.x, y: a.y - delta / 10 * height }, { button: 'left', buttons: 1 });
        assert.equal((await values())[0], Math.max(0, Math.min(10, 1 + delta)));
        await check(10);
      }
      await mouse('mouseReleased', { x: a.x, y: a.y + .3 * height }, { button: 'left', clickCount: 1 });
      assert.equal((await values())[0], 0);
      await evaluate(() => document.querySelector('.avg-handle').focus({ preventScroll: true }));
      await key('ArrowUp', 'ArrowUp', 38);
      assert.equal((await values())[0], 1);
      await check(10);
      console.log('PASS: mouse-held updates synchronize individual balls and exact fractional mean, keyboard adjustment remains active');

      await viewport(1024, 768, true);
      a = await point('.avg-handle[data-index="1"]');
      height = await evaluate(() => document.querySelector('#avg-plot').getBoundingClientRect().height);
      const scrollBefore = await evaluate(() => scrollY);
      await touch('touchStart', [{ ...a, id: 91 }]);
      await touch('touchMove', [{ x: a.x, y: a.y - height * .8, id: 91 }]);
      await evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal((await values())[1], 10);
      await check(10);
      assert.equal(await evaluate(() => scrollY), scrollBefore);
      await touch('touchEnd', []);
      await setValues([10, 10, 10]);
      for (const [width, height] of [[1024, 768], [390, 844], [320, 740], [1920, 1080]]) {
        await viewport(width, height, width < 1500);
        await check(10);
        await screenshot('pictograph-10-' + width);
      }
      await setValues([0, 1, 1]);
      await scale(1);
      await check(1);
      await scale(10);
      await click('#avg-reset');
      assert.deepEqual(await values(), defaults.initial);
      await check(defaults.max);
      await click('#tab-statistics');
      await invariant(12);
      assert.equal(errors.length, 0);
      assert(requests.every(url => url.startsWith('file:') || url.startsWith('data:')));
      console.log('PASS: touch, viewport resizing, 30-icon capacity, lower limit 1, reset, original scene, offline and no runtime errors');
      return;
    }

    if (process.argv.includes('--keypad-only')) {
      const axis = () => evaluate(() => Number(document.querySelector('.avg-handle').getAttribute('aria-valuemax')));
      const field = () => evaluate(() => document.querySelector('#avg-max').value);
      const opened = () => evaluate(() => !document.querySelector('#avg-keypad').hidden);
      const snapshot = () => evaluate(() => ({ values: [...document.querySelectorAll('.avg-handle')].map(n => Number(n.getAttribute('aria-valuenow'))), mean: document.querySelector('#avg-mean-value').textContent }));
      async function digit(value) { await click('.avg-keypad-key[data-digit="' + value + '"]'); }
      async function enter() {
        await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
        await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      }
      async function hardware(value) {
        await evaluate(() => {
          const node = document.querySelector('#avg-max');
          node.focus({ preventScroll: true });
          node.select();
        });
        await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 });
        await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 });
        await command('Input.insertText', { text: value });
      }
      async function onScreen() {
        assert(await evaluate(() => {
          const r = document.querySelector('#avg-keypad').getBoundingClientRect();
          return r.left >= 0 && r.right <= innerWidth + .5 && r.top >= 0 && r.bottom <= innerHeight + .5;
        }), 'keypad stays inside viewport');
      }

      await click('#tab-average');
      const data = await snapshot();
      const initialAxis = await axis();
      await click('#avg-max');
      assert(await opened(), 'input click opens keypad');
      assert.equal(await evaluate(() => document.querySelector('#avg-keypad-toggle').getAttribute('aria-expanded')), 'true');
      await onScreen();
      await screenshot('keypad-desktop');
      await digit(2);
      assert.equal(await field(), '2', 'first digit replaces initial value');
      await digit(0);
      await digit(0);
      assert.equal(await field(), '200');
      assert.equal(await axis(), initialAxis, 'draft does not alter axis');
      await click('#avg-keypad-backspace');
      assert.equal(await field(), '20');
      await digit(0);
      await click('#avg-keypad-confirm');
      assert.equal(await axis(), 200);
      assert.equal(await opened(), false);
      assert.deepEqual(await snapshot(), data, 'keypad scale change preserves quantities and mean');
      console.log('PASS: open by input, digit replacement, append, backspace, confirm and data preservation');

      await click('#avg-keypad-toggle');
      await click('#avg-keypad-clear');
      await click('#avg-keypad-confirm');
      assert.equal(await opened(), true);
      assert.equal(await axis(), 200);
      assert(await evaluate(() => document.querySelector('#avg-keypad-error').textContent.includes('正整数')));
      await digit(1);
      await click('#avg-keypad-confirm');
      assert.equal(await axis(), 200);
      assert.equal(await opened(), true);
      assert.equal(await evaluate(() => document.querySelector('#avg-keypad-error').textContent), '纵坐标上限不能小于现有投篮数量');
      await click('#avg-keypad-cancel');
      assert.equal(await field(), '200');
      assert.equal(await opened(), false);
      await click('#avg-keypad-toggle');
      await digit(3);
      await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      assert.equal(await opened(), false);
      assert.equal(await field(), '200');
      await click('#avg-keypad-toggle');
      await digit(4);
      await click('#avg-labels');
      assert.equal(await opened(), false);
      assert.equal(await field(), '200');
      console.log('PASS: invalid and too-low maxima rejected; cancel, Escape and outside click discard drafts');

      // 浮层打开或关闭时，实体键盘均可正常输入，并用回车确认。
      await hardware('300');
      assert.equal(await field(), '300');
      assert.equal(await opened(), false);
      await enter();
      assert.equal(await axis(), 300);
      await click('#avg-max');
      await hardware('400');
      await enter();
      assert.equal(await axis(), 400);
      assert.equal(await opened(), false);
      assert.deepEqual(await snapshot(), data);
      await click('#avg-keypad-toggle');
      await digit(5);
      await digit(0);
      await digit(0);
      await click('#avg-scale-form > button[type="submit"]');
      assert.equal(await axis(), 500);
      assert.equal(await opened(), false);
      console.log('PASS: physical keyboard input with and without popup, Enter and existing Apply button');

      await viewport(1024, 768, true);
      async function tap(selector) {
        await evaluate(s => document.querySelector(s).scrollIntoView({ block: 'nearest' }), selector);
        const p = await point(selector);
        await touch('touchStart', [{ ...p, id: 71 }]);
        await touch('touchEnd', []);
        await pause(40);
      }
      await tap('#avg-keypad-toggle');
      assert(await opened());
      await onScreen();
      await tap('.avg-keypad-key[data-digit="6"]');
      await tap('.avg-keypad-key[data-digit="0"]');
      await tap('.avg-keypad-key[data-digit="0"]');
      await tap('#avg-keypad-confirm');
      assert.equal(await axis(), 600);
      assert.deepEqual(await snapshot(), data);
      await viewport(390, 844, true);
      await tap('#avg-keypad-toggle');
      assert(await opened());
      await onScreen();
      await screenshot('keypad-phone');
      await tap('#avg-keypad-cancel');
      await tap('#avg-keypad-toggle');
      await tap('.avg-keypad-key[data-digit="7"]');
      await tap('#tab-statistics');
      assert.equal(await opened(), false);
      assert.deepEqual(await counts(), [2, 6, 4]);
      await tap('#tab-average');
      assert.equal(await axis(), 600);
      assert.equal(await field(), '600');
      assert.deepEqual(await snapshot(), data);
      await invariant(12);
      assert.equal(errors.length, 0);
      assert(requests.every(url => url.startsWith('file:') || url.startsWith('data:')));
      console.log('PASS: touch keypad, phone viewport fit, scene switching and fully offline operation');
      return;
    }

    if (process.argv.includes('--mean-label-only')) {
      await click('#tab-average');
      assert.equal(await evaluate(() => document.querySelector('#avg-equation')), null, 'calculation process removed');
      async function key(key, code, number) {
        await command('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: number });
        await command('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: number });
      }
      async function setLargeCounts(max) {
        await evaluate(value => {
          document.querySelector('#avg-max').value = value;
          document.querySelector('#avg-scale-form').requestSubmit();
        }, String(max));
        for (let i = 0; i < 3; i++) {
          await evaluate(index => document.querySelectorAll('.avg-handle')[index].focus({ preventScroll: true }), i);
          await key('Home', 'Home', 36);
          for (let count = 0; count < [1, 2, 5][i]; count++) await key('PageUp', 'PageUp', 33);
          if (i === 2) { await key('ArrowUp', 'ArrowUp', 38); await key('ArrowUp', 'ArrowUp', 38); }
        }
      }
      async function checkBadge() {
        const result = await evaluate(() => {
          const badge = document.querySelector('#avg-mean-badge');
          const r = badge.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(badge);
          const boxes = [...range.getClientRects()];
          const valueRange = document.createRange();
          valueRange.selectNodeContents(document.querySelector('#avg-mean-value'));
          return {
            overflow: badge.scrollWidth > badge.clientWidth + 1,
            inside: boxes.every(b => b.left >= r.left - .5 && b.right <= r.right + .5 && b.top >= r.top - .5 && b.bottom <= r.bottom + .5),
            mean: document.querySelector('#avg-mean-value').textContent,
            numbers: [...document.querySelectorAll('.avg-handle')].map(n => Number(n.getAttribute('aria-valuenow'))),
            withinPage: r.left >= 0 && r.right <= innerWidth + .5,
            columnTextFits: [...document.querySelectorAll('.avg-column-label')].every(label => {
              const bounds = label.getBoundingClientRect();
              const text = document.createRange();
              text.selectNodeContents(label);
              return [...text.getClientRects()].every(fragment => fragment.left >= bounds.left - .5 && fragment.right <= bounds.right + .5);
            }),
            axisMeanFitsPage: document.querySelector('#avg-axis-mean').getBoundingClientRect().left >= -.5,
            numberLines: valueRange.getClientRects().length,
            numberFontSize: parseFloat(getComputedStyle(document.querySelector('#avg-mean-value')).fontSize),
            noteWidth: parseFloat(getComputedStyle(document.querySelector('#average-scene')).getPropertyValue('--avg-note-width')),
            expectedNoteWidth: innerWidth > 960 ? 0 : innerWidth > 760 ? 96 : innerWidth > 480 ? 82 : 64,
            formulaGone: !document.querySelector('#avg-equation')
          };
        });
        assert.equal(result.overflow, false, 'mean badge has no horizontal overflow');
        assert.equal(result.inside, true, 'all mean text fragments fit inside red frame');
        assert.equal(result.withinPage, true);
        assert.equal(result.columnTextFits, true, 'large quantities stay within their own columns');
        assert.equal(result.axisMeanFitsPage, true, 'axis mean remains on screen');
        assert.equal(result.numberLines, 1, 'mean number stays on one line');
        assert(result.numberFontSize >= 8, 'tested large values retain a readable font');
        assert.equal(result.noteWidth, result.expectedNoteWidth, 'original compact gutter preserves chart width');
        assert.equal(result.formulaGone, true);
        assert.equal(result.mean, String(Number((result.numbers.reduce((sum, value) => sum + value, 0) / 3).toFixed(2))));
        return result;
      }
      await setLargeCounts(10000);
      assert.equal((await checkBadge()).mean, '2667.33');
      await screenshot('mean-label-10000-desktop');
      await setLargeCounts(1000000);
      assert.equal((await checkBadge()).mean, '266667.33');
      await screenshot('mean-label-million-desktop');
      for (const [width, height] of [[1024, 768], [390, 844], [320, 740]]) {
        await viewport(width, height, true);
        await checkBadge();
        await screenshot('mean-label-million-' + width);
      }
      await viewport(1280, 900);
      await click('#avg-reset');
      const expectedResetMean = await evaluate(() => String(Number((AVERAGE_CONFIG.initial.reduce((a, b) => a + b, 0) / AVERAGE_CONFIG.initial.length).toFixed(2))));
      assert.equal((await checkBadge()).mean, expectedResetMean);
      await click('#tab-statistics');
      await invariant(12);
      assert.equal(errors.length, 0);
      console.log('PASS: no calculation formula, 2667.33 and 266667.33 fit red frame on desktop/tablet/phone, reset and original scene preserved');
      return;
    }

    if (process.argv.includes('--average-only')) {
      const avgValues = () => evaluate(() => [...document.querySelectorAll('.avg-handle')].map(n => Number(n.getAttribute('aria-valuenow'))));
      async function avgInvariant(expectedMax) {
        const state = await evaluate(() => {
          const plot = document.querySelector('#avg-plot').getBoundingClientRect();
          const line = document.querySelector('#avg-mean-line').getBoundingClientRect();
          return {
            values: [...document.querySelectorAll('.avg-handle')].map(n => Number(n.getAttribute('aria-valuenow'))),
            max: Number(document.querySelector('.avg-handle').getAttribute('aria-valuemax')),
            meanText: document.querySelector('#avg-mean-value').textContent,
            axisText: document.querySelector('#avg-axis-mean').textContent,
            linePercent: parseFloat(document.querySelector('#avg-mean-line').style.bottom),
            lineY: line.top, plot: { top: plot.top, bottom: plot.bottom, height: plot.height },
            bars: [...document.querySelectorAll('.avg-bar')].map(n => n.getBoundingClientRect().height),
            handles: [...document.querySelectorAll('.avg-handle')].map(n => { const r = n.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }),
            outputs: [...document.querySelectorAll('.avg-column-label output')].map(n => Number(n.textContent))
          };
        });
        const mean = state.values.reduce((sum, value) => sum + value, 0) / state.values.length;
        assert.equal(state.max, expectedMax);
        assert.equal(state.meanText, String(Number(mean.toFixed(2))));
        assert.equal(state.axisText, state.meanText);
        assert.deepEqual(state.outputs, state.values);
        // CSSOM 将百分比序列化到有限的小数位；容差远小于用 2.33 替代 7/3 的误差。
        assert(Math.abs(state.linePercent - mean / expectedMax * 100) < 1e-4, 'line uses unrounded mean: ' + state.linePercent + ' vs ' + mean / expectedMax * 100);
        assert(Math.abs(state.lineY - (state.plot.bottom - mean / expectedMax * state.plot.height)) < .1, 'line positioned accurately in pixels');
        state.values.forEach((value, index) => {
          assert(Number.isInteger(value) && value >= 0 && value <= expectedMax);
          assert(Math.abs(state.bars[index] - value / expectedMax * state.plot.height) < .1, 'bar proportional to quantity');
          assert(state.handles[index].top >= state.plot.top - .1 && state.handles[index].bottom <= state.plot.bottom + .1, 'whole handle remains within plot');
        });
        return state;
      }
      async function key(key, code, number) {
        await command('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: number });
        await command('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: number });
      }
      async function setAvgValues(values) {
        for (let i = 0; i < values.length; i++) {
          await evaluate(index => document.querySelectorAll('.avg-handle')[index].focus({ preventScroll: true }), i);
          await key('Home', 'Home', 36);
          for (let step = 0; step < values[i]; step++) await key('ArrowUp', 'ArrowUp', 38);
        }
      }
      async function scale(raw) {
        await evaluate(value => {
          const input = document.querySelector('#avg-max');
          input.value = value;
          document.querySelector('#avg-scale-form').requestSubmit();
        }, raw);
      }

      // 先修改原场景并留下暂存篮球，确认切换不会清除它们。
      const statisticsBall = await evaluate(() => document.querySelector('.ball[data-column="0"]').dataset.id);
      await drag(statisticsBall, -2);
      await click('#tab-average');
      assert(await evaluate(() => !document.querySelector('#average-scene').hidden && document.querySelector('#statistics-scene').hidden));
      assert.deepEqual(await avgValues(), [20, 40, 60]);
      assert.equal(await evaluate(() => document.querySelector('#avg-max').value), '100');
      assert.deepEqual(await evaluate(() => [...document.querySelectorAll('.avg-tick')].map(n => n.textContent)), ['0', '20', '40', '60', '80', '100']);
      await avgInvariant(100);
      await screenshot('average-initial');
      console.log('PASS: independent average scene starts at 20/40/60, default axis ticks, exact mean 40');

      await setAvgValues([1, 2, 4]);
      assert.deepEqual(await avgValues(), [1, 2, 4]);
      await avgInvariant(100);
      assert.equal(await evaluate(() => document.querySelector('#avg-mean-value').textContent), '2.33');
      const exact = await evaluate(() => parseFloat(document.querySelector('#avg-mean-line').style.bottom));
      assert(Math.abs(exact - 7 / 3) < 1e-5 && Math.abs(exact - 2.33) > .003, 'unrounded 7/3 percent under max 100');
      await screenshot('average-fraction');

      // 鼠标保持按住时逐段移动，未松手前就检查数值和虚线位置。
      const start = await point('.avg-handle[data-index="0"]');
      const plotHeight = await evaluate(() => document.querySelector('#avg-plot').getBoundingClientRect().height);
      await mouse('mouseMoved', start);
      await mouse('mousePressed', start, { button: 'left', clickCount: 1 });
      for (const delta of [12, 35, -5, 80]) {
        await mouse('mouseMoved', { x: start.x, y: start.y - delta / 100 * plotHeight }, { button: 'left', buttons: 1 });
        assert.equal((await avgValues())[0], Math.max(0, Math.min(100, 1 + delta)));
        await avgInvariant(100);
      }
      await mouse('mouseReleased', { x: start.x, y: start.y - .8 * plotHeight }, { button: 'left', clickCount: 1 });
      assert.deepEqual(await avgValues(), [81, 2, 4]);
      await scale('200');
      assert.deepEqual(await avgValues(), [81, 2, 4]);
      await avgInvariant(200);
      assert.deepEqual(await evaluate(() => [...document.querySelectorAll('.avg-tick')].map(n => n.textContent)), ['0', '40', '80', '120', '160', '200']);
      await scale('80');
      assert.equal(await evaluate(() => document.querySelector('#avg-scale-error').textContent), '纵坐标上限不能小于现有投篮数量');
      assert.deepEqual(await avgValues(), [81, 2, 4]);
      await avgInvariant(200);
      for (const invalid of ['', '0', '-5', '3.5', '1e30']) {
        await scale(invalid);
        assert.equal(await evaluate(() => document.querySelector('#avg-max').getAttribute('aria-invalid')), 'true');
        await avgInvariant(200);
      }
      await scale('81');
      assert(await evaluate(() => document.querySelector('#avg-scale-error').hidden));
      await avgInvariant(81);
      console.log('PASS: 1/2/4 shows 2.33 at exact 7/3; mouse-held updates; scale changes preserve data and reject invalid/low maxima');

      // 上下边界、按钮、取消操作以及重置。
      await evaluate(() => document.querySelector('.avg-handle').focus());
      await key('End', 'End', 35);
      await click('.avg-player-card .plus');
      assert.equal((await avgValues())[0], 81);
      await key('Home', 'Home', 36);
      // 加号按钮改变了焦点，因此重新聚焦滑块再测试 Home。
      await evaluate(() => document.querySelector('.avg-handle').focus());
      await key('Home', 'Home', 36);
      assert.equal((await avgValues())[0], 0);
      await click('.avg-player-card .counter-button:not(.plus)');
      assert.equal((await avgValues())[0], 0);
      await click('.avg-player-card .plus');
      assert.equal((await avgValues())[0], 1);
      await avgInvariant(81);
      await click('#avg-reset');
      assert.deepEqual(await avgValues(), [20, 40, 60]);
      await avgInvariant(100);
      await scale('200');
      await click('#tab-statistics');
      assert.deepEqual(await counts(), [1, 6, 4]);
      assert.equal(await evaluate(() => document.querySelector('#storage-count').textContent), '1');
      await invariant(12);
      await click('.player-card .plus');
      await pause(250);
      assert.deepEqual(await counts(), [2, 6, 4]);
      await click('#tab-average');
      assert.deepEqual(await avgValues(), [20, 40, 60]);
      await avgInvariant(200);
      await click('#avg-reset');
      console.log('PASS: bounds, plus/minus, reset and both scenes preserve independent state');

      await viewport(1024, 768, true);
      const touchStart = await point('.avg-handle[data-index="1"]');
      const touchHeight = await evaluate(() => document.querySelector('#avg-plot').getBoundingClientRect().height);
      const scrollBefore = await evaluate(() => scrollY);
      await touch('touchStart', [{ ...touchStart, id: 44 }]);
      for (const delta of [10, 25, -60, 80]) {
        await touch('touchMove', [{ x: touchStart.x, y: touchStart.y - delta / 100 * touchHeight, id: 44 }]);
        await evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.equal((await avgValues())[1], Math.max(0, Math.min(100, 40 + delta)));
        await avgInvariant(100);
        assert.equal(await evaluate(() => scrollY), scrollBefore);
      }
      await touch('touchEnd', []);
      assert.equal((await avgValues())[1], 100);
      await avgInvariant(100);
      const cancelStart = await point('.avg-handle[data-index="0"]');
      await touch('touchStart', [{ ...cancelStart, id: 45 }]);
      await touch('touchMove', [{ x: cancelStart.x, y: cancelStart.y - touchHeight * .3, id: 45 }]);
      await evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal((await avgValues())[0], 50);
      await touch('touchCancel', []);
      assert.equal((await avgValues())[0], 20);
      await avgInvariant(100);
      await screenshot('average-tablet');
      await viewport(390, 844, true);
      await screenshot('average-phone');
      await avgInvariant(100);
      assert(await evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await viewport(1920, 1080);
      await screenshot('average-classroom');
      await avgInvariant(100);
      assert(await evaluate(() => document.documentElement.scrollHeight <= innerHeight), 'average fits classroom screen');
      assert.equal(errors.length, 0, 'no runtime errors');
      assert(requests.every(url => url.startsWith('file:') || url.startsWith('data:')), 'fully offline');
      console.log('PASS: live touch updates, cancellation rollback, no scroll changes, responsive phone/tablet/classroom layouts and offline use');
      return;
    }

    if (process.argv.includes('--equalize-only')) {
      const moved = id => evaluate(ballId => document.querySelector('[data-id="' + ballId + '"]').classList.contains('moved'), id);
      const poolIds = () => evaluate(() => [...document.querySelectorAll('.ball[data-column="1"]')].slice(0, 4).concat([...document.querySelectorAll('.ball[data-column="2"]')].slice(0, 2)).map(n => n.dataset.id));
      const initialIds = await evaluate(() => [...document.querySelectorAll('.ball')].map(n => n.dataset.id).sort());

      // 没有先达到一样多时，普通的暂存后换列仍应显示红色阴影。
      const ordinary = await evaluate(() => document.querySelector('.ball[data-column="1"]').dataset.id);
      await drag(ordinary, -2);
      await drag(ordinary, 0);
      assert.equal(await moved(ordinary), true);
      await drag(ordinary, 1);
      assert.equal(await moved(ordinary), false);
      await invariant(12);

      const pool = await poolIds();
      for (const id of pool) await drag(id, -2);
      assert.deepEqual(await counts(), [2, 2, 2]);
      assert.equal(await evaluate(() => document.querySelector('#storage-count').textContent), '6');
      assert.equal(await evaluate(() => document.querySelectorAll('#storage-balls .moved').length), 6);
      await invariant(12);

      // 首次分回就打破数量相等，后续五个仍必须不带阴影，且全部放到非原队员列。
      for (let i = 0; i < pool.length; i++) {
        await drag(pool[i], [0, 0, 2, 2, 1, 1][i]);
        assert.equal(await moved(pool[i]), false, 'redistribution basketball has no shadow');
        await invariant(12);
      }
      assert.deepEqual(await counts(), [4, 4, 4]);
      assert.equal(await evaluate(() => document.querySelectorAll('.ball.moved').length), 0);
      assert.deepEqual(await evaluate(() => [...document.querySelectorAll('.ball')].map(n => n.dataset.id).sort()), initialIds);
      await screenshot('equal-distribution');

      // 本次分回后再普通换列，应恢复提示；回到最初所属队员仍会取消阴影。
      await drag(pool[0], 2);
      assert.equal(await moved(pool[0]), true);
      await drag(pool[0], 1);
      assert.equal(await moved(pool[0]), false);
      await click('#reset');
      await pause(260);
      assert.deepEqual(await counts(), [2, 6, 4]);
      const afterReset = await evaluate(() => document.querySelector('.ball[data-column="1"]').dataset.id);
      await drag(afterReset, -2);
      await drag(afterReset, 0);
      assert.equal(await moved(afterReset), true, 'reset clears redistribution eligibility');
      await click('#reset');
      await pause(260);
      console.log('PASS: 2/2/2 then 4/4/4 redistribution has no shadows; ordinary moves and reset retain original rules');

      // 相同规则在隐藏答案和触摸操作下也有效。
      await viewport(1024, 768, true);
      async function touchBall(id, destination) {
        const a = await point('.ball[data-id="' + id + '"]');
        const b = await target(destination);
        await touch('touchStart', [{ ...a, id: 25 }]);
        await touch('touchMove', [{ ...b, id: 25 }]);
        await touch('touchEnd', []);
        await pause(260);
      }
      const touchPool = await poolIds();
      await click('#toggle-counts');
      for (const id of touchPool) await touchBall(id, -2);
      for (let i = 0; i < touchPool.length; i++) {
        await touchBall(touchPool[i], [0, 0, 2, 2, 1, 1][i]);
        assert.equal(await moved(touchPool[i]), false);
      }
      await click('#toggle-counts');
      assert.deepEqual(await counts(), [4, 4, 4]);
      await invariant(12);
      await click('#reset');
      await pause(260);
      console.log('PASS: hidden-count tablet touch redistribution uses data rather than displayed answers');

      // 全部暂存使各列为零，也可以重新分配而不出现阴影。
      await viewport(1280, 900);
      const all = await evaluate(() => [...document.querySelectorAll('.ball')].map(n => n.dataset.id));
      for (const id of all) await drag(id, -2);
      assert.deepEqual(await counts(), [0, 0, 0]);
      for (let i = 0; i < all.length; i++) {
        await drag(all[i], i % 3);
        assert.equal(await moved(all[i]), false);
      }
      assert.deepEqual(await counts(), [4, 4, 4]);
      await invariant(12);
      await click('#clear');
      await click('#confirm-clear');
      await invariant(0);
      await click('.player-card:nth-child(1) .plus');
      await pause(260);
      const fresh = await evaluate(() => document.querySelector('.ball').dataset.id);
      await drag(fresh, 1);
      assert.equal(await moved(fresh), true, 'clear also clears redistribution exemptions');
      assert.equal(errors.length, 0);
      assert(requests.every(url => url.startsWith('file:') || url.startsWith('data:')));
      console.log('PASS: zero-count equality, identity/count conservation, clear lifecycle, no runtime errors, fully offline');
      return;
    }

    if (process.argv.includes('--layout-only')) {
      const id = await evaluate(() => {
        const node = document.querySelector('.ball[data-column="0"]');
        node.focus();
        return node.dataset.id;
      });
      await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
      await pause(260);
      assert.equal(await evaluate(() => document.querySelector('#storage-count').textContent), '1');
      assert.equal(await evaluate(() => document.activeElement.dataset.id), id);
      await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 });
      await pause(260);
      assert.deepEqual(await counts(), [2, 6, 4]);
      assert.equal(await evaluate(() => document.querySelectorAll('.ball.moved').length), 0);
      await drag(id, -2);
      const start = await point('.ball[data-id="' + id + '"]');
      await mouse('mouseMoved', start);
      await mouse('mousePressed', start, { button: 'left', clickCount: 1 });
      await mouse('mouseMoved', await target(0), { button: 'left', buttons: 1 });
      await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await mouse('mouseReleased', await target(0), { button: 'left', clickCount: 1 });
      await pause(260);
      assert.equal(await evaluate(() => document.querySelector('#storage-count').textContent), '1');
      await invariant(12);
      await drag(id, 0);
      for (const [width, height, mobile] of [[1024, 768, true], [390, 844, true], [1920, 1080, false]]) {
        await viewport(width, height, mobile);
        await screenshot('storage-final-' + width);
        await invariant(12);
        assert(await evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        if (width === 1920) assert(await evaluate(() => document.documentElement.scrollHeight <= innerHeight), 'fits classroom screen');
      }
      assert.equal(errors.length, 0);
      console.log('PASS: keyboard focus and return, storage cancellation, final responsive layouts including classroom screen');
      return;
    }

    // 暂存栏位于原图顶部；图表和暂存区往返移动始终保留同一篮球编号。
    assert(await evaluate(() => document.querySelector('.board-toolbar').contains(document.querySelector('#storage-panel'))));
    const storedId = await evaluate(() => document.querySelector('.ball[data-column="0"]').dataset.id);
    await drag(storedId, -2);
    assert.deepEqual(await counts(), [1, 6, 4]);
    assert.equal(await evaluate(() => document.querySelector('#storage-count').textContent), '1');
    assert.equal(await evaluate(id => document.querySelector('[data-id="' + id + '"]').parentElement.id, storedId), 'storage-balls');
    await invariant(12);
    await screenshot('storage-one');
    await drag(storedId, 0);
    assert.deepEqual(await counts(), [2, 6, 4]);
    assert.equal(await evaluate(id => document.querySelector('[data-id="' + id + '"]').classList.contains('moved'), storedId), false);
    await drag(storedId, -2);
    await drag(storedId, 2);
    assert.deepEqual(await counts(), [1, 6, 5]);
    assert.equal(await evaluate(id => document.querySelector('[data-id="' + id + '"]').classList.contains('moved'), storedId), true);
    await drag(storedId, -2);
    await drag(storedId, 0);
    assert.deepEqual(await counts(), [2, 6, 4]);
    assert.equal(await evaluate(id => document.querySelector('[data-id="' + id + '"]').classList.contains('moved'), storedId), false);
    await invariant(12);

    await click('.player-card:nth-child(2) .plus');
    await pause(260);
    await drag(storedId, -2);
    await drag(storedId, 1);
    assert.deepEqual(await counts(), [1, 7, 4]);
    assert.equal(await evaluate(() => document.querySelector('#storage-count').textContent), '1');
    await drag(storedId, -2);
    const invalidStorageDrop = await evaluate(() => {
      const r = document.querySelector('#plot').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.bottom + 15 };
    });
    await drag(storedId, invalidStorageDrop);
    assert.equal(await evaluate(() => document.querySelector('#storage-count').textContent), '1');
    await invariant(13);
    await drag(storedId, 0);
    await click('#reset');
    await pause(260);

    const allStored = await evaluate(() => [...document.querySelectorAll('.ball')].map(n => n.dataset.id));
    for (const id of allStored) await drag(id, -2);
    assert.deepEqual(await counts(), [0, 0, 0]);
    assert.equal(await evaluate(() => document.querySelector('#storage-count').textContent), '12');
    await invariant(12);
    await screenshot('storage-all');
    await click('#clear');
    assert(await evaluate(() => document.querySelector('#clear-dialog').open));
    await click('#cancel-clear');
    await invariant(12);
    await click('#toggle-counts');
    assert.equal(await evaluate(() => document.querySelector('#storage-count').textContent), '?');
    await click('#toggle-counts');
    await click('#clear');
    await click('#confirm-clear');
    await invariant(0);
    await click('#reset');
    await pause(260);
    assert.deepEqual(await counts(), [2, 6, 4]);
    assert.equal(await evaluate(() => document.querySelector('#storage-count').textContent), '0');
    console.log('PASS: top toolbar storage, round trips, return-home shadow, full-column/outside rejection, all-stored clear/reset/hide');

    const storageIds = await evaluate(() => [...document.querySelectorAll('.ball')].map(n => n.dataset.id).sort());
    for (let i = 0; i < 60; i++) {
      await drag(storageIds[i % storageIds.length], [0, -2, 1, -2, 2, -2][i % 6], false);
      await invariant(12, false);
    }
    await pause(280);
    await invariant(12);
    assert.deepEqual(await evaluate(() => [...document.querySelectorAll('.ball')].map(n => n.dataset.id).sort()), storageIds);
    await click('#reset');
    await pause(260);

    await viewport(1024, 768, true);
    const touchStorageId = await evaluate(() => document.querySelector('.ball[data-column="0"]').dataset.id);
    for (const destination of [-2, 2, -2, 0]) {
      const a = await point('.ball[data-id="' + touchStorageId + '"]');
      const b = await target(destination);
      const scrollPosition = await evaluate(() => scrollY);
      await touch('touchStart', [{ ...a, id: 10 }]);
      await touch('touchMove', [{ ...b, id: 10 }]);
      await touch('touchEnd', []);
      await pause(260);
      assert.equal(await evaluate(() => scrollY), scrollPosition);
      assert.equal(await evaluate(id => Number(document.querySelector('[data-id="' + id + '"]').dataset.column), touchStorageId), destination);
      await invariant(12);
    }
    assert.deepEqual(await counts(), [2, 6, 4]);
    assert.equal(await evaluate(() => document.querySelectorAll('.ball.moved').length), 0);
    await screenshot('storage-tablet');
    await viewport(390, 844, true);
    const mobileStorageId = await evaluate(() => document.querySelector('.ball[data-column="0"]').dataset.id);
    const phoneA = await point('.ball[data-id="' + mobileStorageId + '"]');
    const phoneB = await target(-2);
    await touch('touchStart', [{ ...phoneA, id: 11 }]);
    await touch('touchMove', [{ ...phoneB, id: 11 }]);
    await touch('touchEnd', []);
    await pause(260);
    assert.deepEqual(await counts(), [1, 6, 4]);
    await invariant(12);
    await screenshot('storage-phone');
    assert(await evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await click('#reset');
    await pause(260);
    await viewport(1280, 900);
    await evaluate(() => window.scrollTo(0, 0));
    console.log('PASS: 60 rapid storage transfers, emulated tablet/phone touch round trips and unchanged scroll');

    if (process.argv.includes('--storage-only')) {
      assert.equal(errors.length, 0, 'no runtime errors');
      console.log('STORAGE CHECKS PASSED');
      return;
    }

    const returnedBall = await evaluate(() => document.querySelector('.ball[data-column="0"]').dataset.id);
    await drag(returnedBall, 2);
    assert.equal(await evaluate(id => document.querySelector('[data-id="' + id + '"]').classList.contains('moved'), returnedBall), true);
    await drag(returnedBall, 1);
    assert.equal(await evaluate(id => document.querySelector('[data-id="' + id + '"]').classList.contains('moved'), returnedBall), true);
    await drag(returnedBall, 0);
    assert.equal(await evaluate(id => document.querySelector('[data-id="' + id + '"]').classList.contains('moved'), returnedBall), false);
    assert.deepEqual(await counts(), [2, 6, 4]);
    await invariant(12);

    // 新增篮球也记录自己的出生列；返回后应去掉标记。
    const existing = await evaluate(() => [...document.querySelectorAll('.ball')].map(n => n.dataset.id));
    await click('.player-card:nth-child(3) .plus');
    await pause(260);
    const added = await evaluate(ids => [...document.querySelectorAll('.ball')].find(n => !ids.includes(n.dataset.id)).dataset.id, existing);
    await drag(added, 0);
    assert.equal(await evaluate(id => document.querySelector('[data-id="' + id + '"]').classList.contains('moved'), added), true);
    await drag(added, 2);
    assert.equal(await evaluate(id => document.querySelector('[data-id="' + id + '"]').classList.contains('moved'), added), false);
    await invariant(13);
    await click('#reset');
    await pause(260);
    assert.deepEqual(await counts(), [2, 6, 4]);
    console.log('PASS: same basketball returns home through multiple columns; new basketballs also clear their shadows on return');

    if (process.argv.includes('--return-only')) {
      assert.equal(errors.length, 0, 'no runtime errors');
      console.log('RETURN-TO-ORIGIN CHECKS PASSED');
      return;
    }

    await drag(0, 1);
    assert.deepEqual(await counts(), [1, 7, 4]);
    assert.equal(await evaluate(() => document.querySelectorAll('.ball.moved').length), 1);
    assert.notEqual(await evaluate(() => getComputedStyle(document.querySelector('.ball.moved')).boxShadow), 'none');
    await screenshot('transferred');
    await invariant(12);
    await drag(0, 1);
    assert.deepEqual(await counts(), [1, 7, 4]);
    assert.equal(await evaluate(() => document.querySelectorAll('.ball.moved').length), 1);
    assert(await evaluate(() => document.querySelector('#toast').textContent.includes('最多放7个')));
    await click('.player-card:nth-child(2) .plus');
    assert.deepEqual(await counts(), [1, 7, 4]);
    await drag(2, 0);
    assert.deepEqual(await counts(), [2, 7, 3]);
    const outside = await evaluate(() => {
      const r = document.querySelector('#plot').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.bottom + 15 };
    });
    await drag(0, outside);
    assert.deepEqual(await counts(), [2, 7, 3]);
    await drag(0, 0);
    assert.deepEqual(await counts(), [2, 7, 3]);
    await invariant(12);
    console.log('PASS: cross-column drag, full-column rejection, outside/same-column return');

    await click('.player-card:nth-child(1) .counter-button:not(.plus)');
    await click('.player-card:nth-child(1) .counter-button:not(.plus)');
    await click('.player-card:nth-child(1) .counter-button:not(.plus)');
    assert.deepEqual(await counts(), [0, 7, 3]);
    assert(await evaluate(() => document.querySelector('.player-card .counter-button').disabled));
    await click('.player-card:nth-child(1) .plus');
    assert.deepEqual(await counts(), [1, 7, 3]);
    await pause(260);
    await invariant(11);

    await click('#toggle-counts');
    assert.deepEqual(await evaluate(() => [...document.querySelectorAll('.quantity output')].map(n => n.textContent)), ['?', '?', '?']);
    await click('#toggle-counts');
    assert.deepEqual(await counts(), [1, 7, 3]);
    await click('#clear');
    assert(await evaluate(() => document.querySelector('#clear-dialog').open));
    assert.deepEqual(await counts(), [1, 7, 3]);
    await click('#cancel-clear');
    assert.deepEqual(await counts(), [1, 7, 3]);
    await click('#clear');
    await click('#confirm-clear');
    assert.deepEqual(await counts(), [0, 0, 0]);
    assert.equal(await evaluate(() => document.querySelectorAll('.ball.moved').length), 0);
    await invariant(0);
    await click('#reset');
    await pause(260);
    assert.deepEqual(await counts(), [2, 6, 4]);
    assert.equal(await evaluate(() => document.querySelectorAll('.ball.moved').length), 0);
    console.log('PASS: plus/minus limits, hide/show, clear confirmation/cancel, reset');

    // 在实际鼠标拖动中主动取消，验证回滚及后续拖动仍可继续。
    let p = await point('.ball[data-column="0"]');
    await mouse('mouseMoved', p);
    await mouse('mousePressed', p, { button: 'left', clickCount: 1 });
    await mouse('mouseMoved', await target(2), { button: 'left', buttons: 1 });
    await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await mouse('mouseReleased', await target(2), { button: 'left', clickCount: 1 });
    await pause(260);
    assert.deepEqual(await counts(), [2, 6, 4]);
    await invariant(12);

    const originalIds = await evaluate(() => [...document.querySelectorAll('.ball')].map(n => n.dataset.id).sort());
    for (let i = 0; i < 90; i++) {
      const available = await evaluate(() => [...document.querySelectorAll('.ball')].map(n => Number(n.dataset.column)));
      const sourceColumn = available[i % available.length];
      await drag(sourceColumn, (sourceColumn + 1 + i % 2) % 3, false);
      await invariant(12, false);
    }
    await pause(280);
    await invariant(12);
    assert.deepEqual(await evaluate(() => [...document.querySelectorAll('.ball')].map(n => n.dataset.id).sort()), originalIds);
    console.log('PASS: 90 rapid mouse drags, stable IDs, conserved totals, no overlap or stuck drag');

    await click('#reset');
    await pause(260);
    await viewport(1024, 768, true);
    let start = await point('.ball[data-column="0"]');
    let end = await target(2);
    const scrollBefore = await evaluate(() => ({ x: scrollX, y: scrollY }));
    await touch('touchStart', [{ ...start, id: 1 }]);
    await touch('touchMove', [{ x: (start.x + end.x) / 2, y: (start.y + end.y) / 2, id: 1 }]);
    await touch('touchMove', [{ ...end, id: 1 }]);
    await touch('touchEnd', []);
    await pause(280);
    assert.deepEqual(await counts(), [1, 6, 5]);
    assert.deepEqual(await evaluate(() => ({ x: scrollX, y: scrollY })), scrollBefore);
    await invariant(12);

    start = await point('.ball[data-column="1"]');
    end = await target(0);
    await touch('touchStart', [{ ...start, id: 2 }]);
    await touch('touchMove', [{ ...end, id: 2 }]);
    await touch('touchCancel', []);
    await pause(280);
    assert.deepEqual(await counts(), [1, 6, 5]);
    await invariant(12);
    console.log('PASS: emulated tablet touch drag, pointercancel rollback, unchanged scroll position');

    start = await point('.ball[data-column="0"]');
    const second = await point('.ball[data-column="1"]');
    end = await target(2);
    await touch('touchStart', [{ ...start, id: 3 }, { ...second, id: 4 }]);
    await touch('touchMove', [{ ...end, id: 3 }, { ...second, id: 4 }]);
    await touch('touchEnd', []);
    await pause(280);
    await invariant(12);
    console.log('PASS: simultaneous touch input cannot duplicate or lose basketballs');

    await click('#reset');
    await pause(260);
    assert.deepEqual(await counts(), [2, 6, 4]);
    await screenshot('tablet');
    await viewport(390, 844, true);
    await screenshot('phone');
    assert(await evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow on phone');
    await invariant(12);
    await viewport(1920, 1080);
    await screenshot('large-screen');
    assert(await evaluate(() => document.documentElement.scrollHeight <= innerHeight), 'fits classroom screen');
    await evaluate(() => {
      const native = document.documentElement.requestFullscreen;
      document.documentElement.requestFullscreen = function (...args) {
        return native.apply(this, args).catch(e => { window.fullscreenError = { name: e.name, message: e.message }; throw e; });
      };
    });
    await click('#fullscreen');
    await pause(150);
    if (await evaluate(() => Boolean(document.fullscreenElement))) {
      await click('#fullscreen');
      assert(await evaluate(() => !document.fullscreenElement), 'fullscreen exited');
      console.log('PASS: native fullscreen enter/exit');
    } else {
      const error = await evaluate(() => window.fullscreenError);
      assert.equal(error.message, 'not granted');
      assert(await evaluate(() => document.querySelector('#toast').textContent.includes('暂时无法进入全屏')));
      console.log('LIMIT: headless browser denies native fullscreen (not granted); friendly fallback verified');
    }
    console.log('PASS: responsive 390/1024/1280/1920 layouts; red moved markers and reset');
    assert.equal(errors.length, 0, 'no runtime errors');
    assert(requests.every(url => url.startsWith('file:') || url.startsWith('data:')), 'no external network requests');
    console.log('ALL CHECKS PASSED; screenshots saved under .qa/');
  } finally {
    if (socket) socket.close();
    browser.kill();
    // 仅清理由本脚本创建、且已验证在系统临时目录内的专用浏览器配置目录。
    const resolved = path.resolve(profile);
    if (path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith('feiyu-qa-')) {
      await pause(500);
      try { fs.rmSync(resolved, { recursive: true, force: true }); } catch (_) {}
    }
  }
})().catch(error => { console.error(error); console.error(stderr.slice(-3500)); process.exitCode = 1; });
