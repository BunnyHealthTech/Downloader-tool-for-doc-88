const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const puppeteer = require('puppeteer');
const JSZip = require('jszip');
const { PDFDocument } = require('pdf-lib');

let downloadPath = path.join(os.homedir(), 'Downloads', 'doc88-descargas');
if (process.platform === 'linux') {
  downloadPath = path.join(os.homedir(), 'Descargas', 'doc88-descargas');
}

function createWindow() {
  const win = new BrowserWindow({
    width: 480,
    height: 450,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });
  win.loadFile(path.join(__dirname, 'index.html'));
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());

// Abrir Chrome / Chromium según el sistema
ipcMain.handle('open-chrome', async () => {
  const userData = path.join(os.tmpdir(), 'chrome-debug-profile');
  const args = [
    '--remote-debugging-port=9222',
    `--user-data-dir=${userData}`,
    '--no-first-run',
    '--no-default-browser-check'
  ];

  let command;
  if (process.platform === 'win32') {
    command = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  } else {
    // Linux: intenta varios nombres comunes
    const possible = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'];
    command = possible[0]; // por defecto
    for (const cmd of possible) {
      try {
        require('child_process').execSync(`which ${cmd}`, { stdio: 'ignore' });
        command = cmd;
        break;
      } catch (e) {}
    }
  }

  try {
    spawn(command, args, { detached: true, stdio: 'ignore' }).unref();
    return { success: true };
  } catch (err) {
    return { success: false, message: 'No se pudo abrir el navegador' };
  }
});

ipcMain.handle('select-folder', async () => {
  const result = await dialog.showOpenDialog({ properties: ['openDirectory'] });
  if (!result.canceled && result.filePaths[0]) {
    downloadPath = result.filePaths[0];
    return downloadPath;
  }
  return null;
});

ipcMain.handle('start-download', async () => {
  if (!fs.existsSync(downloadPath)) fs.mkdirSync(downloadPath, { recursive: true });

  let browser;
  try {
    browser = await puppeteer.connect({
      browserURL: 'http://127.0.0.1:9222',
      defaultViewport: null,
      protocolTimeout: 300000
    });
  } catch (e) {
    return { success: false, message: 'No se pudo conectar a Chrome. Ábrelo con el botón.' };
  }

  const pages = await browser.pages();
  const page = pages.find(p => p.url().includes('doc88.com'));
  if (!page) return { success: false, message: 'No hay pestaña de doc88 abierta.' };

  try {
    const data = await page.evaluate(async () => {
      const getCanvas = n => document.getElementById('page_' + n);
      const el = document.getElementById('pageNumInput');
      if (!el) throw new Error('No se encontró el contador de páginas');
      const total = parseInt(el.parentNode.innerText.replace(/\s|\//g, ''));
      const images = [];
      for (let i = 1; i <= total; i++) {
        const canvas = getCanvas(i);
        if (!canvas) break;
        if (canvas.getAttribute('lz') !== '1') {
          canvas.scrollIntoView({ block: 'center' });
          await new Promise(r => {
            const check = () => canvas.getAttribute('lz') === '1' ? r() : setTimeout(check, 300);
            check();
          });
        }
        images.push(canvas.toDataURL('image/jpeg', 0.9));
      }
      return { title: document.title || 'documento', images };
    });

    const safe = (data.title || 'documento').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);

    const zip = new JSZip();
    data.images.forEach((url, i) => {
      zip.file(`page${String(i + 1).padStart(3, '0')}.jpg`, url.split(',')[1], { base64: true });
    });
    fs.writeFileSync(path.join(downloadPath, safe + '.zip'), await zip.generateAsync({ type: 'nodebuffer' }));

    const pdf = await PDFDocument.create();
    for (const url of data.images) {
      const img = await pdf.embedJpg(Buffer.from(url.split(',')[1], 'base64'));
      const p = pdf.addPage([img.width, img.height]);
      p.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
    }
    fs.writeFileSync(path.join(downloadPath, safe + '.pdf'), await pdf.save());

    return { success: true, message: `Listo: ${data.images.length} páginas\nGuardado en:\n${downloadPath}` };
  } catch (err) {
    return { success: false, message: 'Error: ' + err.message };
  }
});

