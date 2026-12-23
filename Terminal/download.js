const puppeteer = require('puppeteer');
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const JSZip = require('jszip');
const { PDFDocument } = require('pdf-lib');

const downloadPath = path.join(process.cwd(), 'descargas');
if (!fs.existsSync(downloadPath)) fs.mkdirSync(downloadPath);

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => rl.question(question, ans => { rl.close(); resolve(ans); }));
}

async function main() {
  console.log('=== Doc88 Downloader (Terminal) ===\n');
  console.log('1. Abre Chrome con el puerto 9222');
  console.log('2. Abre el documento de doc88 y resuelve el captcha');
  console.log('3. Presiona ENTER aquí para empezar\n');
  await ask('');

  let browser;
  try {
    browser = await puppeteer.connect({
      browserURL: 'http://127.0.0.1:9222',
      defaultViewport: null,
      protocolTimeout: 300000
    });
  } catch (e) {
    console.log('No se pudo conectar a Chrome. Asegúrate de haberlo abierto con el puerto 9222.');
    process.exit(1);
  }

  const pages = await browser.pages();
  const page = pages.find(p => p.url().includes('doc88.com'));
  if (!page) {
    console.log('No se encontró una pestaña de doc88.');
    process.exit(1);
  }

  console.log('Capturando páginas...\n');

  const data = await page.evaluate(async () => {
    const getCanvas = n => document.getElementById('page_' + n);
    const el = document.getElementById('pageNumInput');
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
      console.log(`Página ${i}/${total}`);
    }
    return { title: document.title || 'documento', images };
  });

  const safe = (data.title || 'documento').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
  console.log(`\nCapturadas ${data.images.length} páginas. Creando archivos...`);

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

  console.log('\n¡Listo!');
  console.log('Archivos guardados en:', downloadPath);
  process.exit(0);
}

main().catch(console.error);
