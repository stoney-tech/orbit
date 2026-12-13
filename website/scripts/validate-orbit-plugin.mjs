import {readFileSync,statSync} from 'node:fs';
import {buildSync} from 'esbuild';
import {fileURLToPath} from 'node:url';

const [filename,publicKeyFile,fingerprint]=process.argv.slice(2);
if(!filename||Boolean(publicKeyFile)!==Boolean(fingerprint)){
  console.error('Usage: node scripts/validate-orbit-plugin.mjs <profile-or-envelope.json> [trusted-public-key.pem SHA256-fingerprint]');
  process.exitCode=2;
}else{
  try{
    if(statSync(filename).size>256*1024||publicKeyFile&&statSync(publicKeyFile).size>16*1024)throw Error('File is too large.');
    const {outputFiles}=buildSync({entryPoints:[fileURLToPath(new URL('../lib/universal-media/signed-package.ts',import.meta.url))],
      platform:'node',format:'esm',bundle:true,write:false});
    const validator=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
    const source=readFileSync(filename,'utf8');
    const payload=publicKeyFile?validator.openSignedEnvelope(source,readFileSync(publicKeyFile,'utf8'),fingerprint):JSON.parse(source);
    const candidate=validator.readPluginPackage(payload);
    console.log(JSON.stringify({id:candidate.manifest.id,version:candidate.manifest.version,signatureVerified:Boolean(publicKeyFile)}));
  }catch(error){
    console.error(error.name==='PluginError'?error.message:'Could not validate this package.');
    process.exitCode=1;
  }
}
