import {spawn} from 'node:child_process';
import {PluginError,type ProgramSlot} from './contracts';

const parser=String.raw`
import datetime, io, json, re, resource, sys, xml.etree.ElementTree as xml

resource.setrlimit(resource.RLIMIT_AS, (128 * 1024 * 1024, 128 * 1024 * 1024))

def stamp(value):
    if not re.fullmatch(r"\d{14} [+-]\d{4}", value):
        return None
    try:
        return int(datetime.datetime.strptime(value, "%Y%m%d%H%M%S %z").timestamp() * 1000)
    except ValueError:
        return None

def programs():
    channel, now = sys.argv[1], int(sys.argv[2])
    data = sys.stdin.buffer.read(8 * 1024 * 1024 + 1)
    if len(data) > 8 * 1024 * 1024 or re.search(rb"<!\s*(?:doctype|entity)", data, re.I):
        raise ValueError()
    current, next_program = None, None
    stream = io.StringIO(data.decode("utf-8-sig"))
    root, depth, count = None, 0, 0
    for event, node in xml.iterparse(stream, events=("start","end")):
        if event == "start":
            depth += 1
            count += 1
            if depth > 20 or count > 180000 or len(node.attrib) > 20:
                raise ValueError()
            if root is None:
                root = node
                if root.tag != "tv":
                    raise ValueError()
            continue
        if depth == 2:
            if node.tag == "programme" and node.get("channel") == channel:
                start, end = stamp(node.get("start", "")), stamp(node.get("stop", ""))
                title = " ".join((node.findtext("title") or "").split())[:160]
                if title and start is not None and end is not None and start < end and end > now:
                    slot = dict(title=title, start=start, end=end, description=" ".join((node.findtext("desc") or "").split())[:500])
                    if start <= now and (current is None or start > current["start"]):
                        current = slot
                    elif start > now and (next_program is None or start < next_program["start"]):
                        next_program = slot
            root.remove(node)
            node.clear()
        depth -= 1
    return [slot for slot in (current, next_program) if slot is not None]

try:
    print(json.dumps(programs()))
except (MemoryError, ValueError, UnicodeError, xml.ParseError):
    sys.exit(1)
`;

export function readXmltv(data:Uint8Array,channel:string,now:number,signal:AbortSignal):Promise<ProgramSlot[]>{
  if(data.length>8*1024*1024||channel.length>160||/[\u0000-\u001f\u007f]/.test(channel)||!Number.isSafeInteger(now))
    return Promise.reject(new PluginError('response','This XMLTV guide is unsupported.'));
  return new Promise((resolve,reject)=>{
    const scope=AbortSignal.any([signal,AbortSignal.timeout(4000)]);
    const child=spawn('/usr/bin/python3',['-I','-c',parser,channel,String(now)],{signal:scope,stdio:['pipe','pipe','ignore']});
    let output='';
    const fail=()=>reject(new PluginError('response','Orbit could not read this XMLTV guide.'));
    child.once('error',fail);
    child.stdin.on('error',()=>{});
    child.stdout.on('data',chunk=>{
      if((output+=String(chunk)).length>8000){child.kill();fail();}
    });
    child.once('close',code=>{
      if(code!==0){fail();return;}
      try{
        const result=JSON.parse(output);
        if(!Array.isArray(result)||result.length>2)throw Error();
        resolve(result);
      }catch{fail();}
    });
    child.stdin.end(data);
  });
}
