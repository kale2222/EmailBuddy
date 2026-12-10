"""Local symmetric encryption for IMAP auth codes and AI API keys."""

from __future__ import annotations

import os
from pathlib import Path
from cryptography.fernet import Fernet

from app.config import SECRET_KEY_PATH, ensure_data_dir


class SecretCipher:
    """Encrypts and decrypts local secrets using a Fernet key stored in data/."""

    def __init__(self, key_path: Path = SECRET_KEY_PATH) -> None:
        self._key_path = key_path
        self._fernet = Fernet(self._load_or_create_key())

    def _load_or_create_key(self) -> bytes:
        ensure_data_dir()
        self._key_path.parent.mkdir(parents=True, exist_ok=True)
        if self._key_path.exists():
            return self._key_path.read_bytes().strip()

        key = Fernet.generate_key()
        self._key_path.write_bytes(key)
        try:
            os.chmod(self._key_path, 0o600)
        except OSError:
            pass
        return key

    def encrypt(self, plaintext: str) -> str:
        if not plaintext:
            return ""
        return self._fernet.encrypt(plaintext.encode("utf-8")).decode("utf-8")

    def decrypt(self, ciphertext: str) -> str:
        if not ciphertext:
            return ""
        return self._fernet.decrypt(ciphertext.encode("utf-8")).decode("utf-8")


_cipher: SecretCipher | None = None


def get_cipher() -> SecretCipher:
    global _cipher
    if _cipher is None:
        _cipher = SecretCipher()
    return _cipher
