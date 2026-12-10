"""Блоки, которые создаются только в Block Studio."""

import httpx
import math
import os

n = 16
root = math.sqrt(n)
print(str("корень: ") + str(root))
while not n <= 1:
    n //= 2


# Вопрос к локальной модели.
# Не исполняется в песочнице.
def ask(question):
    return httpx.post("http://127.0.0.1:11434/v1" + "/chat/completions", json={"model": "llama3.1", "messages": [{"role": "user", "content": question}]}, headers={"Authorization": "Bearer " + os.environ.get("BLOCKCODE_AI_KEY", "")}, timeout=60).json()["choices"][0]["message"]["content"]


todos = httpx.request("GET", "https://example.org/api/todos", timeout=30).json()
