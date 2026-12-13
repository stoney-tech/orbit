export async function boundedJson(request:Request|Response,limit=8192):Promise<unknown> {
 const reader = request.body?.getReader();
 if (!reader) throw Error('Missing body');
 let size = 0;
 const parts:Uint8Array[] = [];
 try {
  for (;;) {
   const next = await reader.read();
   if (next.done) break;
   size += next.value.length;
   if (size > limit) throw Error('Request too large');
   parts.push(next.value);
  }
 } finally {
  await reader.cancel().catch(() => {});
 }
 const bytes = new Uint8Array(size);
 let at = 0;
 for (const part of parts) {
  bytes.set(part,at);
  at += part.length;
 }
 return JSON.parse(new TextDecoder().decode(bytes));
}
