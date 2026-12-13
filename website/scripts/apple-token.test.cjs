const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript');
const moduleObject={exports:{}};new Function('module','exports',ts.transpileModule(fs.readFileSync(path.join(__dirname,'../lib/apple-token.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(moduleObject,moduleObject.exports);
test('Apple token is ES256 signed, scoped to origin, short-lived and contains no private key',async()=>{
 const {appleDeveloperToken,appleConfigured}=moduleObject.exports;assert.equal(appleConfigured({}),false);await assert.rejects(appleDeveloperToken({},'https://orbit.example'),/not configured/);
 const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);const pem='-----BEGIN PRIVATE KEY-----\n'+Buffer.from(await crypto.subtle.exportKey('pkcs8',pair.privateKey)).toString('base64')+'\n-----END PRIVATE KEY-----';
 const result=await appleDeveloperToken({APPLE_MUSIC_TEAM_ID:'TESTTEAM',APPLE_MUSIC_KEY_ID:'TESTKEY',APPLE_MUSIC_PRIVATE_KEY:pem},'https://orbit.example',1000),parts=result.token.split('.');
 const payload=JSON.parse(Buffer.from(parts[1],'base64url'));assert.equal(payload.exp,4600);assert.deepEqual(payload.origin,['https://orbit.example']);assert.equal(payload.iss,'TESTTEAM');assert.equal(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},pair.publicKey,Buffer.from(parts[2],'base64url'),new TextEncoder().encode(parts.slice(0,2).join('.'))),true);assert.ok(!result.token.includes('PRIVATE'));
});
