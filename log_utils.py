import sys


def configure_console_encoding() -> None:
    """Windows / PyInstaller 環境で cp932 / cp1252 出力時の UnicodeEncodeError を防ぐ"""
    for stream in (sys.stdout, sys.stderr):
        if stream is None or not hasattr(stream, "reconfigure"):
            continue
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            try:
                stream.reconfigure(errors="replace")
            except Exception:
                pass


def safe_print(*args, **kwargs) -> None:
    """stdout が None (--windowed) や cp932 / cp1252 の環境でも例外を出さずにログ出力する"""
    target = kwargs.get("file", sys.stdout)
    if target is None:
        return
    try:
        print(*args, **kwargs)
    except UnicodeEncodeError:
        sep = kwargs.get("sep", " ")
        end = kwargs.get("end", "\n")
        flush = kwargs.get("flush", False)
        text = sep.join(str(a) for a in args) + end
        encoding = getattr(target, "encoding", None) or "utf-8"
        safe_text = text.encode(encoding, errors="replace").decode(encoding, errors="replace")
        try:
            target.write(safe_text)
            if flush:
                target.flush()
        except Exception:
            pass
    except Exception:
        pass
