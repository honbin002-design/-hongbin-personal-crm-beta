const fs=require('node:fs'),http=require('node:http'),path=require('node:path');
const base=path.resolve(__dirname,'..');
http.createServer((req,res)=>{
 const url=new URL(req.url,'http://127.0.0.1');
 const cloud=url.pathname.startsWith('/honbin-crm-auth-test/');
 if(cloud){res.writeHead(200,{'content-type':'text/html','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'"});res.end('<!doctype html><title>Synthetic empty iframe, no application code</title>');return;}
 if(url.pathname==='/test-font.ttf'){res.writeHead(200,{'content-type':'font/ttf'});res.end(fs.readFileSync(process.env.CRM_PRINT_TEST_FONT));return;}
 const f=url.pathname.replace(/^\/(?:-hongbin-personal-crm-beta|honbin-crm-auth-test)\//,'/').slice(1)||'index.html';
 const fpath=path.resolve(base,f);
 if(!fpath.startsWith(base+path.sep)||!fs.existsSync(fpath)||!fs.statSync(fpath).isFile()){res.writeHead(404);res.end();return;}
 let body=fs.readFileSync(fpath);
 if(f==='simple-core.js')body=body.toString().replace("const store=(key,data)=>saveRaw({[key]:JSON.stringify(data)});","const store=(key,data)=>saveRaw({[key]:JSON.stringify(data)});window.fixtureLocal={raw,idle:()=>!persisting,write:async(k,v)=>{if(!await saveRaw({[k]:v}))throw Error('fixture update failed')}};");
 if(f==='quote-vector-pdf.js')body=body.toString().replace(/https?:[^'"`\s]+NotoSansTC-VF\.ttf/g,'/test-font.ttf');
 if(cloud)res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self'");
 res.setHeader('content-type',({'.html':'text/html','.mjs':'application/javascript','.js':'application/javascript','.css':'text/css','.png':'image/png','.jpg':'image/jpeg'})[path.extname(f)]||'application/octet-stream');
 res.end(body);
}).listen(8765,'127.0.0.1');
