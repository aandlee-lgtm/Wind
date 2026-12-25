import ipaddress
import sys

from . import config
from .collector import Collector
from .db import DB
from .server import serve
from .service import Service


def loopback(host):
    try:
        return host == "localhost" or ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def main():
    if not loopback(config.HOST) and not config.PASSWORD and not config.PUBLIC_LICENSED:
        sys.exit("Refusing to serve publicly. BOM's anonymous FTP terms do not allow supplying its data to others.\n"
                 "Set HRW_PASSWORD to keep access private, or HRW_PUBLIC_DATA_LICENSED=yes once you hold permission. See docs/SOURCES.md.")
    db = DB()
    col = Collector(db)
    col.start()
    srv = serve(Service(db, col), config.HOST, config.PORT)
    print("Harbour Race Weather on http://%s:%d" % (config.HOST, config.PORT), flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


main()
