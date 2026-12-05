import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';

const cli='node_modules/wrangler/bin/wrangler.js';
const realtime='workers/realtime/wrangler.jsonc';
const [mode, environment]=process.argv.slice(2);
const run = args => new Promise((resolve,reject)=>{
 const child=spawn(process.execPath,[cli,...args],{stdio:'inherit'});
 child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error(`Wrangler exited ${code}`)));
});
async function generatedConfig() {
 const redirect=JSON.parse(await readFile('.wrangler/deploy/config.json','utf8'));
 return resolve('.wrangler/deploy',redirect.configPath);
}
async function verifyGenerated() {
 const path=await generatedConfig();
 const config=JSON.parse(await readFile(path,'utf8'));
 assert.ok(['bagatelle-web','bagatelle-web-staging','bagatelle-web-production'].includes(config.name),'Unknown generated Worker');
 const suffix=config.name.slice('bagatelle-web'.length);
 assert.equal(config.durable_objects.bindings[0].script_name,`bagatelle-realtime${suffix}`);
 assert.deepEqual(config.routes??[],suffix==='-production'?[{pattern:'bagatelle.nozyjp.com',custom_domain:true}]:[]);
 return {path,config};
}
export async function verifyEnvironments() {
 const web=JSON.parse(await readFile('wrangler.jsonc','utf8'));
 const room=JSON.parse(await readFile(realtime,'utf8'));
 assert.equal(room.workers_dev,false);assert.equal(room.preview_urls,false);
 assert.ok(!web.main&&!web.pages_build_output_dir&&!web.site);
 assert.ok(!web.exports&&!web.migrations);
 assert.ok(!web.routes && !web.env.staging.routes);
 assert.deepEqual(web.env.production.routes,[{pattern:'bagatelle.nozyjp.com',custom_domain:true}]);
 const scripts=new Set();
 for(const name of [undefined,'staging','production']) {
  const w=name?web.env[name]:web;const r=name?room.env[name]:room;
  const binding=w.durable_objects.bindings[0];
  assert.equal(binding.script_name,r.name);assert.equal(binding.class_name,'GameRoom');
  assert.ok(!scripts.has(r.name));scripts.add(r.name);
  assert.equal(w.vars.ROOM_ID,'main');
  assert.ok(!binding.remote);
 }
 console.log('Worker environments use separate names and namespaces.');
}
await verifyEnvironments();
if(mode==='dev') {
 const {path,config}=await verifyGenerated();
 assert.equal(config.name,'bagatelle-web','For local development, rebuild without CLOUDFLARE_ENV');
 await run(['dev','--config',path,'--config',realtime]);
} else if(mode==='dry-run') {
 await verifyGenerated();
 await run(['deploy','--dry-run']);
 for(const env of [undefined,'staging','production']) await run(['deploy','--config',realtime,'--dry-run',...(env?['--env',env]:[])]);
} else if(mode==='deploy') {
 assert.ok(['staging','production'].includes(environment),'Select staging or production explicitly');
 const {config}=await verifyGenerated();
 assert.equal(config.name,`bagatelle-web-${environment}`,`Build with CLOUDFLARE_ENV=${environment} before deploying`);
 await run(['deploy','--config',realtime,'--env',environment]);
 await run(['deploy']);
} else assert.equal(mode,'verify','Use dev, dry-run, verify, or deploy <environment>');
