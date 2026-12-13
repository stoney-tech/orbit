const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript');
const mod={exports:{}};new Function('module','exports',ts.transpileModule(fs.readFileSync(path.join(__dirname,'../lib/peer-zip.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(mod,mod.exports);
test('ZIP receiver writes bounded segments sequentially to storage and releases the PC archive',async()=>{
 const bytes=Buffer.alloc(40000,42),written=[],closed=[];let removed=false;
 const root={getFileHandle:async()=>({createWritable:async()=>({write:async b=>written.push(Buffer.from(b)),close:async()=>{},abort:async()=>{}}),getFile:async()=>({size:bytes.length})}),removeEntry:async()=>{removed=true;}};
 Object.defineProperty(globalThis,'navigator',{value:{storage:{getDirectory:async()=>root,estimate:async()=>({quota:100000,usage:0})}},configurable:true});
 const send=async(op,args)=>{if(op==='zip-start')return {id:'test',size:bytes.length};if(op==='zip-close'){closed.push(args.id);return true;}return {offset:args.offset,base64:bytes.subarray(args.offset,args.offset+16384).toString('base64')};};
 const result=await mod.exports.downloadZip(send,[{type:'track',id:'id'}],()=>{},new AbortController().signal);assert.deepEqual(Buffer.concat(written),bytes);assert.ok(written.every(b=>b.length<=16384));assert.deepEqual(closed,['test']);await result.cleanup();assert.equal(removed,true);
 const abort=new AbortController();abort.abort();await assert.rejects(mod.exports.downloadZip(send,[{type:'track',id:'id'}],()=>{},abort.signal),/cancelled/);
});
