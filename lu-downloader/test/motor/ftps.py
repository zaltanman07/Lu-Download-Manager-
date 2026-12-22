# Yalnızca şifreli bağlantı kabul eden FTP sunucusu: ftps.py KLASÖR KAPI BAŞTAN_ŞİFRELİ(0|1) SERTİFİKA
import sys
from pyftpdlib.authorizers import DummyAuthorizer
from pyftpdlib.handlers import TLS_FTPHandler
from pyftpdlib.servers import FTPServer

folder, port, implicit, pem = sys.argv[1], int(sys.argv[2]), sys.argv[3] == '1', sys.argv[4]
users = DummyAuthorizer()
users.add_user('ali', 'pw', folder)


class Explicit(TLS_FTPHandler):
    authorizer = users
    certfile = pem
    tls_control_required = True
    tls_data_required = True


class Implicit(Explicit):
    def handle(self):
        self.secure_connection(self.ssl_context)

    def handle_ssl_established(self):
        Explicit.handle(self)


FTPServer(('127.0.0.1', port), Implicit if implicit else Explicit).serve_forever()
