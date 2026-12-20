"""Server startup entrypoint."""

from __future__ import annotations

import sys

from .config import load_config
from .handlers import create_server


def main() -> None:
    config = load_config()
    httpd, _ = create_server(config)
    url = f"http://{config.host}:{config.port}"
    print(f"{config.app_name} running at {url}")
    print(f"Database: {config.database_path}")
    print("Press Ctrl+C to stop.")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down cleanly...")
    finally:
        httpd.server_close()
    sys.exit(0)


if __name__ == "__main__":
    main()
