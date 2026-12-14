"""Run a Python module against the project's dedicated Windows loopback cluster."""

import os
import secrets
import subprocess
import sys
from pathlib import Path
from urllib.parse import quote

BACKEND = Path(__file__).resolve().parents[1]
CLUSTER = BACKEND.parent / ".test-postgres" / "module3"
PORT = "55583"


def local_environment():
    bin_dir = Path(os.environ.get("LENDEN_PG_BIN", r"C:\Program Files\PostgreSQL\18\bin"))
    data = CLUSTER / "data"
    key_file = CLUSTER / "password"
    ctl = bin_dir / "pg_ctl.exe"
    if not ctl.exists():
        raise SystemExit("Set LENDEN_PG_BIN to your PostgreSQL installation's bin directory.")
    if not data.exists():
        CLUSTER.mkdir(parents=True, exist_ok=True)
        if not key_file.exists():
            with key_file.open("x", encoding="ascii") as handle:
                handle.write(secrets.token_hex(32))
        subprocess.run(
            [
                bin_dir / "initdb.exe",
                "-D",
                data,
                "-U",
                "lenden_local",
                "--auth=scram-sha-256",
                f"--pwfile={key_file}",
                "--encoding=UTF8",
                "--locale=C",
            ],
            check=True,
        )
    if not key_file.exists():
        raise SystemExit("The local cluster credential file is missing.")
    ready = subprocess.run(
        [bin_dir / "pg_isready.exe", "-q", "-h", "127.0.0.1", "-p", PORT], check=False
    )
    if ready.returncode == 1:
        raise SystemExit("The local PostgreSQL server is starting or stopping. Retry shortly.")
    if ready.returncode == 2:
        subprocess.run(
            [
                ctl,
                "start",
                "-w",
                "-D",
                data,
                "-o",
                f"-h 127.0.0.1 -p {PORT}",
                "-l",
                CLUSTER / "postgres.log",
            ],
            check=True,
        )
    password = key_file.read_text(encoding="ascii").strip()
    env = dict(os.environ, PGPASSWORD=password)
    psql = [
        bin_dir / "psql.exe",
        "-X",
        "-h",
        "127.0.0.1",
        "-p",
        PORT,
        "-U",
        "lenden_local",
        "-d",
        "postgres",
        "-Atc",
    ]

    def query(statement):
        return subprocess.check_output([*psql, statement], env=env, text=True).strip()

    if Path(query("SHOW data_directory")).resolve() != data.resolve():
        raise SystemExit("The responding PostgreSQL instance is outside the project's private cluster.")
    for name in ("lenden_demo_module3", "lenden_test_module3"):
        if not query(f"SELECT 1 FROM pg_database WHERE datname='{name}'"):
            subprocess.run(
                [bin_dir / "createdb.exe", "-h", "127.0.0.1", "-p", PORT, "-U", "lenden_local", name],
                env=env,
                check=True,
            )
    endpoint = f"postgresql+psycopg://lenden_local:{quote(password, safe='')}@127.0.0.1:{PORT}/"
    return dict(
        os.environ,
        DATABASE_URL=endpoint + "lenden_demo_module3",
        LENDEN_TEST_DATABASE_URL=endpoint + "lenden_test_module3",
    )


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit("Usage: python -m scripts.local_credit MODULE [arguments]")
    raise SystemExit(
        subprocess.call([sys.executable, "-m", *sys.argv[1:]], env=local_environment(), cwd=BACKEND)
    )
