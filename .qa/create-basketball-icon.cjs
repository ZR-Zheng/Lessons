const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, '篮球.html'), 'utf8');
const gradient = source.match(/<radialGradient id="ball-fill"[\s\S]*?<\/radialGradient>/)[0];
const drawing = source.match(/<symbol id="basketball"[^>]*>([\s\S]*?)<\/symbol>/)[1];
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 64 64"><defs>' + gradient + '</defs>' + drawing + '</svg>';
const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'basketball-icon-'));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const browser = spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
  '--disable-background-networking', '--disable-extensions', '--remote-debugging-port=0',
  '--user-data-dir=' + profile, 'about:blank'
], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
let stderr = '';
browser.stderr.on('data', data => { stderr += data; });
let socket;
let nextId = 0;
const pending = new Map();

function command(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('Timeout: ' + method)); }, 15000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

function makeBitmap(size, rgba) {
  // 小尺寸使用32位DIB及透明掩码，兼顾Windows图标的兼容性。
  const maskStride = Math.ceil(size / 32) * 4;
  const pixelBytes = size * size * 4;
  const bitmap = Buffer.alloc(40 + pixelBytes + maskStride * size);
  bitmap.writeUInt32LE(40, 0);
  bitmap.writeInt32LE(size, 4);
  bitmap.writeInt32LE(size * 2, 8);
  bitmap.writeUInt16LE(1, 12);
  bitmap.writeUInt16LE(32, 14);
  bitmap.writeUInt32LE(pixelBytes + maskStride * size, 20);
  let transparent = 0;
  let opaque = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const src = ((size - 1 - y) * size + x) * 4;
    const dst = 40 + (y * size + x) * 4;
    bitmap[dst] = rgba[src + 2];
    bitmap[dst + 1] = rgba[src + 1];
    bitmap[dst + 2] = rgba[src];
    bitmap[dst + 3] = rgba[src + 3];
    if (!rgba[src + 3]) {
      bitmap[40 + pixelBytes + y * maskStride + (x >> 3)] |= 0x80 >> (x & 7);
      transparent++;
    }
    if (rgba[src + 3] === 255) opaque++;
  }
  assert(transparent > 0 && opaque > 0, 'transparent background and visible basketball');
  return bitmap;
}

(async () => {
  try {
    const activePort = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; !fs.existsSync(activePort) && i < 150; i++) await pause(100);
    if (!fs.existsSync(activePort)) throw new Error('Browser startup failed: ' + stderr.slice(-1500));
    const port = fs.readFileSync(activePort, 'utf8').split('\n')[0];
    const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    socket = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
    socket.addEventListener('message', event => {
      const msg = JSON.parse(event.data);
      const request = pending.get(msg.id);
      if (!request) return;
      pending.delete(msg.id);
      clearTimeout(request.timer);
      if (msg.error) request.reject(new Error(JSON.stringify(msg.error)));
      else request.resolve(msg.result);
    });
    const render = async ({ svg, sizes }) => {
      const image = new Image();
      image.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg)));
      await image.decode();
      const encode = bytes => {
        let string = '';
        for (let i = 0; i < bytes.length; i += 16384) string += String.fromCharCode(...bytes.subarray(i, i + 16384));
        return btoa(string);
      };
      const frames = sizes.map(size => {
        // 从矢量以四倍尺寸绘制再缩小，保留轮廓的抗锯齿及细小球纹。
        const high = document.createElement('canvas');
        high.width = high.height = size * 4;
        high.getContext('2d').drawImage(image, 0, 0, high.width, high.height);
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const context = canvas.getContext('2d');
        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = 'high';
        context.drawImage(high, 0, 0, size, size);
        return size === 256 ? { size, png: canvas.toDataURL('image/png').split(',')[1] } : { size, rgba: encode(context.getImageData(0, 0, size, size).data) };
      });
      const preview = document.createElement('canvas');
      preview.width = preview.height = 1024;
      preview.getContext('2d').drawImage(image, 0, 0, 1024, 1024);
      return { frames, preview: preview.toDataURL('image/png').split(',')[1] };
    };
    const result = await command('Runtime.evaluate', {
      expression: '(' + render.toString() + ')(' + JSON.stringify({ svg, sizes }) + ')',
      returnByValue: true, awaitPromise: true
    });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    const rendered = result.result.value;
    const chunks = rendered.frames.map(frame => frame.png ? Buffer.from(frame.png, 'base64') : makeBitmap(frame.size, Buffer.from(frame.rgba, 'base64')));
    const header = Buffer.alloc(6 + sizes.length * 16);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(sizes.length, 4);
    let offset = header.length;
    chunks.forEach((chunk, i) => {
      const entry = 6 + i * 16;
      header[entry] = header[entry + 1] = sizes[i] === 256 ? 0 : sizes[i];
      header.writeUInt16LE(1, entry + 4);
      header.writeUInt16LE(32, entry + 6);
      header.writeUInt32LE(chunk.length, entry + 8);
      header.writeUInt32LE(offset, entry + 12);
      offset += chunk.length;
    });
    const iconPath = path.join(root, '篮球.ico');
    fs.writeFileSync(iconPath, Buffer.concat([header, ...chunks]));
    fs.writeFileSync(path.join(__dirname, 'basketball-icon-preview.png'), Buffer.from(rendered.preview, 'base64'));
    fs.writeFileSync(path.join(__dirname, 'basketball-icon-256.png'), chunks[chunks.length - 1]);

    // 验证目录、位深、图像尺寸、偏移和完整长度，避免生成仅改扩展名的PNG。
    const check = fs.readFileSync(iconPath);
    assert.equal(check.readUInt16LE(0), 0);
    assert.equal(check.readUInt16LE(2), 1);
    assert.equal(check.readUInt16LE(4), sizes.length);
    let expectedOffset = header.length;
    for (let i = 0; i < sizes.length; i++) {
      const entry = 6 + i * 16;
      const bytes = check.readUInt32LE(entry + 8);
      const position = check.readUInt32LE(entry + 12);
      assert.equal(check[entry] || 256, sizes[i]);
      assert.equal(check[entry + 1] || 256, sizes[i]);
      assert.equal(check.readUInt16LE(entry + 6), 32);
      assert.equal(position, expectedOffset);
      assert.equal(bytes, chunks[i].length);
      if (sizes[i] === 256) {
        assert.equal(check.subarray(position, position + 8).toString('hex'), '89504e470d0a1a0a');
        assert.equal(check.readUInt32BE(position + 16), 256);
        assert.equal(check.readUInt32BE(position + 20), 256);
        assert.equal(check[position + 25], 6);
      } else {
        assert.equal(check.readUInt32LE(position), 40);
        assert.equal(check.readInt32LE(position + 4), sizes[i]);
        assert.equal(check.readInt32LE(position + 8), sizes[i] * 2);
      }
      expectedOffset += bytes;
    }
    assert.equal(expectedOffset, check.length);
    console.log(JSON.stringify({ file: iconPath, sizes, bitsPerPixel: 32, transparent: true, bytes: check.length, validation: 'passed' }));
  } finally {
    if (socket) socket.close();
    browser.kill();
    const resolved = path.resolve(profile);
    if (path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith('basketball-icon-')) {
      await pause(500);
      try { fs.rmSync(resolved, { recursive: true, force: true }); } catch (_) {}
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
