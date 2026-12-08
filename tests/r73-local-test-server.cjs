const fs=require('node:fs'),http=require('node:http'),path=require('node:path');
const base=path.resolve(__dirname,'..');
http.createServer((req,res)=>{
 const url=new URL(req.url,'http://127.0.0.1');
 const cloud=url.pathname.startsWith('/honbin-crm-auth-test/');
 if(cloud){res.writeHead(200,{'content-type':'text/html','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"});res.end('<!doctype html><meta charset="utf-8"><title>Synthetic backup routing stand-in, no CRM or Firebase code</title><pre id="stubRoute"></pre><script>addEventListener("message",function(e){if(e.origin!==location.origin||e.source!==parent)return;const kind=e.data?.type;if(kind==="HONBIN_OPEN_PRIVATE_BACKUP"||kind==="HONBIN_OPEN_BACKUP_WORKSPACE"){document.getElementById("stubRoute").textContent=kind;parent.postMessage({type:"HONBIN_BACKUP_READY",version:1},location.origin)}})</script>');return;}
 if(url.pathname==='/test-font.ttf'){res.writeHead(200,{'content-type':'font/ttf'});res.end(fs.readFileSync(process.env.CRM_PRINT_TEST_FONT));return;}
 const f=url.pathname.replace(/^\/(?:-hongbin-personal-crm-beta|honbin-crm-auth-test)\//,'/').slice(1)||'index.html';
 const fpath=path.resolve(base,f);
 if(!/^[a-zA-Z0-9_-]+\.(?:html|m?js|css|png|jpe?g|svg|webmanifest|json|woff2?|ttf)$/i.test(f)||!fpath.startsWith(base+path.sep)||!fs.existsSync(fpath)||!fs.statSync(fpath).isFile()){res.writeHead(404);res.end();return;}
 let body=fs.readFileSync(fpath);
 if(f==='simple-core.js'){
  const source=body.toString(),boundary='const store=(key,data)=>saveRaw({[key]:JSON.stringify(data)});';
  if(source.split(boundary).length!==2){res.writeHead(500).end('Synthetic storage boundary moved');return;}
  body=source.replace(boundary,boundary+"window.fixtureLocal={raw,idle:()=>!persisting,write:async(k,v)=>{if(!await saveRaw({[k]:v}))throw Error('fixture update failed')}};");
 }
 if(f==='quote-vector-pdf.js')body=body.toString().replace(/https?:[^'"`\s]+NotoSansTC-VF\.ttf/g,'/test-font.ttf');
 if(cloud)res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self'");
 res.setHeader("Content-Security-Policy","default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self'");
 res.setHeader('content-type',({'.html':'text/html','.mjs':'application/javascript','.js':'application/javascript','.css':'text/css','.png':'image/png','.jpg':'image/jpeg'})[path.extname(f)]||'application/octet-stream');
 res.end(body);
}).listen(Number(process.env.PORT||8965),'127.0.0.1');
