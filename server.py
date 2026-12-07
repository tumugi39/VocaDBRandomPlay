from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
import sys


def get_web_dir() -> str:
    if hasattr(sys, "_MEIPASS"):
        base_path = sys._MEIPASS
    else:
        base_path = os.path.dirname(os.path.abspath(__file__))
    return os.path.join(base_path, "web")


class VideoEmbedHandler(SimpleHTTPRequestHandler):

    def end_headers(self):
        # YouTubeなどの埋め込み再生でRefererエラーを防ぐための必須ヘッダ
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        super().end_headers()

    def log_message(self, format, *args):
        # exe化(--noconsole)時のエラー防止
        pass


def run_server(port: int):
    web_dir = get_web_dir()
    handler = partial(VideoEmbedHandler, directory=web_dir)
    httpd = ThreadingHTTPServer(("127.0.0.1", port), handler)
    httpd.serve_forever()
