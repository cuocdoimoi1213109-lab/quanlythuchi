const V='thuchi-v11';
const SHELL=[
  './','./index.html','./debt.js','./manifest.json','./icon-180.png','./icon-512.png',
  './assets/logo.jpg',
  './assets/ico-an-uong.jpg','./assets/ico-di-lai.jpg','./assets/ico-mua-sam.jpg','./assets/ico-nha-cua.jpg',
  './assets/ico-tiet-kiem.jpg','./assets/ico-giai-tri.jpg','./assets/ico-suc-khoe.jpg','./assets/ico-hoc-tap.jpg',
  './assets/ico-thu-nhap.jpg','./assets/ico-hoa-don.jpg','./assets/ico-ca-phe.jpg','./assets/ico-du-lich.jpg',
  './assets/ico-qua-tang.jpg','./assets/ico-thong-ke.jpg','./assets/ico-vi.jpg','./assets/ico-khac.jpg'
];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==V).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
// Cache-first, tự lưu cả thư viện OCR (Tesseract) sau lần tải đầu để dùng offline
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET')return;
  e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request).then(res=>{
    if(res&&(res.status===200||res.type==='opaque')){const cp=res.clone();caches.open(V).then(c=>c.put(e.request,cp))}
    return res;
  }).catch(()=>caches.match('./index.html'))));
});
