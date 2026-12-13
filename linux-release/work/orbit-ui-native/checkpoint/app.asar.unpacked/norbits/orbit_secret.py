"""Access Orbit's per-profile TorBox key in the desktop Secret Service."""
import os, sys
import secretstorage

if len(sys.argv)!=3 or sys.argv[1] not in ('get','store','delete'):
    sys.exit(2)
action, profile = sys.argv[1], os.path.realpath(sys.argv[2])
collection=secretstorage.get_default_collection(secretstorage.dbus_init())
if collection.is_locked(): raise RuntimeError('Desktop keyring is locked')
attributes={'application':'orbit-media','purpose':'torbox-api','profile':profile}
items=list(collection.search_items(attributes))
if action=='get' and items:
    sys.stdout.buffer.write(items[0].get_secret())
elif action=='store':
    key=sys.stdin.buffer.read(4097).strip()
    if not key or len(key)>4096:raise ValueError('Invalid key')
    collection.create_item('Orbit Media TorBox API key',attributes,key,replace=True)
elif action=='delete':
    for item in items:item.delete()
