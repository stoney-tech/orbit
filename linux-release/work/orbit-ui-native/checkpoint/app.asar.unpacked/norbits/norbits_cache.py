"""Bounded local cache for indexer responses and verified torrent metadata."""
import hashlib, json, os, sqlite3, time
from pathlib import Path

class Cache:
    def __init__(self, path):
        self.db = None
        if not path:
            return
        try:
            file = Path(path)
            file.parent.mkdir(parents=True, exist_ok=True)
            self.db = sqlite3.connect(str(file), timeout=3)
            os.chmod(file, 0o600)
            self.db.execute('PRAGMA journal_mode=WAL')
            self.db.execute('CREATE TABLE IF NOT EXISTS cache (kind TEXT NOT NULL, key TEXT NOT NULL, saved REAL NOT NULL, data BLOB NOT NULL, PRIMARY KEY(kind,key))')
            self.db.commit()
        except (OSError, sqlite3.Error):
            self.db = None

    @staticmethod
    def key(value):
        return hashlib.sha256(value.encode('utf-8')).hexdigest()

    def get(self, kind, key, ttl):
        if not self.db:
            return None
        try:
            row = self.db.execute('SELECT data FROM cache WHERE kind=? AND key=? AND saved>?', (kind, key, time.time()-ttl)).fetchone()
            return row[0] if row else None
        except sqlite3.Error:
            return None

    def put(self, kind, key, value, limit):
        if not self.db or len(value)>4*1024*1024:
            return
        try:
            now=time.time()
            self.db.execute("DELETE FROM cache WHERE (kind='search' AND saved<?) OR (kind='torrent' AND saved<?)", (now-900,now-7*86400))
            self.db.execute('INSERT OR REPLACE INTO cache VALUES(?,?,?,?)', (kind,key,now,value))
            self.db.execute('DELETE FROM cache WHERE kind=? AND key NOT IN (SELECT key FROM cache WHERE kind=? ORDER BY saved DESC LIMIT ?)', (kind,kind,limit))
            while self.db.execute('SELECT coalesce(sum(length(data)),0) FROM cache').fetchone()[0] > 32*1024*1024:
                self.db.execute('DELETE FROM cache WHERE rowid=(SELECT rowid FROM cache ORDER BY saved ASC LIMIT 1)')
            self.db.commit()
        except sqlite3.Error:
            pass

    def search(self, key, fetch):
        cached = self.get('search', key, 900)
        if cached is not None:
            try:
                return json.loads(cached), True
            except (ValueError, TypeError):
                pass
        result = fetch()
        if result:
            self.put('search', key, json.dumps(result).encode(), 100)
        return result, False
