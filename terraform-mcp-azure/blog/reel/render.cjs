const {chromium}=require('playwright');const fs=require('fs');
(async()=>{const mode=process.argv[2]||'keys';const b=await chromium.launch();
const p=await b.newPage({viewport:{width:1080,height:1920},deviceScaleFactor:1});
await p.goto('file://'+__dirname+'/reel.html');await p.evaluate(()=>document.fonts.ready);
console.log('fonts',await p.evaluate(()=>document.fonts.check('700 40px "Space Grotesk"')));
if(mode==='keys'){for(const t of [1.6,5,10.5,13,16.4,19.6,25.8,29.5]){await p.evaluate(t=>render(t),t);await p.screenshot({path:`k${t}.png`});}}
else{fs.mkdirSync('frames',{recursive:true});const F=30,N=31*F;for(let i=0;i<N;i++){await p.evaluate(t=>render(t),i/F);await p.screenshot({path:`frames/f${String(i).padStart(4,'0')}.jpg`,type:'jpeg',quality:92});}}
await b.close();})();
