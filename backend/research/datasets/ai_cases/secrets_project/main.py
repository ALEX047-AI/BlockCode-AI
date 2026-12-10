"""Чистый файл: похожие на секреты, но безопасные конструкции."""

import os

API_KEY = os.environ.get("API_KEY", "")
password = input("Пароль: ")
PREFIX = "sk-"
HINT = "Ключ OpenAI начинается с sk-proj-"


def check(secret):
    return len(secret) > 8
