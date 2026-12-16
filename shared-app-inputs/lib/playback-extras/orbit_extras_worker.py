"""One bounded request per process. The input and response use private pipes."""

import json
import re
import sys

from orbit_playback_context import Unavailable
from orbit_subtitles import execute


def main():
    try:
        request = json.loads(sys.stdin.buffer.read(196609))
        version = request.get("version", "")
        if not isinstance(version, str) or not re.fullmatch(r"[0-9A-Za-z.-]{1,30}", version):
            request["version"] = "1"
        if request["operation"] == "markers":
            from orbit_skip_markers import execute as markers
            result = markers(request)
        else:
            result = execute(request["operation"], request)
    except Unavailable as failed:
        result = {"status": failed.status}
        if failed.retry_after:
            result["retryAfter"] = failed.retry_after
    except (OSError, TypeError, ValueError, KeyError, AttributeError):
        result = {"status": "unavailable"}
    sys.stdout.write(json.dumps(result, ensure_ascii=True))


if __name__ == "__main__":
    main()
