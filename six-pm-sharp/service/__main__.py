from . import settings as settings_mod
from .server import build


def main():
    settings = settings_mod.load()
    server = build(settings)
    print(f"Supervisor Next Best Action on http://{settings.host}:{settings.port} · data source: {settings.data_source}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
