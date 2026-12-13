"""Keep Orion credentials in the desktop Secret Service, scoped to the Orbit profile."""
import json,os,sys,secretstorage
if len(sys.argv)!=3 or sys.argv[1] not in ('get','store','delete'):sys.exit(2)
action,profile=sys.argv[1],os.path.realpath(sys.argv[2])
c=secretstorage.get_default_collection(secretstorage.dbus_init())
if c.is_locked():raise RuntimeError('Desktop keyring locked')
a={'application':'orbit-media','purpose':'orion-api','profile':profile}
items=list(c.search_items(a))
if action=='get' and items:sys.stdout.buffer.write(items[0].get_secret())
elif action=='store':
 value=sys.stdin.buffer.read(8193)
 if len(value)>8192:raise ValueError('Credentials too long')
 obj=json.loads(value)
 if not isinstance(obj,dict) or not all(k in ('appKey','userKey','token') and isinstance(v,str) and len(v)<=4096 for k,v in obj.items()):raise ValueError('Invalid credentials')
 c.create_item('Orbit Media Orion credentials',a,json.dumps(obj).encode(),replace=True)
elif action=='delete':
 for item in items:item.delete()
