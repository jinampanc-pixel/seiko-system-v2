const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const assert=require('node:assert/strict');
(async()=>{
 const base='http://127.0.0.1:5184', server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--config','tests/packing-browser/vite.config.mjs','--port','5184'],{stdio:'pipe'});
 let browser, output='';server.stdout.on('data',d=>output+=d);server.stderr.on('data',d=>output+=d);
 try{
  for(let n=0;;n++){try{if((await fetch(base+'/tests/packing-browser/index.html')).ok)break;}catch{/* Server is starting. */}if(n>80)throw Error(output);await new Promise(r=>setTimeout(r,250));}
  browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{})});
  const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/**',route=>route.fulfill({json:{ok:true,events:[],records:[],orders:[]}}));
  await page.goto(base+'/tests/packing-browser/index.html?messages');
  await page.getByRole('button',{name:'Retry Save'}).click();assert.equal(await page.locator('output').textContent(),'1');
  await page.getByRole('button',{name:'Dismiss Message'}).click();assert.equal(await page.getByRole('alert').count(),0);assert.equal(await page.locator('output').textContent(),'1');
  await page.getByRole('button',{name:'New Error'}).click();await page.getByRole('alert').filter({hasText:'Another error'}).waitFor();
  for(const mobile of [false,true]){
   await page.setViewportSize(mobile?{width:390,height:844}:{width:1440,height:1000});
   await page.goto(base+'/tests/packing-browser/index.html?selection');
   await page.getByText('Print Alignment',{exact:true}).click();
   if(!mobile)assert.equal(await page.getByRole('spinbutton',{name:'Horizontal Print Offset'}).inputValue(),'-2');
   await page.getByRole('button',{name:'Reset',exact:true}).click();
   await page.getByRole('button',{name:'← Left 1 mm',exact:true}).click();
   assert.equal(await page.getByRole('spinbutton',{name:'Horizontal Print Offset'}).inputValue(),'-1');
   await page.getByRole('button',{name:'Print Test Row',exact:true}).click();
   await page.waitForFunction(()=>window.printCalls===1);
   assert.equal(await page.locator('.physicalPrintedLabel').count(),2);
   await page.emulateMedia({media:'print'});
   const result=await page.locator('.physicalPrintSheet').evaluate(el=>({transform:getComputedStyle(el).transform,positions:[...el.children].map(c=>c.getBoundingClientRect().x),widths:[...el.children].map(c=>c.getBoundingClientRect().width)}));
   assert.ok(Math.abs(Number(result.transform.split(',')[4])+96/25.4)<0.02);
   assert.ok(Math.abs(result.positions[1]-result.positions[0]-54*96/25.4)<0.1);
   assert.ok(result.widths.every(width=>Math.abs(width-50*96/25.4)<0.1));
   await page.emulateMedia({media:'screen'});
   await page.screenshot({path:`work/label-alignment-${mobile?'mobile':'desktop'}.png`,fullPage:false});
  }
  await page.setViewportSize({width:1440,height:1000});
  await page.goto(base+'/tests/packing-browser/index.html?items');
  await page.getByText('Print Alignment',{exact:true}).click();
  await page.getByRole('spinbutton',{name:'Horizontal Print Offset'}).fill('-2');
  await page.getByRole('button',{name:'Print Test Row',exact:true}).click();
  await page.waitForFunction(()=>window.printCalls===1);
  assert.ok([1,2].includes(await page.locator('.labelNativePrintRoot .printedLabel').count()));
  const nativeOffset=await page.locator('.labelNativePrintRow').first().evaluate(el=>el.style.transform);
  assert.equal(nativeOffset,'translateX(-2mm)');
  assert.deepEqual(errors,[]);console.log('Dismiss/retry/new-error, desktop/mobile alignment and unchanged two-column geometry passed.');
 }finally{await browser?.close();server.kill();}
})().catch(e=>{console.error(e);process.exitCode=1;});
