"""Pack runtime files for Xingyu Select VPS deployment (excludes .git, data, .env, artifacts)."""
import os
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / 'artifacts'
OUT_FILE = OUT_DIR / 'xingyu-mall-release.tar.gz'

INCLUDE_FILES = ['server.js', 'package.json', '.env.example', 'README.md']
INCLUDE_DIRS = ['src', 'public', 'database']


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    if OUT_FILE.exists():
        OUT_FILE.unlink()

    added = 0
    with tarfile.open(OUT_FILE, 'w:gz') as tf:
        for rel in INCLUDE_FILES:
            p = ROOT / rel
            if p.is_file():
                tf.add(p, arcname=rel)
                added += 1
        for d in INCLUDE_DIRS:
            dp = ROOT / d
            if not dp.is_dir():
                continue
            for fp in sorted(dp.rglob('*')):
                if fp.is_file():
                    arc = fp.relative_to(ROOT).as_posix()
                    tf.add(fp, arcname=arc)
                    added += 1

    size_kb = OUT_FILE.stat().st_size / 1024
    print(f'Packed {added} files -> {OUT_FILE} ({size_kb:.1f} KiB)')


if __name__ == '__main__':
    main()
